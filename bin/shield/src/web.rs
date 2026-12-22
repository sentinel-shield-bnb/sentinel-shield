//! The website's public data (shield.h10xindex.xyz): a JSON file with what the watcher recorded.
//! Only public on-chain data (prices, switch state, blocks): no keys, no RPC URLs and no addresses
//! of our own wallets.

use std::io::Write;
use std::path::Path;

use anyhow::{Context, Result};
use serde_json::{json, Value};
use shield_lista::cadena;
use shield_lista::horario::{siguiente_cambio_bolsa, ventanas_fuera_de_horario};
use shield_lista::registro::{huecos, movimientos_fuera, Muestra, Registro};

/// One point of a stock's series: time, price and whether it was open the whole slot.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Punto {
    pub t_ms: i64,
    pub precio: Option<f64>,
    pub abierta: bool,
}

/// Groups the samples into `cubo_ms` slots: time and price of the slot's last priced sample, and
/// open only if every sample was open (a short closure is not lost).
pub fn cubos(muestras: &[Muestra], cubo_ms: i64) -> Vec<Punto> {
    let cubo_ms = cubo_ms.max(1);
    let mut out: Vec<(i64, Punto)> = Vec::new();
    for m in muestras {
        let clave = m.t_ms.div_euclid(cubo_ms);
        match out.last_mut() {
            Some((c, p)) if *c == clave => {
                p.t_ms = m.t_ms;
                p.abierta &= m.abierta;
                if m.precio.is_some() {
                    p.precio = m.precio;
                }
            }
            _ => out.push((clave, Punto { t_ms: m.t_ms, precio: m.precio, abierta: m.abierta })),
        }
    }
    out.into_iter().map(|(_, p)| p).collect()
}

/// The last known price at or before `t_ms`.
pub fn precio_en(muestras: &[Muestra], t_ms: i64) -> Option<f64> {
    muestras.iter().rev().filter(|m| m.t_ms <= t_ms).find_map(|m| m.precio)
}

fn r4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

fn r2(x: f64) -> f64 {
    // + 0.0 turns -0.0 into 0.0
    (x * 100.0).round() / 100.0 + 0.0
}

/// Time per point of the published series: an hour keeps the file small with every stock in it.
const CUBO_MS: i64 = 60 * 60_000;
/// Off-hours moves published: these last days, and each stock's deepest drop whenever it was.
const DIAS_FUERA: i64 = 12;
/// Switch changes published, the most recent ones.
const MAX_CAMBIOS: usize = 200;

/// The website's JSON from the record, with the series of the last `dias` days.
pub fn generar(reg: &Registro, ahora_ms: i64, dias: f64, version: &str) -> Result<Value> {
    let desde_ms = ahora_ms - (dias.max(0.1) * 86_400_000.0) as i64;
    let (n, t0, _) = reg.resumen()?;
    let ultima = reg.ultima_foto()?;
    let mut acciones = Vec::new();
    let mut saltos = Vec::new();
    let mut fuera = Vec::new();
    let ventanas = t0.map(|t0| ventanas_fuera_de_horario(t0 / 1000, ahora_ms / 1000)).unwrap_or_default();
    for (token, simbolo) in reg.tokens()? {
        let ms = reg.muestras(&token, desde_ms)?;
        let ultima_m = ms.last().copied();
        let serie: Vec<Value> = cubos(&ms, CUBO_MS)
            .into_iter()
            .map(|p| json!([p.t_ms, p.precio.map(r4), u8::from(p.abierta)]))
            .collect();
        acciones.push(json!({
            "symbol": simbolo,
            "token": token,
            "open": ultima_m.map(|m| m.abierta),
            "price": ultima_m.and_then(|m| m.precio).map(r4),
            "price24h": precio_en(&ms, ahora_ms - 86_400_000).map(r4),
            "series": serie,
            "signal": senal_json(reg.ultima_senal(&token), ultima_m.and_then(|m| m.precio), ahora_ms),
        }));
        // reopening gaps and off-hours moves come from everything recorded, not just the window
        let todas = reg.muestras(&token, 0)?;
        for x in movimientos_fuera(&todas, &ventanas) {
            fuera.push(json!({
                "symbol": simbolo,
                "closedAt": x.cierre_ms,
                "opensAt": x.apertura_ms,
                "finished": x.precio_apertura.is_some(),
                "closePrice": r4(x.precio_cierre),
                "lowPct": r2(x.caida_max_pct()),
                "highPct": r2(x.subida_max_pct()),
                "lastPct": r2((x.ultimo / x.precio_cierre - 1.0) * 100.0),
                "openPct": x.apertura_pct().map(r2),
                "jumpAtOpenPct": x.salto_apertura_pct().map(r2),
            }));
        }
        for h in huecos(&todas) {
            saltos.push(json!({
                "symbol": simbolo,
                "closedAt": h.cierre_ms,
                "reopenedAt": h.apertura_ms,
                "closePrice": r4(h.precio_cierre),
                "lastClosedPrice": h.ultimo_cerrada.map(r4),
                "reopenPrice": r4(h.precio_apertura),
                "jumpPct": r2(h.salto_pct()),
                "errorLastPct": h.error_ultimo_pct().map(r2),
                "errorClosePct": r2(h.error_cierre_pct()),
            }));
        }
    }
    saltos.sort_by_key(|v| std::cmp::Reverse(v["reopenedAt"].as_i64().unwrap_or(0)));
    let fuera = recientes_y_peores(fuera, ahora_ms - DIAS_FUERA * 86_400_000);
    let (bolsa, siguiente) = siguiente_cambio_bolsa(ahora_ms / 1000);
    let mut cambios: Vec<Value> = reg
        .cambios(0)?
        .into_iter()
        .map(|c| json!({"t": c.t_ms, "block": c.bloque, "scope": c.simbolo, "open": c.abierta, "first": c.origen == "inicio"}))
        .collect();
    cambios.reverse();
    cambios.truncate(MAX_CAMBIOS);
    Ok(json!({
        "version": version,
        "generatedAt": ahora_ms,
        "chainId": cadena::CHAIN_ID,
        "contracts": {
            "moolah": cadena::MOOLAH.to_string(),
            "stockOracle": cadena::STOCK_ORACLE.to_string(),
            "marketSwitch": cadena::STOCK_SWITCH.to_string(),
            "priceOracle": cadena::RESILIENT_ORACLE.to_string(),
        },
        "watcher": {
            "samples": n,
            "since": t0,
            "lastSample": ultima.map(|u| u.0),
            "lastBlock": ultima.map(|u| u.1),
            "intervalSec": 60,
        },
        "global": { "open": ultima.and_then(|u| u.2) },
        "wallStreet": { "open": bolsa, "nextChange": siguiente * 1000, "calendar": "NYSE core session, 2026-2028" },
        "stocks": acciones,
        "changes": cambios,
        "gaps": saltos,
        "offHours": fuera,
    }))
}

/// The moves since `desde_ms`, newest first, plus the deepest drop of each stock.
fn recientes_y_peores(mut fuera: Vec<Value>, desde_ms: i64) -> Vec<Value> {
    let mut peor: std::collections::HashMap<String, (f64, i64)> = Default::default();
    for v in &fuera {
        let (s, bajo, t) = (v["symbol"].as_str().unwrap_or("").to_string(), v["lowPct"].as_f64().unwrap_or(0.0), v["closedAt"].as_i64().unwrap_or(0));
        let x = peor.entry(s).or_insert((bajo, t));
        if bajo < x.0 {
            *x = (bajo, t);
        }
    }
    fuera.retain(|v| {
        let t = v["closedAt"].as_i64().unwrap_or(0);
        t >= desde_ms || peor.get(v["symbol"].as_str().unwrap_or("")).is_some_and(|p| p.1 == t)
    });
    fuera.sort_by_key(|v| std::cmp::Reverse(v["closedAt"].as_i64().unwrap_or(0)));
    fuera
}

/// The stock's 24/7 price (Hyperliquid's perpetual) next to Lista's, if it is fresh.
pub fn senal_json(senal: Option<(i64, String, f64, Option<f64>)>, lista: Option<f64>, ahora_ms: i64) -> Value {
    let Some((t_ms, mercado, precio, volumen)) = senal else { return Value::Null };
    if ahora_ms - t_ms > shield_lista::senales::FRESCA_MS {
        return Value::Null;
    }
    json!({
        "market": mercado,
        "venue": "Hyperliquid",
        "price": r4(precio),
        "t": t_ms,
        "volume24hUsd": volumen.map(f64::round),
        "vsListaPct": lista.filter(|l| *l > 0.0).map(|l| r2(shield_lista::senales::diferencia_pct(l, precio))),
        "forecastFactor": lista.and_then(|l| shield_lista::senales::factor(l, precio)).map(r4),
    })
}

/// Writes the JSON atomically: first to a temporary file in the same folder, then renamed, so the
/// website never reads a half-written one.
pub fn escribir(salida: &Path, v: &Value) -> Result<()> {
    let dir = salida.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let nombre = salida.file_name().context("the output needs a file name")?.to_string_lossy();
    let tmp = dir.join(format!(".{nombre}.tmp"));
    {
        let mut f = std::fs::File::create(&tmp).with_context(|| format!("cannot create {}", tmp.display()))?;
        f.write_all(serde_json::to_string(v)?.as_bytes())?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp, salida).with_context(|| format!("cannot write {}", salida.display()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_moves_go_except_each_stocks_worst() {
        let x = |s: &str, t: i64, b: f64| json!({ "symbol": s, "closedAt": t, "lowPct": b });
        let v = recientes_y_peores(vec![x("A", 10, -1.0), x("A", 20, -7.0), x("A", 90, -2.0), x("B", 95, -0.5), x("B", 30, -0.4)], 80);
        assert_eq!(v, vec![x("B", 95, -0.5), x("A", 90, -2.0), x("A", 20, -7.0)]);
    }

    #[test]
    fn the_24_7_price_is_published_only_if_fresh() {
        let s = Some((1_000_000, "xyz:NVDA".to_string(), 171.0, Some(2.5e6)));
        let j = senal_json(s.clone(), Some(180.0), 1_000_000 + 60_000);
        assert_eq!((j["market"].as_str(), j["vsListaPct"].as_f64(), j["forecastFactor"].as_f64()), (Some("xyz:NVDA"), Some(-5.0), Some(0.95)));
        assert!(senal_json(s, Some(180.0), 1_000_000 + 10 * 60_000).is_null());
        assert!(senal_json(None, Some(180.0), 0).is_null());
    }
    use alloy::primitives::{address, U256};
    use shield_lista::lectura::{EstadoToken, Foto};

    fn m(t: i64, abierta: bool, precio: Option<f64>) -> Muestra {
        Muestra { t_ms: t, abierta, precio }
    }

    #[test]
    fn groups_into_slots_keeping_a_short_closure() {
        let serie = [m(0, true, Some(10.0)), m(5, false, None), m(9, true, Some(11.0)), m(10, true, Some(12.0)), m(25, true, None)];
        let p = cubos(&serie, 10);
        assert_eq!(
            p,
            vec![
                // slot 0-9 had a closure: it does not count as open
                Punto { t_ms: 9, precio: Some(11.0), abierta: false },
                Punto { t_ms: 10, precio: Some(12.0), abierta: true },
                Punto { t_ms: 25, precio: None, abierta: true },
            ]
        );
        assert!(cubos(&[], 10).is_empty());
        assert_eq!(precio_en(&serie, 9), Some(11.0));
        assert_eq!(precio_en(&serie, 7), Some(10.0));
        assert_eq!(precio_en(&serie, -1), None);
    }

    #[test]
    fn builds_the_website_json() {
        let reg = Registro::en_memoria().unwrap();
        let nvda = address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436");
        let dia = 86_400i64;
        let foto = |t_s: i64, global: bool, precio: u64| Foto {
            bloque: 1_000 + t_s as u64,
            t_s,
            global: Some(global),
            tokens: vec![EstadoToken {
                simbolo: "NVDAB".into(),
                token: nvda,
                registrada: Some(true),
                habilitada: Some(true),
                precio: Some(U256::from(precio)),
            }],
        };
        // open, closed over a weekend and reopened a bit higher
        reg.guardar_foto(&foto(10 * dia, true, 130_00000000)).unwrap();
        reg.guardar_foto(&foto(10 * dia + 3600, false, 131_00000000)).unwrap();
        reg.guardar_foto(&foto(12 * dia, true, 133_00000000)).unwrap();
        reg.guardar_cambio(10 * dia * 1000, 1, "global", "global", true, "inicio").unwrap();
        reg.guardar_cambio((10 * dia + 3600) * 1000, 2, "global", "global", false, "muestra").unwrap();
        let ahora = 12 * dia * 1000 + 60_000;
        let v = generar(&reg, ahora, 7.0, "0.2.0").unwrap();
        assert_eq!(v["version"], "0.2.0");
        assert_eq!(v["chainId"], 56);
        assert_eq!(v["contracts"]["marketSwitch"], cadena::STOCK_SWITCH.to_string());
        assert_eq!(v["watcher"]["samples"], 3);
        assert_eq!(v["watcher"]["lastBlock"], 1_000 + 12 * dia);
        assert_eq!(v["global"]["open"], true);
        let s = &v["stocks"][0];
        assert_eq!((s["symbol"].as_str(), s["open"].as_bool(), s["price"].as_f64()), (Some("NVDAB"), Some(true), Some(133.0)));
        // 24 h ago it was closed at 131
        assert_eq!(s["price24h"], 131.0);
        assert_eq!(s["series"].as_array().unwrap().len(), 3);
        assert_eq!(s["series"][1], json!([(10 * dia + 3600) * 1000, 131.0, 0]));
        // the weekend gap, with the jump from the close
        let h = &v["gaps"][0];
        assert_eq!((h["closePrice"].as_f64(), h["reopenPrice"].as_f64(), h["lastClosedPrice"].as_f64()), (Some(130.0), Some(133.0), Some(131.0)));
        assert_eq!(h["jumpPct"], 2.31);
        // the changes, newest first
        assert_eq!(v["changes"][0]["open"], false);
        assert_eq!(v["changes"][1]["first"], true);
        // no keys and no RPC URLs
        let texto = v.to_string();
        assert!(!texto.contains("http") && !texto.to_lowercase().contains("rpc"));
    }

    #[test]
    fn writes_atomically() {
        let dir = std::env::temp_dir().join(format!("shield_web_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let salida = dir.join("shield.json");
        escribir(&salida, &json!({"a": 1})).unwrap();
        escribir(&salida, &json!({"a": 2})).unwrap();
        let leido: Value = serde_json::from_str(&std::fs::read_to_string(&salida).unwrap()).unwrap();
        assert_eq!(leido["a"], 2);
        // leaves no temporary file behind
        let ficheros: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(ficheros.len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
