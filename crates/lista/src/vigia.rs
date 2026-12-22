//! Lista's watcher: at a fixed interval it takes a snapshot of the market switch and the bStocks'
//! prices and stores it. That measures the real closures (nights, weekends, holidays) and what the
//! price does while the stock is closed. Read-only.

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use alloy::primitives::Address;
use alloy::providers::Provider;
use anyhow::Result;
use tracing::{info, warn};

use crate::cadena::Dir;
use crate::horario::hora_ny;
use crate::lectura::{foto, Foto};
use crate::registro::Registro;
use crate::senales;

/// State changes between the last known state and a snapshot: (scope, symbol, open, first time).
/// Updates `conocido`. The scope is "global" or the stock's address.
pub fn cambios_de(conocido: &mut HashMap<String, bool>, f: &Foto) -> Vec<(String, String, bool, bool)> {
    let mut out = Vec::new();
    let mut mirar = |ambito: String, simbolo: &str, estado: Option<bool>| {
        let Some(abierta) = estado else { return };
        let antes = conocido.insert(ambito.clone(), abierta);
        if antes != Some(abierta) {
            out.push((ambito, simbolo.to_string(), abierta, antes.is_none()));
        }
    };
    mirar("global".to_string(), "global", f.global);
    for t in &f.tokens {
        mirar(t.token.to_string(), &t.simbolo, t.abierta(f.global));
    }
    out
}

fn palabra(abierta: bool) -> &'static str {
    if abierta {
        "OPEN"
    } else {
        "CLOSED"
    }
}

/// Each stock's 24/7 price from a Hyperliquid perp dex, stored with the snapshot's time.
async fn guardar_senales(reg: &Registro, f: &Foto, dex: &str) -> Result<usize> {
    let precios = senales::pedir(dex).await?;
    let mut n = 0;
    for t in &f.tokens {
        if let Some(x) = senales::buscar(&precios, &t.simbolo, dex) {
            reg.guardar_senal(f.t_s * 1000, &t.token.to_string(), &x.mercado, x.marca, x.volumen_usd)?;
            n += 1;
        }
    }
    Ok(n)
}

/// The stocks in the radar's list (`acciones.json`), or none if it is not there yet.
pub fn leer_acciones(ruta: &Path) -> Vec<(String, Address)> {
    let Ok(texto) = std::fs::read_to_string(ruta) else { return Vec::new() };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&texto) else { return Vec::new() };
    v["acciones"].as_array().into_iter().flatten().filter_map(|x| Some((x[0].as_str()?.to_string(), x[1].as_str()?.parse().ok()?))).collect()
}

/// Adds the stocks that were not being watched. Returns their symbols.
pub fn sumar(tokens: &mut Vec<(String, Address)>, nuevas: Vec<(String, Address)>) -> Vec<String> {
    let mut out = Vec::new();
    for (s, t) in nuevas {
        if !tokens.iter().any(|(_, x)| *x == t) {
            out.push(s.clone());
            tokens.push((s, t));
        }
    }
    out
}

/// The stocks the watcher started with are stored every time; the ones the radar added, one time in
/// this many, so that the record stays small.
const RESTO_CADA: u64 = 5;
/// The radar's list is read again every this many snapshots.
const LISTA_CADA: u64 = 30;

/// The watcher's loop. It only ends on Ctrl+C; a failed read is logged and the loop goes on.
/// With `dex`, it also records each stock's 24/7 price there (Hyperliquid's perpetuals). With
/// `listadas`, it also follows every stock the radar finds on Lista.
pub async fn vigilar<P: Provider>(p: &P, d: &Dir, mut tokens: Vec<(String, Address)>, reg: &Registro, cada: Duration, dex: Option<&str>, listadas: Option<&Path>) -> Result<()> {
    let propias = tokens.len();
    let mut vueltas = 0u64;
    let mut conocido = reg.ultimo_estado()?;
    let mut reloj = tokio::time::interval(cada);
    reloj.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let (mut muestras, mut fallos, mut fallos_senal) = (0u64, 0u64, 0u64);
    info!("Lista watcher: {} stocks, one snapshot every {} s", tokens.len(), cada.as_secs());
    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {
                info!("Lista watcher: stopped ({muestras} snapshots, {fallos} failures)");
                return Ok(());
            }
            _ = reloj.tick() => {}
        }
        if let Some(ruta) = listadas.filter(|_| vueltas % LISTA_CADA == 0) {
            let nuevas = sumar(&mut tokens, leer_acciones(ruta));
            if !nuevas.is_empty() {
                info!("Lista watcher: {} stocks more from the radar's list: {}", nuevas.len(), nuevas.join(", "));
            }
        }
        let todas = vueltas % RESTO_CADA == 0;
        vueltas += 1;
        let mut f = match foto(p, d, &tokens).await {
            Ok(f) => f,
            Err(e) => {
                fallos += 1;
                warn!("Lista watcher: could not take the snapshot ({e:#})");
                continue;
            }
        };
        if !todas {
            f.tokens.truncate(propias);
        }
        if let Err(e) = reg.guardar_foto(&f) {
            warn!("Lista watcher: could not store the snapshot ({e:#})");
            continue;
        }
        muestras += 1;
        if let Some(dex) = dex {
            match guardar_senales(reg, &f, dex).await {
                Ok(n) => {
                    if fallos_senal > 0 || muestras == 1 {
                        info!("24/7 prices ({dex}): {n} stocks found on Hyperliquid");
                    }
                    fallos_senal = 0;
                }
                Err(e) => {
                    fallos_senal += 1;
                    if fallos_senal == 1 || fallos_senal % 60 == 0 {
                        warn!("24/7 prices ({dex}): not read ({e:#}); the watcher goes on without them");
                    }
                }
            }
        }
        for (ambito, simbolo, abierta, primera) in cambios_de(&mut conocido, &f) {
            let origen = if primera { "inicio" } else { "muestra" };
            if let Err(e) = reg.guardar_cambio(f.t_s * 1000, f.bloque, &ambito, &simbolo, abierta, origen) {
                warn!("Lista watcher: could not record the change of {simbolo} ({e:#})");
            }
            if primera {
                info!("{simbolo}: {} (first state seen, block {})", palabra(abierta), f.bloque);
            } else {
                info!("{simbolo}: turns {} at block {} ({} NY)", palabra(abierta), f.bloque, hora_ny(f.t_s));
            }
        }
        if muestras == 1 || muestras % 60 == 0 {
            let abiertas = f.tokens.iter().filter(|t| t.abierta(f.global) == Some(true)).count();
            let con_precio = f.tokens.iter().filter(|t| t.precio.is_some()).count();
            info!(
                "Lista watcher: {muestras} snapshots; global {}; {abiertas} of {} stocks open; {con_precio} priced; block {}",
                f.global.map(palabra).unwrap_or("not read"),
                f.tokens.len(),
                f.bloque
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lectura::EstadoToken;
    use alloy::primitives::{address, U256};

    fn foto_de(global: bool, habilitada: bool) -> Foto {
        Foto {
            bloque: 1,
            t_s: 1,
            global: Some(global),
            tokens: vec![EstadoToken {
                simbolo: "NVDAB".into(),
                token: address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436"),
                registrada: Some(true),
                habilitada: Some(habilitada),
                precio: Some(U256::from(1u64)),
            }],
        }
    }

    #[test]
    fn records_only_what_changes() {
        let mut conocido = HashMap::new();
        // first snapshot: each scope's starting state is recorded
        let c = cambios_de(&mut conocido, &foto_de(true, true));
        assert_eq!(c.len(), 2);
        assert!(c.iter().all(|(_, _, abierta, primera)| *abierta && *primera));
        // same situation: nothing
        assert!(cambios_de(&mut conocido, &foto_de(true, true)).is_empty());
        // the global switch closes: the global scope and the stock change
        let c = cambios_de(&mut conocido, &foto_de(false, true));
        assert_eq!(c.len(), 2);
        assert!(c.iter().all(|(_, _, abierta, primera)| !*abierta && !*primera));
        // the global switch opens but the stock stays off: only the global scope changes
        let c = cambios_de(&mut conocido, &foto_de(true, false));
        assert_eq!(c.len(), 1);
        assert_eq!((c[0].0.as_str(), c[0].2), ("global", true));
    }

    #[test]
    fn an_unlisted_stock_is_always_open() {
        let mut f = foto_de(false, false);
        f.tokens[0].registrada = Some(false);
        assert_eq!(f.tokens[0].abierta(f.global), Some(true));
        // and if the listing could not be read, it is unknown
        f.tokens[0].registrada = None;
        assert_eq!(f.tokens[0].abierta(f.global), None);
    }

    #[test]
    fn follows_the_stocks_the_radar_finds() {
        let a: Address = "0x00000000000000000000000000000000000000a1".parse().unwrap();
        let b: Address = "0x00000000000000000000000000000000000000b2".parse().unwrap();
        let ruta = std::env::temp_dir().join(format!("shield_listadas_{}.json", std::process::id()));
        std::fs::write(&ruta, format!(r#"{{"formato":1,"acciones":[["NVDAB","{a}"],["SPYB","{b}"],["mal"],["X","0x1"]]}}"#)).unwrap();
        let mut tokens = vec![("NVDAB".to_string(), a)];
        assert_eq!(sumar(&mut tokens, leer_acciones(&ruta)), vec!["SPYB".to_string()]);
        assert_eq!(tokens.len(), 2, "one already watched is not added twice");
        assert!(sumar(&mut tokens, leer_acciones(&ruta)).is_empty());
        let _ = std::fs::remove_file(&ruta);
        assert!(leer_acciones(&ruta).is_empty(), "no list yet");
    }
}
