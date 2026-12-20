//! `shield radar`: every bStock loan on Lista Lending and its exposure to a weekend gap, published
//! as `radar.json` for the website. Read-only, like the rest of the watcher.
//!
//! Each run reads the blocks that came since the last one, then walks back towards 18 June 2026
//! (when Lista added bStocks) for a few minutes, as far as the node keeps logs. A node that keeps no
//! old logs is asked again a day later. The JSON says exactly which blocks are covered.

use std::collections::HashMap;
use std::path::Path;
use std::time::{Duration, Instant};

use alloy::providers::Provider;
use anyhow::{Context, Result};
use serde_json::{json, Value};
use shield_lista::cadena::Dir;
use shield_lista::horario::hora_utc;
use shield_lista::lectura::{self, SIN_ARCHIVO};
use shield_lista::radar::{self, RadarDb};
use tracing::{info, warn};

use crate::rpc::{http_provider, CUPS};
use crate::secretos;

/// A node that keeps no old logs is asked again after this long.
const REINTENTO_ARCHIVO_S: i64 = 86_400;

fn ahora_s() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Each liquidation block's time, for the logs that come without it.
async fn horas<P: Provider>(p: &P, logs: &[alloy::rpc::types::Log]) -> HashMap<u64, i64> {
    let mut out = HashMap::new();
    for l in logs {
        let Some(b) = l.block_number else { continue };
        if l.block_timestamp.is_some() || out.contains_key(&b) {
            continue;
        }
        if l.topic0() == Some(&<shield_lista::bindings::IMoolahEventos::Liquidate as alloy::sol_types::SolEvent>::SIGNATURE_HASH) {
            if let Ok(t) = lectura::hora_bloque(p, b).await {
                out.insert(b, t);
            }
        }
    }
    out
}

/// Scans `[desde, hasta]` and stores what it finds; returns the lowest block covered.
#[allow(clippy::too_many_arguments)]
async fn escanear<P: Provider, PL: Provider>(
    p: &P,
    pl: &PL,
    d: &Dir,
    db: &RadarDb,
    rango: (u64, u64),
    tramo: u64,
    paralelo: usize,
    plazo: Instant,
) -> Result<(u64, Option<String>)> {
    let (desde, hasta) = rango;
    let r = radar::recorrer(pl, &radar::filtro(d.moolah), desde, hasta, tramo, paralelo, plazo).await;
    let eventos: Vec<_> = r.logs.iter().filter_map(radar::decodificar).collect();
    let horas = horas(pl, &r.logs).await;
    let (m, c, l) = db.guardar_eventos(p, d, &eventos, &horas).await?;
    info!(
        "radar: blocks {}-{} · {} logs, {} requests · new: {m} bStock markets, {c} accounts, {l} liquidations{}",
        r.desde,
        hasta,
        r.logs.len(),
        r.peticiones,
        r.cortado.as_ref().map(|c| format!(" · stopped: {}", secretos::limpiar(c))).unwrap_or_default()
    );
    Ok((r.desde, r.cortado))
}

pub async fn ejecutar(env: &Path, d: &Dir, ruta_db: &Path, salida: &Path, minutos: f64, tramo: u64, paralelo: usize) -> Result<()> {
    let inicio = Instant::now();
    let plazo = inicio + Duration::from_secs_f64(minutos.clamp(0.1, 60.0) * 60.0);
    let (rpc, rpc_logs) = crate::comandos::rpc_bsc(env)?;
    let p = http_provider(&rpc, CUPS)?;
    let pl = http_provider(&rpc_logs, CUPS)?;
    let db = RadarDb::abrir(ruta_db)?;
    let cabeza = pl.get_block_number().await.context("the RPC gives no block number")?;
    let objetivo = match db.numero("inicio")? {
        Some(b) => b,
        None => {
            let b = lectura::bloque_en(&pl, radar::inicio_bstocks_s()).await?;
            db.poner("inicio", &b.to_string())?;
            b
        }
    };
    // the node's chunk size, measured on recent blocks
    let filtro = radar::filtro(d.moolah);
    let tramo = lectura::tramo_aceptado(&pl, &filtro, cabeza, tramo.max(1), &Default::default()).await?;

    // 1. new blocks since the last run (the first run starts at the head)
    let ultimo = db.numero("ultimo")?;
    if let Some(u) = ultimo.filter(|u| *u < cabeza) {
        let (desde, cortado) = escanear(&p, &pl, d, &db, (u + 1, cabeza), tramo, paralelo, Instant::now() + Duration::from_secs(600)).await?;
        if desde > u + 1 {
            anyhow::bail!("the new blocks could not be read ({}); nothing is lost, the next run tries again", cortado.unwrap_or_default());
        }
    }
    if ultimo.is_none() {
        db.poner("primero", &(cabeza + 1).to_string())?;
    }
    db.poner("ultimo", &cabeza.to_string())?;

    // 2. back towards 18 June, while time lasts
    let primero = db.numero("primero")?.unwrap_or(cabeza + 1);
    let sin_archivo_t = db.leer("sin_archivo_t")?.and_then(|t| t.parse::<i64>().ok());
    let reintentar = sin_archivo_t.is_none_or(|t| ahora_s() - t > REINTENTO_ARCHIVO_S);
    if primero > objetivo && reintentar {
        let (desde, cortado) = escanear(&p, &pl, d, &db, (objetivo, primero - 1), tramo, paralelo, plazo).await?;
        db.poner("primero", &desde.min(primero).to_string())?;
        match cortado {
            Some(c) if c.contains(SIN_ARCHIVO) || lectura::es_error_de_archivo(&c) => {
                warn!("radar: {SIN_ARCHIVO} before block {desde}; with an archive RPC in BSC_LOGS_RPC_URL it can reach 18 June");
                db.poner("sin_archivo_t", &ahora_s().to_string())?;
            }
            Some(c) if !c.starts_with("time budget") => warn!("radar: the walk back stopped: {}", secretos::limpiar(&c)),
            _ => db.quitar("sin_archivo_t")?,
        }
    }

    // 3. positions, prices and totals, read now
    let mercados: Vec<_> = db.mercados()?.into_iter().filter(|m| m.accion).collect();
    let cuentas = db.cuentas()?;
    let (estados, prestamos) = radar::leer_prestamos(&p, d, &mercados, &cuentas).await?;
    let liquidaciones = db.liquidaciones()?;
    let primero = db.numero("primero")?.unwrap_or(cabeza);
    let t_cabeza = lectura::hora_bloque(&p, cabeza).await.ok();
    let t_primero = match lectura::hora_bloque(&pl, primero.min(cabeza)).await {
        Ok(t) => Some(t),
        // without old headers, estimate at the current pace
        Err(_) => match lectura::ritmo(&p, 200).await {
            Ok((c, t, s)) => Some(t - ((c.saturating_sub(primero)) as f64 * s) as i64),
            Err(_) => None,
        },
    };
    let mut v = radar::resumen(&mercados, &estados, &prestamos, &liquidaciones);
    v["format"] = json!(1);
    v["version"] = json!(env!("CARGO_PKG_VERSION"));
    v["generated_ms"] = json!(ahora_s() * 1000);
    v["coverage"] = cobertura(primero, cabeza, objetivo, t_primero, t_cabeza, db.leer("sin_archivo_t")?.is_some());
    crate::web::escribir(salida, &v)?;
    info!(
        "radar: {} bStock markets, {} accounts, {} loans with debt ({:.0} USD) · blocks {primero}-{cabeza}{} · {:.0} s · {}",
        mercados.len(),
        cuentas.len(),
        v["loans"]["count"],
        v["loans"]["debtUsd"].as_f64().unwrap_or(0.0),
        if primero <= objetivo { " (complete since 18 June)" } else { "" },
        inicio.elapsed().as_secs_f64(),
        salida.display()
    );
    Ok(())
}

/// What blocks the radar has read, for the website to say it plainly.
pub fn cobertura(primero: u64, cabeza: u64, objetivo: u64, t_primero: Option<i64>, t_cabeza: Option<i64>, sin_archivo: bool) -> Value {
    json!({
        "fromBlock": primero.min(cabeza),
        "toBlock": cabeza,
        "from_ms": t_primero.map(|t| t * 1000),
        "to_ms": t_cabeza.map(|t| t * 1000),
        "fromText": t_primero.map(hora_utc),
        "complete": primero <= objetivo,
        "startBlock": objetivo,
        "nodeKeepsOldLogs": !sin_archivo,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coverage_says_whether_it_reached_june() {
        let c = cobertura(100, 500, 120, Some(1_781_740_800), Some(1_781_800_000), false);
        assert_eq!((c["complete"].as_bool(), c["fromBlock"].as_u64(), c["from_ms"].as_i64()), (Some(true), Some(100), Some(1_781_740_800_000)));
        let c = cobertura(400, 500, 120, None, None, true);
        assert_eq!((c["complete"].as_bool(), c["nodeKeepsOldLogs"].as_bool()), (Some(false), Some(false)));
    }
}
