//! Datos publicos de la web (shield.h10xindex.xyz): un JSON con lo que ha grabado el vigia.
//! Solo datos publicos de la cadena (precios, estado del interruptor, bloques): ninguna clave,
//! URL de RPC ni direccion de carteras propias.

use std::io::Write;
use std::path::Path;

use anyhow::{Context, Result};
use serde_json::{json, Value};
use shield_lista::cadena;
use shield_lista::registro::{huecos, Muestra, Registro};

/// Un punto de la serie de una accion: hora, precio y si estuvo abierta todo el tramo.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Punto {
    pub t_ms: i64,
    pub precio: Option<f64>,
    pub abierta: bool,
}

/// Agrupa las muestras en tramos de `cubo_ms`: hora y precio de la ultima muestra con precio
/// del tramo, y abierta solo si lo estuvo en todas sus muestras (un cierre corto no se pierde).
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

/// Ultimo precio conocido en o antes de `t_ms`.
pub fn precio_en(muestras: &[Muestra], t_ms: i64) -> Option<f64> {
    muestras.iter().rev().filter(|m| m.t_ms <= t_ms).find_map(|m| m.precio)
}

fn r4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

fn r2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

/// Minutos por punto de la serie que se publica.
const CUBO_MS: i64 = 10 * 60_000;
/// Cambios del interruptor que se publican, los mas recientes.
const MAX_CAMBIOS: usize = 200;

/// El JSON de la web a partir del registro, con las series de los ultimos `dias`.
pub fn generar(reg: &Registro, ahora_ms: i64, dias: f64, version: &str) -> Result<Value> {
    let desde_ms = ahora_ms - (dias.max(0.1) * 86_400_000.0) as i64;
    let (n, t0, _) = reg.resumen()?;
    let ultima = reg.ultima_foto()?;
    let mut acciones = Vec::new();
    let mut saltos = Vec::new();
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
        }));
        // los huecos de reapertura salen de todo lo grabado, no solo de la ventana
        for h in huecos(&reg.muestras(&token, 0)?) {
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
        "stocks": acciones,
        "changes": cambios,
        "gaps": saltos,
    }))
}

/// Escribe el JSON de golpe: primero a un fichero temporal en la misma carpeta y luego lo
/// renombra, para que la web nunca lea uno a medias.
pub fn escribir(salida: &Path, v: &Value) -> Result<()> {
    let dir = salida.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let nombre = salida.file_name().context("la salida necesita un nombre de fichero")?.to_string_lossy();
    let tmp = dir.join(format!(".{nombre}.tmp"));
    {
        let mut f = std::fs::File::create(&tmp).with_context(|| format!("no puedo crear {}", tmp.display()))?;
        f.write_all(serde_json::to_string(v)?.as_bytes())?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp, salida).with_context(|| format!("no puedo dejar {}", salida.display()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloy::primitives::{address, U256};
    use shield_lista::lectura::{EstadoToken, Foto};

    fn m(t: i64, abierta: bool, precio: Option<f64>) -> Muestra {
        Muestra { t_ms: t, abierta, precio }
    }

    #[test]
    fn agrupa_en_tramos_sin_perder_un_cierre_corto() {
        let serie = [m(0, true, Some(10.0)), m(5, false, None), m(9, true, Some(11.0)), m(10, true, Some(12.0)), m(25, true, None)];
        let p = cubos(&serie, 10);
        assert_eq!(
            p,
            vec![
                // el tramo 0-9 tuvo un cierre: no cuenta como abierto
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
    fn genera_el_json_de_la_web() {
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
        // abierta, cerrada un fin de semana y reabierta un poco mas cara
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
        // hace 24 h estaba cerrada a 131
        assert_eq!(s["price24h"], 131.0);
        assert_eq!(s["series"].as_array().unwrap().len(), 3);
        assert_eq!(s["series"][1], json!([(10 * dia + 3600) * 1000, 131.0, 0]));
        // el hueco del fin de semana, con el salto desde el cierre
        let h = &v["gaps"][0];
        assert_eq!((h["closePrice"].as_f64(), h["reopenPrice"].as_f64(), h["lastClosedPrice"].as_f64()), (Some(130.0), Some(133.0), Some(131.0)));
        assert_eq!(h["jumpPct"], 2.31);
        // los cambios, del mas reciente al mas antiguo
        assert_eq!(v["changes"][0]["open"], false);
        assert_eq!(v["changes"][1]["first"], true);
        // nada de claves ni URLs de RPC
        let texto = v.to_string();
        assert!(!texto.contains("http") && !texto.to_lowercase().contains("rpc"));
    }

    #[test]
    fn escribe_de_golpe() {
        let dir = std::env::temp_dir().join(format!("shield_web_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let salida = dir.join("shield.json");
        escribir(&salida, &json!({"a": 1})).unwrap();
        escribir(&salida, &json!({"a": 2})).unwrap();
        let leido: Value = serde_json::from_str(&std::fs::read_to_string(&salida).unwrap()).unwrap();
        assert_eq!(leido["a"], 2);
        // no deja el temporal
        let ficheros: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(ficheros.len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
