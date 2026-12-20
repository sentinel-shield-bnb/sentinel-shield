//! Lista's watcher: at a fixed interval it takes a snapshot of the market switch and the bStocks'
//! prices and stores it. That measures the real closures (nights, weekends, holidays) and what the
//! price does while the stock is closed. Read-only.

use std::collections::HashMap;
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

/// The watcher's loop. It only ends on Ctrl+C; a failed read is logged and the loop goes on.
/// With `dex`, it also records each stock's 24/7 price there (Hyperliquid's perpetuals).
pub async fn vigilar<P: Provider>(p: &P, d: &Dir, tokens: &[(String, Address)], reg: &Registro, cada: Duration, dex: Option<&str>) -> Result<()> {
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
        let f = match foto(p, d, tokens).await {
            Ok(f) => f,
            Err(e) => {
                fallos += 1;
                warn!("Lista watcher: could not take the snapshot ({e:#})");
                continue;
            }
        };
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
}
