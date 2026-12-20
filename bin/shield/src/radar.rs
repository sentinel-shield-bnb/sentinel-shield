//! `shield radar`: every bStock loan on Lista Lending and its exposure to a weekend gap, published
//! as `radar.json` for the website. Read-only, like the rest of the watcher.
//!
//! Each run reads the blocks that came since the last one, then walks back towards 18 June 2026
//! (when Lista added bStocks) for a few minutes, as far as the node keeps logs. A node that keeps no
//! old logs is asked again a day later. The JSON says exactly which blocks are covered.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::{Duration, Instant};

use alloy::primitives::{Address, B256};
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
/// Positions and radar.json are refreshed at most this often (new blocks are read on every run).
const ESCRIBIR_CADA_S: i64 = 240;
/// Markets are also searched on-chain, without logs, this often (and whenever none is known).
const BUSCAR_MERCADOS_CADA_S: i64 = 86_400;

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
    if r.logs.is_empty() && r.cortado.is_none() {
        return Ok((r.desde, r.cortado));
    }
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

#[allow(clippy::too_many_arguments)]
pub async fn ejecutar(env: &Path, d: &Dir, ruta_db: &Path, salida: &Path, ruta_cubierta: &Path, minutos: f64, tramo: u64, paralelo: usize) -> Result<()> {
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
    let medido = db.leer("tramo")?.and_then(|v| v.split_once(':').and_then(|(n, t)| Some((n.parse::<u64>().ok()?, t.parse::<i64>().ok()?))));
    let tramo = match medido {
        Some((n, t)) if ahora_s() - t < 86_400 && n <= tramo.max(1) => n,
        _ => {
            let n = lectura::tramo_aceptado(&pl, &filtro, cabeza, tramo.max(1), &Default::default()).await?;
            db.poner("tramo", &format!("{n}:{}", ahora_s()))?;
            n
        }
    };

    // 0. markets without logs: an on-chain search over the known stocks (plausible loan token,
    //    oracle, IRM and LLTV), so «Check a loan» works even where the node keeps no logs
    let buscado = db.leer("mercados_t")?.and_then(|t| t.parse::<i64>().ok());
    if db.mercados()?.iter().all(|m| !m.accion) || buscado.is_none_or(|t| ahora_s() - t > BUSCAR_MERCADOS_CADA_S) {
        match shield_lista::mercados::buscar(&p, d, &shield_lista::cadena::BSTOCKS).await {
            Ok(b) => {
                let ids: Vec<_> = b
                    .mercados
                    .iter()
                    .map(|m| (m.id, Some(radar::Params { prestado: m.prestado.1, colateral: m.colateral.1, oraculo: m.oraculo, irm: m.irm, lltv: m.lltv })))
                    .collect();
                for m in radar::clasificar(&p, d, &ids).await? {
                    db.guardar_mercado(&radar::Mercado { accion: true, ..m })?;
                }
                db.poner("mercados_t", &ahora_s().to_string())?;
                info!("radar: {} bStock markets found on-chain without logs ({} candidates)", b.mercados.len(), b.candidatos);
            }
            Err(e) => warn!("radar: the on-chain market search failed ({}); it tries again next run", secretos::limpiar(&format!("{e:#}"))),
        }
    }

    // 1. new blocks since the last run (the first run starts at the head). A node that keeps only the
    //    newest blocks (Chainstack treats anything 127 blocks behind the head as archive) may have
    //    dropped some by now: the gap is counted and published, and the radar moves on.
    let ultimo = db.numero("ultimo")?;
    if let Some(u) = ultimo.filter(|u| *u < cabeza) {
        let (desde, cortado) = escanear(&p, &pl, d, &db, (u + 1, cabeza), tramo, paralelo, Instant::now() + Duration::from_secs(600)).await?;
        if desde > u + 1 {
            let perdidos = desde - (u + 1);
            let total = db.numero("huecos")?.unwrap_or(0) + perdidos;
            db.poner("huecos", &total.to_string())?;
            warn!("radar: {perdidos} blocks before {desde} could not be read ({}); {total} missed so far. Running more often, or an RPC that keeps logs (BSC_LOGS_RPC_URL), closes the gap", secretos::limpiar(&cortado.unwrap_or_default()));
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

    // the cover list for the defense's reads, on every run: every bStock market and borrower known
    if let Err(e) = escribir_cubierta(&db, ruta_cubierta) {
        warn!("radar: the cover list was not written ({})", secretos::limpiar(&format!("{e:#}")));
    }

    // 3. positions, prices and totals, read now (every few minutes: new blocks are read more often)
    let escrito = db.leer("escrito_t")?.and_then(|t| t.parse::<i64>().ok());
    if escrito.is_some_and(|t| ahora_s() - t < ESCRIBIR_CADA_S) && salida.exists() {
        return Ok(());
    }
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
    v["coverage"]["missedBlocks"] = json!(db.numero("huecos")?.unwrap_or(0));
    crate::web::escribir(salida, &v)?;
    db.poner("escrito_t", &ahora_s().to_string())?;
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

/// Writes every (market, account) the radar knows in bStock markets, sorted, for `position --cover`:
/// the defense reads its loans together with all of them, so the RPC cannot tell which one it
/// watches. It holds borrowers' addresses, so it goes next to the radar's database, never to the
/// website. Returns how many accounts it lists.
pub fn escribir_cubierta(db: &RadarDb, ruta: &Path) -> Result<usize> {
    let acciones: HashSet<B256> = db.mercados()?.into_iter().filter(|m| m.accion).map(|m| m.id).collect();
    let mut cuentas: Vec<(B256, Address)> = db.cuentas()?.into_iter().filter(|(m, _)| acciones.contains(m)).collect();
    cuentas.sort();
    cuentas.dedup();
    if let Some(dir) = ruta.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir).with_context(|| format!("cannot create {}", dir.display()))?;
    }
    let lista: Vec<Value> = cuentas.iter().map(|(m, c)| json!([m.to_string(), c.to_string()])).collect();
    crate::web::escribir(ruta, &json!({ "formato": 1, "generado_ms": ahora_s() * 1000, "cuentas": lista }))?;
    Ok(cuentas.len())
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
    fn the_cover_list_holds_every_bstock_account_sorted_and_reads_back() {
        use alloy::primitives::{address, U256};
        let db = RadarDb::en_memoria().unwrap();
        let params = radar::Params { prestado: Address::ZERO, colateral: Address::ZERO, oraculo: Address::ZERO, irm: Address::ZERO, lltv: U256::ZERO };
        let mercado = |id: B256, accion: bool| radar::Mercado { id, params, accion, simbolo: "X".into(), simbolo_prestado: "USDC".into(), dec_colateral: 18, dec_prestado: 18 };
        let (acciones, otro) = (B256::repeat_byte(7), B256::repeat_byte(9));
        db.guardar_mercado(&mercado(acciones, true)).unwrap();
        db.guardar_mercado(&mercado(otro, false)).unwrap();
        let (a, b) = (address!("FcC4343f766Af57a157BCe775631eaC1736a3b38"), address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436"));
        db.guardar_cuenta(acciones, a).unwrap();
        db.guardar_cuenta(acciones, b).unwrap();
        db.guardar_cuenta(otro, a).unwrap();
        let dir = std::env::temp_dir().join(format!("shield_compartido_{}", std::process::id()));
        let ruta = dir.join("cubierta.json");
        let _ = std::fs::remove_dir_all(&dir);
        // only the bStock market's accounts, sorted; the folder is created if missing
        assert_eq!(escribir_cubierta(&db, &ruta).unwrap(), 2);
        assert_eq!(lectura::leer_cubierta(&ruta).unwrap(), vec![(acciones, b), (acciones, a)]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn coverage_says_whether_it_reached_june() {
        let c = cobertura(100, 500, 120, Some(1_781_740_800), Some(1_781_800_000), false);
        assert_eq!((c["complete"].as_bool(), c["fromBlock"].as_u64(), c["from_ms"].as_i64()), (Some(true), Some(100), Some(1_781_740_800_000)));
        let c = cobertura(400, 500, 120, None, None, true);
        assert_eq!((c["complete"].as_bool(), c["nodeKeepsOldLogs"].as_bool()), (Some(false), Some(false)));
    }
}
