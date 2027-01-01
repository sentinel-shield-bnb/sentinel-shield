//! `shield radar`: every bStock loan on Lista Lending and its exposure to a weekend gap, published
//! as `radar.json` for the website. Read-only, like the rest of the watcher.
//!
//! Each run reads the blocks that came since the last one from the node and, for a few minutes, what
//! is still missing back to 18 June 2026 (when Lista added bStocks) from SQD's public Portal, which
//! needs no key, or from other archives the owner sets. The node only keeps about a minute of logs, so
//! the new blocks are followed all the while. The JSON says how much of the history is still to be read.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::{Duration, Instant};

use alloy::primitives::{Address, B256};
use alloy::providers::Provider;
use alloy::rpc::types::Log;
use anyhow::{Context, Result};
use serde_json::{json, Value};
use shield_lista::cadena::{primeras_acciones, Dir};
use shield_lista::historial::{self, Consulta, Fin};
use shield_lista::horario::{hora_utc, siguiente_cambio_bolsa};
use shield_lista::lectura;
use shield_lista::radar::{self, RadarDb};
use shield_lista::venus;
use tracing::{info, warn};

use crate::rpc::{http_provider, CUPS};
use crate::secretos;

/// Positions and radar.json are refreshed at most this often (new blocks are read on every run).
const ESCRIBIR_CADA_S: i64 = 240;
/// Markets are also searched on-chain, without logs, this often (and whenever none is known).
const BUSCAR_MERCADOS_CADA_S: i64 = 86_400;
/// New blocks are read this often while the history is being read: the node keeps about a minute.
const SEGUIR_CADA: Duration = Duration::from_secs(20);
/// Requests at a time to a node that keeps old logs.
const PARALELO: usize = 4;
/// Most a request to an archive may take, body included.
const PETICION_MAX: Duration = Duration::from_secs(60);
/// Longest wait between two tries at an archive that fails, unless it asks for more.
const ESPERA_MAX: Duration = Duration::from_secs(60);
/// How the history is kept; a change here reads it again from the start.
const HISTORIA: &str = "2";
/// How markets are told apart; a change here classifies the stored ones again.
const CLASIFICACION: &str = "2";

fn ahora_s() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Each liquidation block's time, for the logs that come without it.
async fn horas<P: Provider>(p: &P, logs: &[Log]) -> HashMap<u64, i64> {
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

/// Stores what some logs say: markets, accounts and liquidations from Moolah's events, and bStocks
/// from the switch's. Returns (markets, accounts, liquidations) added.
async fn guardar_logs<P: Provider>(p: &P, d: &Dir, db: &RadarDb, logs: &[Log], horas: &HashMap<u64, i64>) -> Result<(usize, usize, usize)> {
    let mut nuevas: Vec<Address> = logs
        .iter()
        .filter(|l| l.address() == d.interruptor)
        .filter_map(lectura::decodificar)
        .filter_map(|e| match e {
            lectura::EventoInt::Accion { token, .. } | lectura::EventoInt::Alta { token, .. } => Some(token),
            lectura::EventoInt::Global { .. } => None,
        })
        .collect();
    if !nuevas.is_empty() {
        let conocidas: HashSet<Address> = db.acciones()?.into_iter().map(|(_, t)| t).collect();
        nuevas.sort();
        nuevas.dedup();
        nuevas.retain(|t| !conocidas.contains(t));
    }
    if !nuevas.is_empty() {
        let simbolos = lectura::simbolos(p, d, &nuevas).await?;
        for (t, s) in nuevas.iter().zip(&simbolos) {
            db.guardar_accion(s, *t)?;
        }
        info!("radar: {} bStocks more on Lista's market switch: {}", nuevas.len(), simbolos.join(", "));
    }
    let eventos: Vec<_> = logs.iter().filter(|l| l.address() == d.moolah).filter_map(radar::decodificar).collect();
    db.guardar_eventos(p, d, &eventos, horas).await
}

/// New blocks since the last time, from the node. The ones it has already dropped (Chainstack's free
/// plan treats anything 127 blocks behind the head as archive) go to what is still to be read.
async fn nuevos<P: Provider, PL: Provider>(p: &P, pl: &PL, d: &Dir, db: &RadarDb, tramo: u64, paralelo: usize) -> Result<()> {
    let cabeza = pl.get_block_number().await.context("the RPC gives no block number")?;
    let Some(u) = db.numero("ultimo")?.filter(|u| *u < cabeza) else { return Ok(()) };
    let r = radar::recorrer(pl, &radar::filtro(d), u + 1, cabeza, tramo, paralelo, Instant::now() + Duration::from_secs(600)).await;
    let (m, c, l) = guardar_logs(p, d, db, &r.logs, &horas(pl, &r.logs).await).await?;
    db.guardar_hueco(u + 1, r.desde.saturating_sub(1))?;
    db.poner("ultimo", &cabeza.to_string())?;
    if m + c + l > 0 {
        info!("radar: blocks {}-{cabeza} · {} logs · new: {m} bStock markets, {c} accounts, {l} liquidations", r.desde, r.logs.len());
    }
    Ok(())
}

/// A place to read old logs from, and how it is doing in this run.
struct Fuente {
    url: String,
    /// SQD's Portal; if not, a JSON-RPC node.
    portal: bool,
    /// The Portal's newest block, once asked.
    tope: Option<u64>,
    /// Blocks per request, on a node.
    tramo: u64,
    /// It is not asked again before this.
    libre: Instant,
    /// Failures in a row.
    fallos: u32,
    /// Not used any more in this run.
    fuera: bool,
    bloques: u64,
    peticiones: u64,
    errores: u64,
    ultimo: Option<String>,
}

impl Fuente {
    fn nueva(url: &str, tramo: Option<u64>) -> Self {
        let tramo = tramo.unwrap_or(historial::TRAMO.0).clamp(historial::TRAMO.1, historial::TRAMO.0);
        Self { url: url.to_string(), portal: url.contains("/datasets/"), tope: None, tramo, libre: Instant::now(), fallos: 0, fuera: false, bloques: 0, peticiones: 0, errores: 0, ultimo: None }
    }

    /// After a failure: as long as it asks for, or longer each time.
    fn esperar(&mut self, pide: Option<Duration>, motivo: String) {
        self.fallos += 1;
        let propia = Duration::from_secs(1 << self.fallos.min(6)).min(ESPERA_MAX);
        self.libre = Instant::now() + pide.unwrap_or_default().max(propia);
        self.error(motivo);
    }

    fn error(&mut self, motivo: String) {
        self.errores += 1;
        self.ultimo = Some(motivo);
    }

    /// What to do after a request ended this way.
    fn anotar(&mut self, fin: Fin) {
        match fin {
            Fin::Bien => {}
            Fin::SinDatos => self.fuera = true,
            Fin::Esperar(d, m) => self.esperar(d, m),
            Fin::Menos(m) if !self.portal && self.tramo > historial::TRAMO.1 => {
                self.tramo = (self.tramo / 2).max(historial::TRAMO.1);
                self.error(m);
            }
            Fin::Menos(m) => self.esperar(None, m),
            Fin::No(m) => {
                self.fuera = true;
                self.error(m);
            }
        }
    }

    fn resumen(&self) -> String {
        let mal = self.ultimo.as_ref().map(|m| format!(", {} failed (the last: {})", self.errores, secretos::limpiar(m))).unwrap_or_default();
        format!("{}: {} blocks in {} requests{mal}", crate::comandos::host(&self.url), miles(self.bloques), self.peticiones)
    }
}

fn miles(n: u64) -> String {
    let s = n.to_string();
    s.as_bytes().rchunks(3).rev().map(|c| std::str::from_utf8(c).unwrap_or("")).collect::<Vec<_>>().join(",")
}

/// Reads what is still missing of the history until `plazo`, newest blocks first, from the first
/// source that is not waiting. The Portal reads a range from the bottom up, as far as each answer
/// gets; a node, from the top down, some thousands of blocks at a time. Whatever arrives counts.
async fn leer_historia<P: Provider>(p: &P, d: &Dir, db: &RadarDb, fuentes: &mut [Fuente], plazo: Instant) -> Result<()> {
    let c = historial::cliente()?;
    let q = Consulta { contratos: radar::contratos(d), temas: radar::temas() };
    loop {
        let queda = plazo.saturating_duration_since(Instant::now());
        let huecos = db.huecos()?;
        if huecos.is_empty() || queda < Duration::from_secs(2) {
            return Ok(());
        }
        let ahora = Instant::now();
        let Some(f) = fuentes.iter_mut().find(|f| !f.fuera && f.libre <= ahora) else {
            // all of them waiting: until the first is free again
            let Some(t) = fuentes.iter().filter(|f| !f.fuera).map(|f| f.libre).min() else { return Ok(()) };
            tokio::time::sleep_until(t.min(plazo).into()).await;
            continue;
        };
        if f.portal && f.tope.is_none() {
            f.peticiones += 1;
            match historial::cabeza(&c, &f.url).await {
                Ok(n) => f.tope = Some(n),
                Err(fin) => f.anotar(fin),
            }
            continue;
        }
        let Some((a, b)) = huecos.into_iter().find(|(a, _)| f.tope.is_none_or(|t| *a <= t)) else {
            f.fuera = true; // only blocks newer than its head are left
            continue;
        };
        let b = f.tope.map_or(b, |t| b.min(t));
        let limite = queda.min(PETICION_MAX);
        let r = if f.portal { historial::portal(&c, &f.url, &q, a, b, limite).await } else { historial::nodo(&c, &f.url, &q, a, b, f.tramo, PARALELO, limite).await };
        f.peticiones += r.peticiones;
        guardar_logs(p, d, db, &r.logs, &HashMap::new()).await?;
        if let Some((x, y)) = r.leido {
            db.leido(x, y)?;
            f.bloques += y + 1 - x;
            f.fallos = 0;
        }
        f.anotar(r.fin);
    }
}

/// The time of the liquidations that came without it, from the nodes that keep old headers.
async fn poner_horas(db: &RadarDb, fuentes: &[Fuente]) -> Result<()> {
    let faltan = db.bloques_sin_hora(60)?;
    let Some(f) = fuentes.iter().find(|f| !f.portal && !f.fuera) else { return Ok(()) };
    if faltan.is_empty() {
        return Ok(());
    }
    let c = historial::cliente()?;
    for b in faltan {
        match historial::hora(&c, &f.url, b).await {
            Some(t) => db.poner_hora(b, t)?,
            None => break,
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub async fn ejecutar(env: &Path, d: &Dir, ruta_db: &Path, salida: &Path, ruta_cubierta: &Path, minutos: f64, tramo: u64, paralelo: usize) -> Result<()> {
    let inicio = Instant::now();
    let plazo = inicio + Duration::from_secs_f64(minutos.clamp(0.1, 60.0) * 60.0);
    let (rpc, rpc_logs) = crate::comandos::rpc_bsc(env)?;
    let p = http_provider(&rpc, CUPS)?;
    let pl = http_provider(&rpc_logs, CUPS)?;
    let db = RadarDb::abrir(ruta_db)?;
    // where the history is read from: an RPC of the owner's that keeps old logs, then the public archive
    let mut archivos = crate::comandos::archivos(env);
    if rpc_logs != rpc {
        archivos.insert(0, rpc_logs.clone());
    }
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
    let filtro = radar::filtro(d);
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
    if db.leer("clasificacion")?.as_deref() != Some(CLASIFICACION) {
        match db.reclasificar(&p, d).await {
            Ok(n) => {
                db.poner("clasificacion", CLASIFICACION)?;
                info!("radar: stored markets classified again, {n} changed");
            }
            Err(e) => warn!("radar: the stored markets could not be classified again ({}); next run", secretos::limpiar(&format!("{e:#}"))),
        }
    }
    let mut acciones = primeras_acciones();
    acciones.extend(db.acciones()?.into_iter().filter(|(_, t)| !primeras_acciones().iter().any(|(_, x)| x == t)));
    let buscado = db.leer("mercados_t")?.and_then(|t| t.parse::<i64>().ok());
    // the first time, or after a change in how it is kept: everything from June to now is to be read
    if db.leer("historia")?.as_deref() != Some(HISTORIA) {
        db.vaciar_huecos()?;
        db.guardar_hueco(objetivo, cabeza)?;
        db.poner("ultimo", &cabeza.to_string())?;
        for viejo in ["primero", "huecos", "sin_archivo_t", "archivo", "ventana", "acciones_hasta"] {
            db.quitar(viejo)?;
        }
        db.poner("historia", HISTORIA)?;
    }
    // once every block since June has been read, the events already gave every market
    let completo = db.huecos()?.is_empty();
    let hay_nuevas = db.numero("mercados_n")?.is_none_or(|n| n < acciones.len() as u64);
    if db.mercados()?.iter().all(|m| !m.accion) || (!completo && (hay_nuevas || buscado.is_none_or(|t| ahora_s() - t > BUSCAR_MERCADOS_CADA_S))) {
        match shield_lista::mercados::buscar(&p, d, &acciones).await {
            Ok(b) => {
                let ids: Vec<_> = b
                    .mercados
                    .iter()
                    .map(|m| (m.id, Some(radar::Params { prestado: m.prestado.1, colateral: m.colateral.1, oraculo: m.oraculo, irm: m.irm, lltv: m.lltv })))
                    .collect();
                for m in radar::clasificar(&p, d, &ids).await? {
                    db.guardar_mercado(&radar::Mercado { accion: true, corto: false, ..m })?;
                }
                db.poner("mercados_t", &ahora_s().to_string())?;
                db.poner("mercados_n", &acciones.len().to_string())?;
                info!("radar: {} bStock markets found on-chain without logs ({} candidates)", b.mercados.len(), b.candidatos);
            }
            Err(e) => warn!("radar: the on-chain market search failed ({}); it tries again next run", secretos::limpiar(&format!("{e:#}"))),
        }
    }

    // 1. new blocks since the last run
    nuevos(&p, &pl, d, &db, tramo, paralelo).await?;

    // 2. what is still missing back to 18 June, while time lasts. The new blocks are followed all the
    //    while: a minute later the node would not have them any more
    let antes = db.pendientes()?;
    let medido = |url: &str| -> Result<Option<u64>> {
        let v = db.leer(&format!("tramo:{}", crate::comandos::host(url)))?;
        Ok(v.and_then(|v| v.split_once(':').and_then(|(n, t)| Some((n.parse::<u64>().ok()?, t.parse::<i64>().ok()?)))).filter(|(_, t)| ahora_s() - t < 86_400).map(|(n, _)| n))
    };
    let mut fuentes = Vec::new();
    for a in &archivos {
        fuentes.push(Fuente::nueva(a, medido(a)?));
    }
    if antes > 0 && !fuentes.is_empty() {
        let seguir = async {
            loop {
                tokio::time::sleep(SEGUIR_CADA).await;
                if let Err(e) = nuevos(&p, &pl, d, &db, tramo, paralelo).await {
                    warn!("radar: the newest blocks could not be read ({}); it tries again", secretos::limpiar(&format!("{e:#}")));
                }
            }
        };
        tokio::select! {
            r = leer_historia(&p, d, &db, &mut fuentes, plazo) => if let Err(e) = r {
                warn!("radar: the history could not be stored ({}); it goes on next run", secretos::limpiar(&format!("{e:#}")));
            },
            () = seguir => {}
        }
        nuevos(&p, &pl, d, &db, tramo, paralelo).await?;
        for f in fuentes.iter().filter(|f| !f.portal && f.tramo < historial::TRAMO.0) {
            let clave = format!("tramo:{}", crate::comandos::host(&f.url));
            if medido(&f.url)? != Some(f.tramo) {
                db.poner(&clave, &format!("{}:{}", f.tramo, ahora_s()))?;
            }
        }
        let quedan = db.pendientes()?;
        info!(
            "radar: history {} % read, {} blocks to go · {}",
            porcentaje(quedan, objetivo, cabeza),
            miles(quedan),
            fuentes.iter().filter(|f| f.peticiones > 0).map(Fuente::resumen).collect::<Vec<_>>().join(" · ")
        );
    }
    poner_horas(&db, &fuentes).await?;

    // who has borrowed on Venus lately, for the reads of the loans that are there. It holds nothing else back
    if let Err(e) = venus_al_dia(&pl, &db, cabeza, tramo, paralelo).await {
        warn!("radar: Venus's borrowers could not be brought up to date ({}); next run", secretos::limpiar(&format!("{e:#}")));
    }

    // the cover list for the defense's reads, on every run: every bStock market and borrower known
    if let Err(e) = escribir_cubierta(&db, ruta_cubierta) {
        warn!("radar: the cover list was not written ({})", secretos::limpiar(&format!("{e:#}")));
    }

    // and the list of stocks for the watcher
    if let Err(e) = escribir_acciones(&db, &ruta_cubierta.with_file_name("acciones.json")) {
        warn!("radar: the list of stocks was not written ({})", secretos::limpiar(&format!("{e:#}")));
    }

    // 3. positions, prices and totals, read now (every few minutes: new blocks are read more often)
    let escrito = db.leer("escrito_t")?.and_then(|t| t.parse::<i64>().ok());
    if escrito.is_some_and(|t| ahora_s() - t < ESCRIBIR_CADA_S) && salida.exists() {
        return Ok(());
    }
    let mercados: Vec<_> = db.mercados()?.into_iter().filter(|m| m.accion || m.corto).collect();
    let cuentas = db.cuentas()?;
    let (estados, prestamos) = radar::leer_prestamos(&p, d, &mercados, &cuentas).await?;
    db.poner_abiertos(&prestamos.iter().filter(|x| !x.deuda.is_zero()).map(|x| (x.mercado, x.cuenta)).collect::<Vec<_>>())?;
    let liquidaciones = db.liquidaciones()?;
    // the newest stretch without a gap: from the last block still to be read, or from June
    let huecos = db.huecos()?;
    let cabeza = db.numero("ultimo")?.unwrap_or(cabeza);
    let primero = huecos.first().map_or(objetivo, |(_, b)| b + 1).min(cabeza);
    let t_cabeza = lectura::hora_bloque(&p, cabeza).await.ok();
    let t_primero = match lectura::hora_bloque(&pl, primero).await {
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
    v["coverage"] = cobertura(primero, cabeza, objetivo, db.pendientes()?, t_primero, t_cabeza);
    // the public archive, if it is in use; an address of the owner's own is not published
    v["coverage"]["archives"] = json!(archivos.iter().filter(|a| a.as_str() == historial::PORTAL).map(|a| crate::comandos::host(a)).collect::<Vec<_>>());
    v["stocksListed"] = json!(db.acciones()?.len().max(primeras_acciones().len()));
    let (abierta, cambio) = siguiente_cambio_bolsa(ahora_s());
    v["wallStreet"] = json!({ "open": abierta, "nextChange": cambio * 1000 });
    crate::web::escribir(salida, &v)?;
    crate::web::escribir(&salida.with_file_name("resumen.json"), &resumen_corto(&v))?;
    db.poner("escrito_t", &ahora_s().to_string())?;
    info!(
        "radar: {} bStock markets, {} accounts, {} loans with debt ({:.0} USD) · up to block {cabeza}{} · {:.0} s · {}",
        mercados.len(),
        cuentas.len(),
        v["loans"]["count"],
        v["loans"]["debtUsd"].as_f64().unwrap_or(0.0),
        if huecos.is_empty() { ", complete since 18 June" } else { "" },
        inicio.elapsed().as_secs_f64(),
        salida.display()
    );
    Ok(())
}

/// The last accounts to borrow USDC on Venus, as they were kept: [[account, block]].
fn de_venus(db: &RadarDb) -> Result<Vec<(Address, u64)>> {
    Ok(db.leer("venus")?.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default())
}

/// Reads who has borrowed there since the last run, or in the last two days. What a node doesn't give is left for the next
/// one: it goes on from the newest block that it has without a gap.
async fn venus_al_dia<P: Provider>(pl: &P, db: &RadarDb, cabeza: u64, tramo: u64, paralelo: usize) -> Result<()> {
    let desde = db.numero("venus_hasta")?.map_or(cabeza.saturating_sub(venus::ATRAS), |b| b + 1).max(cabeza.saturating_sub(venus::ATRAS));
    if desde > cabeza {
        return Ok(());
    }
    let r = radar::recorrer(pl, &venus::filtro(), desde, cabeza, tramo, paralelo, Instant::now() + Duration::from_secs(60)).await;
    let l = venus::juntar(de_venus(db)?, r.logs.iter().filter_map(venus::prestatario));
    db.poner("venus", &serde_json::to_string(&l)?)?;
    // from the top down: if it stopped halfway, what is newer than that is in already
    db.poner("venus_hasta", &cabeza.to_string())?;
    if let Some(m) = r.cortado {
        anyhow::bail!("only from block {} on: {m}", r.desde);
    }
    Ok(())
}

/// Writes every (market, account) the radar knows in bStock markets, sorted, for `position --cover`:
/// the defense reads its loans together with all of them, so the RPC cannot tell which one it
/// watches. It holds borrowers' addresses, so it goes next to the radar's database, never to the
/// website. Each one says whether it owed something the last time the loans were read, for the
/// enclave, which reads its loans among some of them only. With them, the last to borrow on Venus.
/// Returns how many accounts of Lista it lists.
pub fn escribir_cubierta(db: &RadarDb, ruta: &Path) -> Result<usize> {
    let acciones: HashSet<B256> = db.mercados()?.into_iter().filter(|m| m.accion).map(|m| m.id).collect();
    let mut cuentas: Vec<(B256, Address)> = db.cuentas()?.into_iter().filter(|(m, _)| acciones.contains(m)).collect();
    cuentas.sort();
    cuentas.dedup();
    if let Some(dir) = ruta.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir).with_context(|| format!("cannot create {}", dir.display()))?;
    }
    let abiertos = db.abiertos()?;
    let lista: Vec<Value> = cuentas.iter().map(|x| json!([x.0.to_string(), x.1.to_string(), u8::from(abiertos.contains(x))])).collect();
    crate::web::escribir(ruta, &json!({ "formato": 1, "generado_ms": ahora_s() * 1000, "cuentas": lista, "venus": de_venus(db)?.iter().map(|(a, _)| a.to_string()).collect::<Vec<_>>() }))?;
    Ok(cuentas.len())
}

/// The bStocks known, for the watcher (`watch --listed`): it records the price of each.
pub fn escribir_acciones(db: &RadarDb, ruta: &Path) -> Result<usize> {
    let mut acciones = db.acciones()?;
    acciones.sort();
    let lista: Vec<Value> = acciones.iter().map(|(s, t)| json!([s, t.to_string()])).collect();
    crate::web::escribir(ruta, &json!({ "formato": 1, "generado_ms": ahora_s() * 1000, "acciones": lista }))?;
    Ok(acciones.len())
}

/// The totals alone, for the home page: a small file instead of the whole list of markets.
fn resumen_corto(v: &Value) -> Value {
    let mut liq = v["liquidations"].clone();
    if let Some(o) = liq.as_object_mut() {
        o.remove("latest");
    }
    json!({
        "format": v["format"], "version": v["version"], "generated_ms": v["generated_ms"], "coverage": v["coverage"],
        "wallStreet": v["wallStreet"], "stocksListed": v["stocksListed"], "markets": v["markets"].as_array().map_or(0, Vec::len),
        "loans": v["loans"], "shorts": v["shorts"], "exposure": v["exposure"], "liquidations": liq,
    })
}

/// How much of the history from `objetivo` to `cabeza` has been read, in %: never 100 before the end.
fn porcentaje(quedan: u64, objetivo: u64, cabeza: u64) -> f64 {
    let total = (cabeza + 1).saturating_sub(objetivo).max(1);
    if quedan == 0 {
        return 100.0;
    }
    (((total.saturating_sub(quedan)) as f64 / total as f64 * 10_000.0).floor() / 100.0).min(99.99)
}

/// What blocks the radar has read, for the website to say it plainly.
pub fn cobertura(primero: u64, cabeza: u64, objetivo: u64, quedan: u64, t_primero: Option<i64>, t_cabeza: Option<i64>) -> Value {
    json!({
        "fromBlock": primero.min(cabeza),
        "toBlock": cabeza,
        "from_ms": t_primero.map(|t| t * 1000),
        "to_ms": t_cabeza.map(|t| t * 1000),
        "fromText": t_primero.map(hora_utc),
        "complete": quedan == 0,
        "pct": porcentaje(quedan, objetivo, cabeza),
        "pendingBlocks": quedan,
        "startBlock": objetivo,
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
        let mercado = |id: B256, accion: bool| radar::Mercado { id, params, accion, corto: false, simbolo: "X".into(), simbolo_prestado: "USDC".into(), dec_colateral: 18, dec_prestado: 18 };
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
        db.poner_abiertos(&[(acciones, a)]).unwrap();
        escribir_cubierta(&db, &ruta).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&ruta).unwrap()).unwrap();
        assert_eq!((&v["cuentas"][0][2], &v["cuentas"][1][2]), (&json!(0), &json!(1)), "who owes something is marked");
        assert_eq!(v["venus"], json!([]), "nobody on Venus yet");
        db.poner("venus", &serde_json::to_string(&vec![(b, 9u64), (a, 7u64)]).unwrap()).unwrap();
        escribir_cubierta(&db, &ruta).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&ruta).unwrap()).unwrap();
        assert_eq!(v["venus"], json!([b.to_string(), a.to_string()]), "the last to borrow there, by their name alone");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// What the stand-in archive was asked for: true if it was the Portal, and the blocks it gave.
    type Vistas = std::sync::Arc<std::sync::Mutex<Vec<(bool, u64, u64)>>>;

    /// A stand-in for both kinds of archive, on the same short chain: SQD's Portal under
    /// /datasets/x, which answers at most `paso` blocks at a time and is full whenever `lleno` says
    /// so, and a node with old logs, which wants at most `rango` blocks per request.
    async fn archivos_falsos(tope: u64, paso: u64, rango: u64, logs: Vec<(u64, Value)>, lleno: fn(usize) -> bool) -> (String, Vistas) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let s = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", s.local_addr().unwrap());
        let vistas = Vistas::default();
        let (v, logs) = (vistas.clone(), std::sync::Arc::new(logs));
        let mut n_portal = 0usize;
        tokio::spawn(async move {
            loop {
                let (mut c, _) = s.accept().await.unwrap();
                let (mut b, mut t) = (Vec::new(), [0u8; 8192]);
                let (linea, q) = loop {
                    let n = c.read(&mut t).await.unwrap();
                    b.extend_from_slice(&t[..n]);
                    let txt = String::from_utf8_lossy(&b).to_string();
                    let Some((cab, resto)) = txt.split_once("\r\n\r\n") else { continue };
                    let largo = cab.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length: ").and_then(|x| x.parse::<usize>().ok())).unwrap_or(0);
                    if resto.len() >= largo {
                        break (cab.lines().next().unwrap_or("").to_string(), serde_json::from_str::<Value>(resto).unwrap_or(Value::Null));
                    }
                };
                let quiere = |l: &Value, dirs: &Value, temas: &Value| dirs.as_array().unwrap().contains(&l["address"]) && temas.as_array().unwrap().contains(&l["topics"][0]);
                let hex = |x: &Value| u64::from_str_radix(x.as_str().unwrap().trim_start_matches("0x"), 16).unwrap();
                let (estado, cuerpo) = if linea.contains("/head") {
                    (200, json!({ "number": tope, "hash": "0x00" }).to_string())
                } else if linea.contains("/stream") {
                    n_portal += 1;
                    if lleno(n_portal - 1) {
                        (529, json!({ "error": { "type": "rate_limit_error", "code": "overloaded", "message": "Service is overloaded" } }).to_string())
                    } else {
                        let (a, b) = (q["fromBlock"].as_u64().unwrap(), q["toBlock"].as_u64().unwrap());
                        assert!(b <= tope, "never asks above the archive's head");
                        let fin = b.min(a + paso - 1);
                        v.lock().unwrap().push((true, a, fin));
                        let f = &q["logs"][0];
                        let mut lineas: Vec<String> = logs.iter().filter(|(n, l)| (a..fin).contains(n) && quiere(l, &f["address"], &f["topic0"])).map(|(n, l)| json!({ "header": { "number": n, "timestamp": 1_781_740_800 + n }, "logs": [l] }).to_string()).collect();
                        let del_fin: Vec<&Value> = logs.iter().filter(|(n, l)| *n == fin && quiere(l, &f["address"], &f["topic0"])).map(|(_, l)| l).collect();
                        lineas.push(json!({ "header": { "number": fin, "timestamp": 1_781_740_800 + fin }, "logs": del_fin }).to_string());
                        (200, lineas.join("\n"))
                    }
                } else if q["method"] == "eth_getBlockByNumber" {
                    (200, json!({ "jsonrpc": "2.0", "id": 1, "result": { "timestamp": format!("{:#x}", 1_781_740_800 + hex(&q["params"][0])) } }).to_string())
                } else {
                    let f = &q["params"][0];
                    let (a, b) = (hex(&f["fromBlock"]), hex(&f["toBlock"]));
                    let fila = |n: &u64, l: &Value| {
                        let mut l = l.clone();
                        l["blockNumber"] = json!(format!("{n:#x}"));
                        l["logIndex"] = json!(format!("{:#x}", l["logIndex"].as_u64().unwrap()));
                        l["transactionIndex"] = json!("0x0");
                        l
                    };
                    if b + 1 - a > rango {
                        (200, json!({ "jsonrpc": "2.0", "id": 1, "error": { "code": 35, "message": format!("ranges over {rango} blocks are not supported") } }).to_string())
                    } else if f["address"].is_string() {
                        // «does the node have logs that old?»: it does
                        (200, json!({ "jsonrpc": "2.0", "id": 1, "result": [fila(&a, &logs[0].1)] }).to_string())
                    } else {
                        v.lock().unwrap().push((false, a, b));
                        let r: Vec<Value> = logs.iter().filter(|(n, l)| (a..=b).contains(n) && quiere(l, &f["address"], &f["topics"][0])).map(|(n, l)| fila(n, l)).collect();
                        (200, json!({ "jsonrpc": "2.0", "id": 1, "result": r }).to_string())
                    }
                };
                let _ = c.write_all(format!("HTTP/1.1 {estado} X\r\nretry-after: 1\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{cuerpo}", cuerpo.len()).as_bytes()).await;
            }
        });
        (url, vistas)
    }

    fn en_json<T: alloy::sol_types::SolEvent>(contrato: Address, e: &T, i: u64) -> Value {
        let d = e.encode_log_data();
        json!({ "address": format!("{contrato:#x}"), "logIndex": i, "transactionHash": format!("0x{}", "07".repeat(32)),
                "topics": d.topics().iter().map(|t| format!("{t:#x}")).collect::<Vec<_>>(), "data": d.data.to_string() })
    }

    /// The whole history of a short chain: the Portal goes up until it is full, the node takes over
    /// from the top, and between the two every block is read once. It learns a bStock from the
    /// switch and finds its market, its borrowers and a liquidation.
    #[tokio::test]
    async fn two_archives_read_the_history_between_them() {
        use alloy::primitives::{address, U256};
        use alloy::providers::ProviderBuilder;
        use alloy::sol_types::SolCall;
        use alloy::transports::mock::Asserter;
        use shield_lista::bindings::{IERC20Meta, IMoolah, IMoolahEventos as E, IMulticall3, IStockSwitch};
        let d = Dir::default();
        let e18 = U256::from(10u64).pow(U256::from(18u64));
        let (spyb, usdt) = (address!("00000000000000000000000000000000000000d4"), address!("55d398326f99059fF775485246999027B3197955"));
        let (id, viejo) = (B256::repeat_byte(3), B256::repeat_byte(4));
        let (ana, eva, leo) = (address!("00000000000000000000000000000000000000a1"), address!("00000000000000000000000000000000000000a2"), address!("00000000000000000000000000000000000000a3"));
        let mp = E::MarketParams { loanToken: usdt, collateralToken: spyb, oracle: d.oraculo, irm: Address::ZERO, lltv: U256::from(75u64) * e18 / U256::from(100u64) };
        let borrow = |id: B256, q: Address| E::Borrow { id, caller: q, onBehalf: q, receiver: q, assets: e18, shares: e18 };
        let (inicio, tope, cabeza) = (1_000u64, 60_000u64, 60_050u64);
        // the Portal answers once, is full twice and then answers again
        let (url, vistas) = archivos_falsos(
            tope,
            7_000,
            5_000,
            vec![
                (inicio, en_json(d.interruptor, &IStockSwitch::StockSet { token: spyb, registered: true }, 0)),
                (1_500, en_json(d.moolah, &E::CreateMarket { id, marketParams: mp.clone() }, 0)),
                (20_000, en_json(d.moolah, &borrow(id, ana), 1)),
                (31_000, en_json(d.moolah, &E::Liquidate { id, caller: ana, borrower: eva, repaidAssets: e18, repaidShares: e18, seizedAssets: e18, badDebtAssets: U256::ZERO, badDebtShares: U256::ZERO }, 2)),
                (59_990, en_json(d.moolah, &borrow(viejo, leo), 3)),
            ],
            |n| n == 1 || n == 2,
        )
        .await;

        let db = RadarDb::en_memoria().unwrap();
        let params = radar::Params { prestado: usdt, colateral: spyb, oraculo: d.oraculo, irm: Address::ZERO, lltv: U256::ZERO };
        db.guardar_mercado(&radar::Mercado { id: viejo, params, accion: true, corto: false, simbolo: "SPYB".into(), simbolo_prestado: "USDT".into(), dec_colateral: 18, dec_prestado: 18 }).unwrap();
        db.guardar_hueco(inicio, cabeza).unwrap();

        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let res = |b: Vec<u8>| IMulticall3::Result { success: true, returnData: b.into() };
        let agregado = |v: Vec<IMulticall3::Result>| -> alloy::primitives::Bytes { IMulticall3::aggregate3Call::abi_encode_returns(&v).into() };
        // the new market's parameters, then its tokens (the switch's bStock is already a known market's collateral)
        asserter.push_success(&agregado(vec![res(IMoolah::idToMarketParamsCall::abi_encode_returns(&IMoolah::idToMarketParamsReturn { loanToken: usdt, collateralToken: spyb, oracle: d.oraculo, irm: Address::ZERO, lltv: mp.lltv }))]));
        let ficha = |s: &str, r: bool| vec![res(IERC20Meta::symbolCall::abi_encode_returns(&s.to_string())), res(IERC20Meta::decimalsCall::abi_encode_returns(&18u8)), res(IStockSwitch::registeredCall::abi_encode_returns(&r))];
        asserter.push_success(&agregado([ficha("SPYB", true), ficha("USDT", false)].concat()));

        let mut fuentes = vec![Fuente::nueva(&format!("{url}/datasets/x"), None), Fuente::nueva(&url, None)];
        assert_eq!((fuentes[0].portal, fuentes[1].portal, fuentes[1].tramo), (true, false, 10_000));
        leer_historia(&p, &d, &db, &mut fuentes, Instant::now() + Duration::from_secs(60)).await.unwrap();
        assert_eq!((db.pendientes().unwrap(), db.huecos().unwrap().len()), (0, 0), "nothing is left to read");
        // every block from the start to the newest, once, whoever read it
        let mut leidos = vistas.lock().unwrap().clone();
        assert!(leidos.iter().any(|x| x.0) && leidos.iter().any(|x| !x.0), "both took part: {leidos:?}");
        leidos.sort_by_key(|x| x.1);
        assert_eq!((leidos.first().unwrap().1, leidos.last().unwrap().2), (inicio, cabeza));
        assert!(leidos.windows(2).all(|w| w[1].1 == w[0].2 + 1), "{leidos:?}");
        // the node wanted half the blocks, and the Portal was full
        assert_eq!((fuentes[1].tramo, fuentes[1].errores), (5_000, 1));
        assert!(fuentes[0].errores >= 1 && fuentes[0].resumen().contains("HTTP 529, overloaded: Service is overloaded"), "{}", fuentes[0].resumen());
        assert_eq!(fuentes.iter().map(|f| f.bloques).sum::<u64>(), cabeza + 1 - inicio);

        let mut cuentas = db.cuentas().unwrap();
        cuentas.sort();
        assert_eq!(cuentas, vec![(id, ana), (id, eva), (viejo, leo)]);
        assert_eq!(db.acciones().unwrap().len(), 1);
        // the liquidation came from the node, without its time: it is asked for apart
        assert_eq!(db.liquidaciones().unwrap()[0].t_s, None);
        poner_horas(&db, &fuentes).await.unwrap();
        let l = db.liquidaciones().unwrap();
        assert_eq!((l.len(), l[0].prestatario, l[0].t_s), (1, eva, Some(1_781_740_800 + 31_000)));

        // later: a few blocks the node of the day had dropped
        db.guardar_hueco(cabeza + 10, cabeza + 90).unwrap();
        let (url, vistas) = archivos_falsos(cabeza + 500, 7_000, 5_000, vec![(cabeza + 20, en_json(d.moolah, &borrow(id, leo), 9))], |_| false).await;
        leer_historia(&p, &d, &db, &mut [Fuente::nueva(&format!("{url}/datasets/x"), None)], Instant::now() + Duration::from_secs(60)).await.unwrap();
        assert_eq!(*vistas.lock().unwrap(), vec![(true, cabeza + 10, cabeza + 90)]);
        assert!(db.huecos().unwrap().is_empty() && db.cuentas().unwrap().contains(&(id, leo)));

        // the list the watcher reads, and the home page's short file
        let dir = std::env::temp_dir().join(format!("shield_acciones_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(escribir_acciones(&db, &dir.join("acciones.json")).unwrap(), 1);
        assert_eq!(shield_lista::vigia::leer_acciones(&dir.join("acciones.json")), vec![("SPYB".to_string(), spyb)]);
        let _ = std::fs::remove_dir_all(&dir);
        let corto = resumen_corto(&json!({ "markets": [1, 2], "loans": { "count": 3 }, "liquidations": { "count": 1, "latest": [1] } }));
        assert_eq!((corto["markets"].as_u64(), corto["loans"]["count"].as_u64()), (Some(2), Some(3)));
        assert!(corto["liquidations"].get("latest").is_none());
    }

    /// Nobody answers: it keeps trying until its time is up, gives up on the one that is no use, and
    /// what was left to read is still there.
    #[tokio::test]
    async fn with_every_archive_failing_nothing_is_lost() {
        use alloy::providers::ProviderBuilder;
        use alloy::transports::mock::Asserter;
        let (url, vistas) = archivos_falsos(900, 100, 100, vec![(1, json!({ "address": "0x00", "topics": ["0x00"], "logIndex": 0 }))], |_| true).await;
        let db = RadarDb::en_memoria().unwrap();
        db.guardar_hueco(100, 800).unwrap();
        let p = ProviderBuilder::new().connect_mocked_client(Asserter::new());
        let mut fuentes = vec![Fuente::nueva(&format!("{url}/datasets/x"), None), Fuente::nueva("http://127.0.0.1:1", None)];
        fuentes[1].anotar(Fin::No("Unauthorized".into()));
        let t = Instant::now();
        leer_historia(&p, &Dir::default(), &db, &mut fuentes, t + Duration::from_secs(5)).await.unwrap();
        assert!(t.elapsed() < Duration::from_secs(8));
        assert_eq!(db.huecos().unwrap(), vec![(100, 800)]);
        assert!(vistas.lock().unwrap().is_empty());
        assert!(fuentes[0].errores >= 1 && fuentes[1].fuera && fuentes[1].peticiones == 0);
        // with none left, it does not wait
        let t = Instant::now();
        leer_historia(&p, &Dir::default(), &db, &mut fuentes[1..], t + Duration::from_secs(60)).await.unwrap();
        assert!(t.elapsed() < Duration::from_secs(1));
    }

    /// The new blocks come from the node; the ones it has already dropped are left for the archives.
    #[tokio::test]
    async fn blocks_the_node_dropped_are_left_to_be_read() {
        use alloy::primitives::U64;
        use alloy::providers::ProviderBuilder;
        use alloy::transports::mock::Asserter;
        let a = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(a.clone());
        let db = RadarDb::en_memoria().unwrap();
        let d = Dir::default();
        db.poner("ultimo", "1000").unwrap();
        // 1001-1300 in chunks of 100: the oldest is gone
        a.push_success(&U64::from(1_300));
        a.push_success(&Vec::<Log>::new());
        a.push_success(&Vec::<Log>::new());
        a.push_failure_msg("Archive, Debug and Trace requests are not available on your current plan");
        nuevos(&p, &p, &d, &db, 100, 1).await.unwrap();
        assert_eq!((db.numero("ultimo").unwrap(), db.huecos().unwrap()), (Some(1_300), vec![(1_001, 1_100)]));
        // nothing new
        a.push_success(&U64::from(1_300));
        nuevos(&p, &p, &d, &db, 100, 1).await.unwrap();
        assert_eq!(db.pendientes().unwrap(), 100);
    }

    #[test]
    fn coverage_says_how_much_is_left() {
        let c = cobertura(100, 500, 100, 0, Some(1_781_740_800), Some(1_781_800_000));
        assert_eq!((c["complete"].as_bool(), c["pct"].as_f64(), c["fromBlock"].as_u64(), c["from_ms"].as_i64()), (Some(true), Some(100.0), Some(100), Some(1_781_740_800_000)));
        let c = cobertura(400, 500, 101, 300, None, None);
        assert_eq!((c["complete"].as_bool(), c["pct"].as_f64(), c["pendingBlocks"].as_u64()), (Some(false), Some(25.0), Some(300)));
        // one block left of 36 million is not 100 %
        assert_eq!(porcentaje(1, 104_829_246, 140_716_000), 99.99);
        assert_eq!((miles(35_875_225), miles(7), miles(1_000)), ("35,875,225".to_string(), "7".to_string(), "1,000".to_string()));
    }
}
