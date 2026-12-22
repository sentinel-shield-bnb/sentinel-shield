//! `shield` commands: Lista Lending (Moolah) on BNB Smart Chain, read-only.
//!
//! - `status`: checks the contracts on-chain and shows the market switch and prices.
//! - `switch`: walks the switch's events backwards and reports its real schedule.
//! - `watch`: stores a snapshot of the switch and prices every minute in SQLite.
//! - `report`: summarizes what was stored: switch changes, off-hours moves and reopening gaps.
//! - `position`: a loan's health and the repayment that brings it back to the target LTV.
//!
//! The Spanish names of earlier versions (`estado`, `interruptor`, `vigilar`, `informe`, `posicion`,
//! `mercados`) and options (`--mercado`, `--prestatario`, `--caida`...) still work as aliases.
//!
//! Reads `BSC_RPC_URL` (and, if present, `BSC_LOGS_RPC_URL` for event scans) from the environment
//! or from the `--env` file. It never signs or sends anything.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use alloy::primitives::{Address, B256};
use alloy::providers::Provider;
use anyhow::{bail, Context, Result};
use crate::config::load_dotenv;
use crate::rpc::{http_provider, CUPS};
use crate::plan;
use crate::secretos;
use shield_lista::cadena::{primeras_acciones, Dir};
use shield_lista::defensa::{self, a_f64};
use shield_lista::horario::{
    bolsa_abierta, cierres, efectivo, es_fin_de_semana, estado_inicial, hora_mas_repetida, hora_ny, hora_utc, mediana, siguiente_cambio_bolsa,
    ventanas_fuera_de_horario, Cambio, Cierre,
};
use shield_lista::lectura::{self, EventoInt, Foto};
use shield_lista::registro::{huecos, movimientos_fuera, MovimientoFuera, Registro};
use shield_lista::vigia;
use clap::Subcommand;

#[derive(Subcommand)]
pub enum Cmd {
    /// Checks Lista's contracts on-chain and shows the market switch and prices
    #[command(name = "status", alias = "estado")]
    Estado {
        /// More stocks to read besides the first six (comma-separated addresses)
        #[arg(long, value_delimiter = ',', value_name = "ADDRESSES")]
        tokens: Vec<Address>,
    },
    /// The market switch's real schedule: walks its events backwards
    #[command(name = "switch", alias = "interruptor")]
    Interruptor {
        /// Days back
        #[arg(long = "days", alias = "dias", value_name = "DAYS", default_value_t = 7.0)]
        dias: f64,
        /// Blocks per eth_getLogs request (100 on Chainstack's free plan, 10 on Alchemy's)
        #[arg(long = "chunk", alias = "tramo", value_name = "BLOCKS", default_value_t = 100)]
        tramo: u64,
        /// Requests in parallel
        #[arg(long = "parallel", alias = "paralelo", value_name = "N", default_value_t = 3)]
        paralelo: usize,
        /// Save the events to a CSV file
        #[arg(long, value_name = "FILE")]
        csv: Option<PathBuf>,
    },
    /// Watches the switch and prices and stores them in SQLite (Ctrl+C to stop)
    #[command(name = "watch", alias = "vigilar")]
    Vigilar {
        /// The watcher's database
        #[arg(long, value_name = "FILE", default_value = "/srv/shield/data/vigia.db")]
        db: PathBuf,
        /// Seconds between snapshots
        #[arg(long = "every", alias = "cada", value_name = "SECONDS", default_value_t = 60)]
        cada: u64,
        /// More stocks to watch besides the first six and the ones the radar finds (comma-separated addresses)
        #[arg(long, value_delimiter = ',', value_name = "ADDRESSES")]
        tokens: Vec<Address>,
        /// Also record each stock's 24/7 price on this Hyperliquid perp dex (`off` to skip)
        #[arg(long = "signals", alias = "senales", value_name = "DEX", default_value = "xyz")]
        senales: String,
        /// The radar's list of every bStock on Lista: the ones not watched yet are added as they appear
        #[arg(long = "listed", alias = "acciones", value_name = "FILE", default_value = "/srv/shield/data/compartido/acciones.json")]
        listadas: PathBuf,
    },
    /// Summary of what `watch` stored: switch changes, off-hours moves and reopening gaps
    #[command(name = "report", alias = "informe")]
    Informe {
        #[arg(long, value_name = "FILE", default_value = "/srv/shield/data/vigia.db")]
        db: PathBuf,
        /// Last hours to summarize (0 = everything)
        #[arg(long = "hours", alias = "horas", value_name = "HOURS", default_value_t = 0.0)]
        horas: f64,
        /// The measured moves and gaps, as JSON (the copilot reads it)
        #[arg(long)]
        json: bool,
    },
    /// Writes the website's public JSON from what `watch` recorded (no network)
    Web {
        #[arg(long, value_name = "FILE", default_value = "/srv/shield/data/vigia.db")]
        db: PathBuf,
        /// Output JSON file (written atomically)
        #[arg(long = "out", alias = "salida", value_name = "FILE", default_value = "/srv/shield-web/datos/shield.json")]
        salida: PathBuf,
        /// Days of history in the price series
        #[arg(long = "days", alias = "dias", value_name = "DAYS", default_value_t = 7.0)]
        dias: f64,
    },
    /// A loan's health and the repayment that brings it back to the target LTV
    #[command(name = "position", alias = "posicion")]
    Posicion {
        /// The market's id on Moolah
        #[arg(long = "market", alias = "mercado", value_name = "ID")]
        mercado: B256,
        /// The borrower's address
        #[arg(long = "borrower", alias = "prestatario", value_name = "ADDRESS")]
        prestatario: Address,
        /// The trigger sits this many points below the LLTV
        #[arg(long = "trigger-points", alias = "disparo-puntos", value_name = "POINTS", default_value_t = 5.0)]
        disparo_puntos: f64,
        /// The target sits this many points below the LLTV
        #[arg(long = "target-points", alias = "objetivo-puntos", value_name = "POINTS", default_value_t = 10.0)]
        objetivo_puntos: f64,
        /// Forecast price drop at the reopening, in %: LTV and repayment are computed at that price
        #[arg(long = "drop", alias = "caida", value_name = "PERCENT", default_value_t = 0.0)]
        caida: f64,
        /// Apply the drop only off-hours: New York market closed, or the stock switched off
        #[arg(long = "off-hours-only", aliases = ["closed-only", "solo-cerrada"])]
        solo_cerrada: bool,
        /// A 24/7 market for the stock: a Hyperliquid perp dex (`xyz`), or `off`. Off-hours, if it
        /// trades lower than Lista, the forecast starts from its price
        #[arg(long = "signal", alias = "senal", value_name = "DEX", default_value = "off")]
        senal: String,
        /// JSON output, for the agent
        #[arg(long)]
        json: bool,
        /// The radar's list of every bStock market and borrower (`shield radar` writes it): the loan
        /// is read together with all of them, so the RPC cannot tell which loan is being watched
        #[arg(long = "cover", alias = "cubierta", value_name = "FILE")]
        cubierta: Option<PathBuf>,
    },
    /// Lista radar: every bStock loan on Lista, and how many a weekend gap would liquidate
    Radar {
        /// The radar's database (what was scanned, markets and accounts)
        #[arg(long, value_name = "FILE", default_value = "/srv/shield/data/radar.db")]
        db: PathBuf,
        /// Output JSON file for the website (written atomically)
        #[arg(long = "out", value_name = "FILE", default_value = "/srv/shield-web/datos/radar.json")]
        salida: PathBuf,
        /// Minutes to spend walking back through old blocks in this run
        #[arg(long, value_name = "MINUTES", default_value_t = 6.0)]
        minutes: f64,
        /// Blocks per eth_getLogs request (it goes down by itself if the node refuses)
        #[arg(long = "chunk", value_name = "BLOCKS", default_value_t = 5000)]
        tramo: u64,
        /// Requests in parallel
        #[arg(long = "parallel", value_name = "N", default_value_t = 4)]
        paralelo: usize,
        /// The cover list for `position --cover`: every bStock market and borrower the radar knows
        #[arg(long = "cover", alias = "cubierta", value_name = "FILE", default_value = "/srv/shield/data/compartido/cubierta.json")]
        cubierta: PathBuf,
    },
    /// Finds Moolah's markets with bStocks as collateral (no third-party API)
    #[command(name = "markets", alias = "mercados")]
    Mercados {
        #[arg(long)]
        json: bool,
    },
}

/// BSC RPC URLs: the one for reads and the one for event scans (the same if there is no other).
pub(crate) fn rpc_bsc(env: &Path) -> Result<(String, String)> {
    let fichero = load_dotenv(env);
    let leer = |k: &str| std::env::var(k).ok().or_else(|| fichero.get(k).cloned()).filter(|v| !v.is_empty());
    let rpc = leer("BSC_RPC_URL")
        .with_context(|| format!("BSC_RPC_URL is missing: add it to {} (BSC_RPC_URL=https://...) or to the environment", env.display()))?;
    let logs = leer("BSC_LOGS_RPC_URL").unwrap_or_else(|| rpc.clone());
    secretos::registrar([rpc.as_str(), logs.as_str()]);
    Ok((rpc, logs))
}

/// Where the radar reads old logs: BSC_ARCHIVE_URL in shield.env (one address or several, with commas;
/// an SQD Portal's dataset or a node that keeps old logs), or SQD's public Portal if it is not there.
/// `off` leaves the history unread.
pub(crate) fn archivos(env: &Path) -> Vec<String> {
    let v = std::env::var("BSC_ARCHIVE_URL").ok().or_else(|| load_dotenv(env).get("BSC_ARCHIVE_URL").cloned()).filter(|v| !v.trim().is_empty());
    leer_archivos(v.as_deref())
}

fn leer_archivos(v: Option<&str>) -> Vec<String> {
    use shield_lista::historial::PORTAL;
    match v.map(str::trim) {
        None => vec![PORTAL.to_string()],
        Some(v) if ["off", "none", "no"].contains(&v.to_ascii_lowercase().as_str()) => Vec::new(),
        Some(v) => {
            let lista: Vec<String> = v.split(',').map(|x| x.trim().trim_end_matches('/').to_string()).filter(|x| x.starts_with("http")).collect();
            secretos::registrar(lista.iter().map(String::as_str).filter(|x| *x != PORTAL));
            lista
        }
    }
}

pub(crate) fn host(url: &str) -> &str {
    url.split('/').nth(2).unwrap_or("?")
}

async fn mercados<P: Provider>(p: &P, d: &Dir, json: bool) -> Result<()> {
    let b = shield_lista::mercados::buscar(p, d, &primeras_acciones()).await?;
    let usd = |x: alloy::primitives::U256| a_f64(x, 18);
    if json {
        let v: Vec<serde_json::Value> = b
            .mercados
            .iter()
            .map(|m| {
                serde_json::json!({
                    "id": m.id.to_string(), "colateral": m.colateral.0, "colateral_token": m.colateral.1.to_checksum(None),
                    "prestado": m.prestado.0, "prestado_token": m.prestado.1.to_checksum(None),
                    "oraculo": m.oraculo.to_checksum(None), "irm": m.irm.to_checksum(None), "lltv_pct": a_f64(m.lltv, 16),
                    "suministrado": usd(m.suministrado), "prestado_total": usd(m.prestado_total),
                    "broker": m.broker.map(|x| x.to_checksum(None)), "liquidadores_en_lista_blanca": m.liquidadores,
                })
            })
            .collect();
        println!("{}", serde_json::json!({ "candidatos": b.candidatos, "mercados": v }));
        return Ok(());
    }
    println!(
        "Moolah markets with bStocks as collateral: {} of {} combinations ({} IRMs, {} enabled LLTVs)",
        b.mercados.len(),
        b.candidatos,
        b.irms.len(),
        b.lltvs.len()
    );
    println!("{:<14} {:>6} {:>12} {:>12} {:<10} {:<14} id", "market", "LLTV", "borrowed", "supplied", "oracle", "defense");
    for m in &b.mercados {
        let oraculo = if m.oraculo == d.oraculo { "stocks" } else if m.oraculo == d.precios { "prices" } else { "other" };
        let defensa = match (m.broker, m.liquidadores) {
            (Some(_), _) => "NO: broker",
            (None, Some(0)) => "yes (open liq.)",
            (None, Some(_)) => "yes (liq. list)",
            (None, None) => "yes",
        };
        println!(
            "{:<14} {:>5.1}% {:>12.2} {:>12.2} {:<10} {:<14} {}",
            format!("{}/{}", m.colateral.0, m.prestado.0),
            a_f64(m.lltv, 16),
            usd(m.prestado_total),
            usd(m.suministrado),
            oraculo,
            defensa,
            m.id
        );
    }
    if b.mercados.is_empty() {
        println!("None with these parameters: they may use another IRM or oracle.");
    }
    Ok(())
}

fn palabra(abierta: Option<bool>) -> &'static str {
    match abierta {
        Some(true) => "OPEN",
        Some(false) => "CLOSED",
        None => "not read",
    }
}

fn si_no(x: Option<bool>) -> &'static str {
    match x {
        Some(true) => "yes",
        Some(false) => "no",
        None => "?",
    }
}

/// The first six stocks plus any requested or found, with their symbols.
async fn acciones<P: Provider>(p: &P, d: &Dir, extra: &[Address]) -> Result<Vec<(String, Address)>> {
    let mut out = primeras_acciones();
    let nuevas: Vec<Address> = extra.iter().copied().filter(|a| !out.iter().any(|(_, b)| b == a)).fold(Vec::new(), |mut v, a| {
        if !v.contains(&a) {
            v.push(a);
        }
        v
    });
    if !nuevas.is_empty() {
        let simbolos = lectura::simbolos(p, d, &nuevas).await?;
        out.extend(simbolos.into_iter().zip(nuevas));
    }
    Ok(out)
}

fn pintar_foto(f: &Foto) {
    println!("Market switch at block {} ({} UTC, {} NY):", f.bloque, hora_utc(f.t_s), hora_ny(f.t_s));
    println!("  global: {}", match f.global {
        Some(true) => "OPEN",
        Some(false) => "CLOSED",
        None => "not read",
    });
    println!("  {:<8} {:>5} {:>7} {:>9} {:>14}", "stock", "listed", "own", "state", "price (USD)");
    for t in &f.tokens {
        println!(
            "  {:<8} {:>5} {:>7} {:>9} {:>14}",
            t.simbolo,
            si_no(t.registrada),
            si_no(t.habilitada),
            palabra(t.abierta(f.global)),
            t.precio_usd().map(|p| format!("{p:.4}")).unwrap_or_else(|| "no price".into())
        );
    }
}

pub async fn ejecutar(env: &Path, cmd: Cmd) -> Result<()> {
    let d = Dir::default();
    match cmd {
        Cmd::Estado { tokens } => {
            let (rpc, _) = rpc_bsc(env)?;
            let p = http_provider(&rpc, CUPS)?;
            println!("Lista Lending on BNB Smart Chain · RPC {}", host(&rpc));
            println!("Contract checks:");
            let lineas = lectura::comprobar(&p, &d).await?;
            for l in &lineas {
                println!("  [{}] {}: {}", if l.bien { "ok" } else { "FAIL" }, l.que, l.detalle);
            }
            if lineas.iter().any(|l| !l.bien) {
                bail!("the check failed: do not trust these addresses or anything read from them");
            }
            let lista = acciones(&p, &d, &tokens).await?;
            let f = lectura::foto(&p, &d, &lista).await?;
            println!();
            pintar_foto(&f);
            println!();
            println!("{}", linea_bolsa(ahora_s()));
            println!();
            match lectura::ritmo(&p, 2000).await {
                Ok((_, _, por_bloque)) => {
                    println!("Chain pace: {por_bloque:.2} s per block ({:.0} blocks a day).", 86_400.0 / por_bloque)
                }
                Err(e) => println!("Chain pace: not available ({})", secretos::limpiar(&e.to_string())),
            }
            Ok(())
        }
        Cmd::Interruptor { dias, tramo, paralelo, csv } => interruptor(env, &d, dias, tramo, paralelo, csv).await,
        Cmd::Vigilar { db, cada, tokens, senales, listadas } => {
            let (rpc, _) = rpc_bsc(env)?;
            let p = http_provider(&rpc, CUPS)?;
            let lineas = lectura::comprobar(&p, &d).await?;
            if let Some(l) = lineas.iter().find(|l| !l.bien) {
                bail!("the contract check failed ({}: {}); see `shield status`", l.que, l.detalle);
            }
            let lista = acciones(&p, &d, &tokens).await?;
            let reg = Registro::abrir(&db)?;
            let dex = (senales != "off").then_some(senales.as_str());
            vigia::vigilar(&p, &d, lista, &reg, Duration::from_secs(cada.max(10)), dex, Some(&listadas)).await
        }
        Cmd::Informe { db, horas, json } => if json { informe_json(&db, horas) } else { informe(&db, horas) },
        Cmd::Web { db, salida, dias } => {
            let reg = Registro::abrir_lectura(&db)?;
            let ahora_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64;
            let v = crate::web::generar(&reg, ahora_ms, dias, env!("CARGO_PKG_VERSION"))?;
            crate::web::escribir(&salida, &v)?;
            tracing::info!("web: {} ({} stocks, {} samples)", salida.display(), v["stocks"].as_array().map_or(0, Vec::len), v["watcher"]["samples"]);
            Ok(())
        }
        Cmd::Posicion { mercado, prestatario, disparo_puntos, objetivo_puntos, caida, solo_cerrada, senal, json, cubierta } => {
            let (rpc, _) = rpc_bsc(env)?;
            let p = http_provider(&rpc, CUPS)?;
            let mut k = plan::Parametros {
                disparo_puntos,
                objetivo_puntos,
                caida_pct: caida,
                solo_cerrada,
                fuera_de_horario: !bolsa_abierta(ahora_s()),
                senal_usd: None,
            };
            // a cover list that cannot be read leaves the loan alone in its read: the JSON says so
            let cover = cubierta.as_deref().map(|r| lectura::leer_cubierta(r).unwrap_or_default()).unwrap_or_default();
            let (x, leida) = lectura::posicion_cubierta(&p, &d, mercado, prestatario, &cover).await?;
            // the 24/7 market: if it does not answer, the plan goes on without it
            let precio24 = if senal == "off" {
                None
            } else {
                match shield_lista::senales::pedir(&senal).await {
                    Ok(v) => shield_lista::senales::buscar(&v, &x.colateral_simbolo, &senal).cloned(),
                    Err(e) => {
                        tracing::warn!("24/7 signal not read ({e:#}); the plan goes on without it");
                        None
                    }
                }
            };
            k.senal_usd = precio24.as_ref().map(|s| s.marca);
            if json {
                let bloque = p.get_block_number().await?;
                let pl = plan::calcular(&x, k);
                let mut v = plan::json(&x, mercado, prestatario, k, &pl, bloque, precio24.as_ref());
                v["cubierta"] = serde_json::json!({
                    "cuentas": leida.cuentas,
                    "mercados": leida.mercados,
                    "incluido": leida.en_cubierta,
                    "fichero": cubierta.is_some(),
                });
                println!("{v}");
                return Ok(());
            }
            posicion(&x, mercado, k, precio24.as_ref())
        }
        Cmd::Radar { db, salida, minutes, tramo, paralelo, cubierta } => crate::radar::ejecutar(env, &d, &db, &salida, &cubierta, minutes, tramo, paralelo).await,
        Cmd::Mercados { json } => {
            let (rpc, _) = rpc_bsc(env)?;
            let p = http_provider(&rpc, CUPS)?;
            mercados(&p, &d, json).await
        }
    }
}

fn resumen_cierres(etiqueta: &str, cs: &[Cierre], ahora: i64) -> String {
    let completos: Vec<&Cierre> = cs.iter().filter(|c| !c.desde_antes && c.hasta_s.is_some()).collect();
    let mut finde: Vec<f64> = completos.iter().filter(|c| es_fin_de_semana(c, ahora)).map(|c| c.horas(ahora)).collect();
    let mut semana: Vec<f64> = completos.iter().filter(|c| !es_fin_de_semana(c, ahora)).map(|c| c.horas(ahora)).collect();
    let (nf, ns) = (finde.len(), semana.len());
    let fmt = |m: Option<f64>| m.map(|h| format!("{h:.1} h")).unwrap_or_else(|| "-".into());
    format!(
        "{etiqueta}: closures {} (complete {}: weekend {nf}, median {}; weekday {ns}, median {})",
        cs.len(),
        completos.len(),
        fmt(mediana(&mut finde)),
        fmt(mediana(&mut semana))
    )
}

async fn interruptor(env: &Path, d: &Dir, dias: f64, tramo: u64, paralelo: usize, csv: Option<PathBuf>) -> Result<()> {
    let (rpc, rpc_logs) = rpc_bsc(env)?;
    let p = http_provider(&rpc, CUPS)?;
    let pl = http_provider(&rpc_logs, CUPS)?;
    interruptor_en(&p, &pl, host(&rpc_logs), d, dias, tramo, paralelo, csv).await
}

/// The switch scan with its providers already built: `p` for reads and `pl` for events.
#[allow(clippy::too_many_arguments)]
async fn interruptor_en<P: Provider, PL: Provider>(
    p: &P,
    pl: &PL,
    host_logs: &str,
    d: &Dir,
    dias: f64,
    tramo: u64,
    paralelo: usize,
    csv: Option<PathBuf>,
) -> Result<()> {
    let lineas = lectura::comprobar(p, d).await?;
    if let Some(l) = lineas.iter().find(|l| !l.bien) {
        bail!("the contract check failed ({}: {}); see `shield status`", l.que, l.detalle);
    }
    let (cabeza, ahora, por_bloque) = lectura::ritmo(p, 20_000).await?;
    let desde = lectura::bloque_en(p, ahora - (dias.max(0.01) * 86_400.0) as i64).await?;
    let bloques = cabeza.saturating_sub(desde) + 1;
    println!(
        "Switch events in the last {dias} days: blocks {desde} to {cabeza} ({bloques} blocks, {por_bloque:.2} s per block).",
    );
    println!(
        "About {} eth_getLogs requests in chunks of {tramo} blocks, {paralelo} at a time, through {}.",
        bloques.div_ceil(tramo.max(1)),
        host_logs
    );
    let rec = lectura::eventos(pl, d.interruptor, desde, cabeza, tramo, paralelo).await?;
    let inicio = ahora - ((cabeza.saturating_sub(rec.desde)) as f64 * por_bloque) as i64;
    if let Some(motivo) = &rec.cortado {
        println!();
        println!(
            "WARNING: the node did not return blocks before {} ({} UTC): {}",
            rec.desde,
            hora_utc(inicio),
            secretos::limpiar(motivo)
        );
        if lectura::es_error_de_archivo(motivo) || motivo.starts_with(lectura::SIN_ARCHIVO) {
            println!("What follows covers only from there on. This RPC keeps no old blocks: the watcher measures from its start,");
            println!("and the history needs an archive RPC in BSC_LOGS_RPC_URL.");
        } else {
            println!("What follows covers only from there on. Try fewer --days, a smaller --chunk or another BSC_LOGS_RPC_URL.");
        }
    }
    println!();
    println!(
        "{} events in {} requests (chunks of {} blocks), since {} UTC.",
        rec.eventos.len(),
        rec.peticiones,
        rec.tramo,
        hora_utc(inicio)
    );

    // stocks: the first ones and any found in the events
    let vistas: Vec<Address> = rec
        .eventos
        .iter()
        .filter_map(|e| match e.ev {
            EventoInt::Accion { token, .. } | EventoInt::Alta { token, .. } => Some(token),
            EventoInt::Global { .. } => None,
        })
        .collect();
    let lista = acciones(p, d, &vistas).await?;
    let f = lectura::foto(p, d, &lista).await?;
    println!();
    pintar_foto(&f);

    // global switch
    let global: Vec<Cambio> = rec
        .eventos
        .iter()
        .filter_map(|e| match e.ev {
            EventoInt::Global { abierta } => Some(Cambio { t_s: e.t_s, abierta }),
            _ => None,
        })
        .collect();
    let g_ahora = f.global.unwrap_or(true);
    let g0 = estado_inicial(&global, g_ahora);
    let cs = cierres(&global, inicio, g0);
    println!();
    println!("{}", resumen_cierres("Global switch", &cs, ahora));
    if global.is_empty() {
        println!(
            "  No changes in the window: the global switch was {} the whole time.",
            if g_ahora { "OPEN" } else { "CLOSED" }
        );
    } else {
        let cierra: Vec<i64> = global.iter().filter(|c| !c.abierta).map(|c| c.t_s).collect();
        let abre: Vec<i64> = global.iter().filter(|c| c.abierta).map(|c| c.t_s).collect();
        if let Some((h, n)) = hora_mas_repetida(&cierra) {
            println!("  Most common closing time: {h} NY ({n} of {})", cierra.len());
        }
        if let Some((h, n)) = hora_mas_repetida(&abre) {
            println!("  Most common opening time: {h} NY ({n} of {})", abre.len());
        }
        println!("  Latest closures (New York time):");
        for c in cs.iter().rev().take(20).rev() {
            println!(
                "    {}{} -> {}  {:>6.1} h  {}",
                if c.desde_antes { "before " } else { "" },
                hora_ny(c.desde_s),
                c.hasta_s.map(hora_ny).unwrap_or_else(|| "still closed".into()),
                c.horas(ahora),
                if es_fin_de_semana(c, ahora) { "weekend" } else { "weekday" }
            );
        }
    }

    // each stock: effective state = global switch and its own
    println!();
    println!("Per stock (open = global switch and its own):");
    for t in &f.tokens {
        let propios: Vec<Cambio> = rec
            .eventos
            .iter()
            .filter_map(|e| match e.ev {
                EventoInt::Accion { token, habilitada } if token == t.token => Some(Cambio { t_s: e.t_s, abierta: habilitada }),
                // listing turns its own switch on; delisting leaves the stock uncontrolled (open)
                EventoInt::Alta { token, .. } if token == t.token => Some(Cambio { t_s: e.t_s, abierta: true }),
                _ => None,
            })
            .collect();
        let a_ahora = match t.registrada {
            Some(true) => t.habilitada.unwrap_or(true),
            _ => true,
        };
        let a0 = estado_inicial(&propios, a_ahora);
        let (e0, cambios_e) = efectivo(&global, &propios, g0, a0);
        let cs = cierres(&cambios_e, inicio, e0);
        println!("  {} · {} own changes · now {}", resumen_cierres(&t.simbolo, &cs, ahora), propios.len(), palabra(t.abierta(f.global)));
    }

    if let Some(ruta) = csv {
        let mut w = std::fs::File::create(&ruta).with_context(|| format!("cannot create {}", ruta.display()))?;
        writeln!(w, "t_utc,t_ny,block,tx,scope,symbol,event,value")?;
        for e in &rec.eventos {
            let (ambito, evento, valor) = match e.ev {
                EventoInt::Global { abierta } => ("global".to_string(), "global", abierta),
                EventoInt::Accion { token, habilitada } => (token.to_string(), "stock", habilitada),
                EventoInt::Alta { token, registrada } => (token.to_string(), "listing", registrada),
            };
            let simbolo = lista.iter().find(|(_, a)| a.to_string() == ambito).map(|(s, _)| s.as_str()).unwrap_or("global");
            writeln!(
                w,
                "{},{},{},{},{},{},{},{}",
                hora_utc(e.t_s),
                hora_ny(e.t_s),
                e.bloque,
                e.tx.map(|h| h.to_string()).unwrap_or_default(),
                ambito,
                simbolo,
                evento,
                valor as u8
            )?;
        }
        println!();
        println!("Events saved to {}", ruta.display());
    }
    Ok(())
}

fn ahora_s() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// "New York market (NYSE core session): CLOSED · opens Mon 21-Dec 09:30 NY · off-hours rules apply".
fn linea_bolsa(t_s: i64) -> String {
    let (abierta, siguiente) = siguiente_cambio_bolsa(t_s);
    if abierta {
        format!("New York market (NYSE core session): OPEN · closes {} NY", hora_ny(siguiente))
    } else {
        format!("New York market (NYSE core session): CLOSED · opens {} NY · off-hours rules apply", hora_ny(siguiente))
    }
}

/// Each stock's off-hours moves in the record, from `desde_ms`.
fn fuera_de_horario(reg: &Registro, desde_ms: i64, hasta_ms: i64) -> Result<Vec<(String, String, MovimientoFuera)>> {
    let ventanas = ventanas_fuera_de_horario(desde_ms / 1000, hasta_ms / 1000);
    let mut v = Vec::new();
    for (token, simbolo) in reg.tokens()? {
        for x in movimientos_fuera(&reg.muestras(&token, desde_ms)?, &ventanas) {
            v.push((token.to_string(), simbolo.clone(), x));
        }
    }
    Ok(v)
}

/// The recorded reopening gaps, as JSON: what the copilot uses as history (Spanish keys, read by the agent).
fn informe_json(db: &Path, horas: f64) -> Result<()> {
    let reg = Registro::abrir_lectura(db)?;
    let (n, t0, t1) = reg.resumen()?;
    let desde_ms = match (horas > 0.0, t1) {
        (true, Some(t1)) => t1 - (horas * 3_600_000.0) as i64,
        _ => 0,
    };
    let mut v = Vec::new();
    if t1.is_some() {
        for (token, simbolo) in reg.tokens()? {
            for h in huecos(&reg.muestras(&token, desde_ms)?) {
                v.push(serde_json::json!({
                    "simbolo": simbolo,
                    "token": format!("{token}"),
                    "cierre_ms": h.cierre_ms,
                    "apertura_ms": h.apertura_ms,
                    "horas": (h.apertura_ms - h.cierre_ms) as f64 / 3_600_000.0,
                    "precio_cierre": h.precio_cierre,
                    "precio_apertura": h.precio_apertura,
                    "salto_pct": h.salto_pct(),
                }));
            }
        }
    }
    let mut f = Vec::new();
    if let (Some(t0), Some(t1)) = (t0, t1) {
        for (token, simbolo, x) in fuera_de_horario(&reg, desde_ms.max(t0), t1)? {
            f.push(serde_json::json!({
                "simbolo": simbolo,
                "token": token,
                "cierre_ms": x.cierre_ms,
                "apertura_ms": x.apertura_ms,
                "horas": (x.apertura_ms - x.cierre_ms) as f64 / 3_600_000.0,
                "terminado": x.precio_apertura.is_some(),
                "precio_cierre": x.precio_cierre,
                "caida_max_pct": x.caida_max_pct(),
                "subida_max_pct": x.subida_max_pct(),
                "apertura_pct": x.apertura_pct(),
                "salto_apertura_pct": x.salto_apertura_pct(),
            }));
        }
    }
    println!("{}", serde_json::json!({ "muestras": n, "desde_ms": t0, "hasta_ms": t1, "bolsa_abierta": bolsa_abierta(ahora_s()), "huecos": v, "fuera_de_horario": f }));
    Ok(())
}

fn informe(db: &Path, horas: f64) -> Result<()> {
    let reg = Registro::abrir_lectura(db)?;
    let (n, t0, t1) = reg.resumen()?;
    let (Some(t0), Some(t1)) = (t0, t1) else {
        println!("No samples in {} yet.", db.display());
        return Ok(());
    };
    let desde_ms = if horas > 0.0 { t1 - (horas * 3_600_000.0) as i64 } else { 0 };
    println!("Lista watcher: {n} samples, from {} to {} UTC.", hora_utc(t0 / 1000), hora_utc(t1 / 1000));
    let cambios = reg.cambios(desde_ms)?;
    println!();
    println!("Switch changes ({}):", cambios.len());
    for c in cambios.iter().rev().take(60).rev() {
        println!(
            "  {} UTC ({} NY)  {:<8} {}{}",
            hora_utc(c.t_ms / 1000),
            hora_ny(c.t_ms / 1000),
            c.simbolo,
            if c.abierta { "OPEN" } else { "CLOSED" },
            if c.origen == "inicio" { "  (first state seen)" } else { "" }
        );
    }
    println!();
    println!("{}", linea_bolsa(ahora_s()));
    println!();
    println!("Off-hours moves (Lista's price while the New York market is closed, against the price at the close):");
    let movs = fuera_de_horario(&reg, desde_ms.max(t0), t1)?;
    if movs.is_empty() {
        println!("  None yet: a close of the New York market must be recorded first.");
    }
    let mut peores = Vec::new();
    for (_, simbolo, x) in &movs {
        peores.push(x.caida_max_pct());
        println!(
            "  {:<8} {} -> {} NY ({:.1} h)  close {:.4}  low {:+.2} %  high {:+.2} %  {}",
            simbolo,
            hora_ny(x.cierre_ms / 1000),
            hora_ny(x.apertura_ms / 1000),
            (x.apertura_ms - x.cierre_ms) as f64 / 3_600_000.0,
            x.precio_cierre,
            x.caida_max_pct(),
            x.subida_max_pct(),
            match (x.apertura_pct(), x.salto_apertura_pct()) {
                (Some(a), Some(j)) => format!("open {a:+.2} % (jump at the open {j:+.2} %)"),
                _ => format!("still closed: now {:+.2} %", (x.ultimo / x.precio_cierre - 1.0) * 100.0),
            }
        );
    }
    if let Some(peor) = peores.iter().copied().reduce(f64::min) {
        println!("  Deepest off-hours drop recorded: {peor:+.2} %.");
    }
    println!();
    println!("Reopening gaps (price at the close, last price while closed and first price at the reopening):");
    let (mut err_ultimo, mut err_cierre, mut total) = (Vec::new(), Vec::new(), 0usize);
    for (token, simbolo) in reg.tokens()? {
        for h in huecos(&reg.muestras(&token, desde_ms)?) {
            total += 1;
            err_cierre.push(h.error_cierre_pct().abs());
            if let Some(e) = h.error_ultimo_pct() {
                err_ultimo.push(e.abs());
            }
            println!(
                "  {:<8} {} -> {} NY ({:.1} h)  close {:.4}  last while closed {}  open {:.4}  gap {:+.2} %{}",
                simbolo,
                hora_ny(h.cierre_ms / 1000),
                hora_ny(h.apertura_ms / 1000),
                (h.apertura_ms - h.cierre_ms) as f64 / 3_600_000.0,
                h.precio_cierre,
                h.ultimo_cerrada.map(|u| format!("{u:.4}")).unwrap_or_else(|| "no price".into()),
                h.precio_apertura,
                h.salto_pct(),
                h.error_ultimo_pct().map(|e| format!("  error using the last {e:+.2} %")).unwrap_or_default()
            );
        }
    }
    if total == 0 {
        println!("  None yet: Lista has not switched a stock off and back on while the watcher was running.");
    } else {
        let n_ultimo = err_ultimo.len();
        println!();
        println!(
            "Median error forecasting the reopening: {} with the last price while closed (n = {n_ultimo}); {} with the closing price (n = {total}).",
            mediana(&mut err_ultimo).map(|e| format!("{e:.2} %")).unwrap_or_else(|| "no data".into()),
            mediana(&mut err_cierre).map(|e| format!("{e:.2} %")).unwrap_or_else(|| "no data".into()),
        );
    }
    Ok(())
}

fn posicion(x: &lectura::Posicion, mercado: B256, k: plan::Parametros, senal: Option<&shield_lista::senales::Precio24>) -> Result<()> {
    let (disparo_puntos, objetivo_puntos) = (k.disparo_puntos, k.objetivo_puntos);
    let x = x.clone();
    let pl = plan::calcular(&x, k);
    let lltv = a_f64(x.lltv, 18) * 100.0;
    let incentivo = (a_f64(defensa::factor_incentivo(x.lltv), 18) - 1.0) * 100.0;
    println!(
        "Market {mercado} · {} / {} · LLTV {lltv:.1} % · liquidation incentive {incentivo:.2} %",
        x.colateral_simbolo, x.prestado_simbolo
    );
    if x.es_mercado_de_acciones {
        println!(
            "Stock {}: {}",
            palabra(x.abierta),
            match x.abierta {
                Some(false) => "nobody can liquidate, borrow or withdraw collateral now; repaying still works",
                Some(true) => "it can be liquidated if it goes above the LLTV",
                None => "the switch could not be read",
            }
        );
        println!("{}", linea_bolsa(ahora_s()));
    } else {
        println!("This market does not use the stock oracle ({}): it has no market hours.", x.oraculo);
    }
    let colateral = a_f64(x.colateral, x.dec_colateral as u32);
    let deuda = a_f64(x.deuda, x.dec_prestado as u32);
    println!("Collateral: {colateral:.6} {} · debt: {deuda:.4} {} (without interest since the market's last operation)", x.colateral_simbolo, x.prestado_simbolo);
    if x.deuda.is_zero() {
        println!("No debt: nothing to defend.");
        return Ok(());
    }
    let Some(precio) = x.precio else {
        println!("Neither Moolah nor the price oracle gives a price now: the LTV cannot be computed.");
        return Ok(());
    };
    let valor = defensa::valor_colateral(x.colateral, precio);
    let Some(ltv) = defensa::ltv(x.deuda, valor) else {
        println!("The collateral is worth nothing at the current price.");
        return Ok(());
    };
    println!(
        "Collateral value: {:.4} {} (price from {}) · LTV {:.2} %",
        a_f64(valor, x.dec_prestado as u32),
        x.prestado_simbolo,
        x.precio_de,
        a_f64(ltv, 18) * 100.0
    );
    let (disparo, objetivo) = (pl.disparo, pl.objetivo);
    println!(
        "Trigger: {:.1} % (LLTV - {disparo_puntos}) · target: {:.1} % (LLTV - {objetivo_puntos}) · {}",
        a_f64(disparo, 18) * 100.0,
        a_f64(objetivo, 18) * 100.0,
        if ltv >= x.lltv {
            "ABOVE THE LLTV: liquidatable as soon as the stock is open"
        } else if ltv >= disparo {
            "above the trigger: a defense is due"
        } else {
            "below the trigger"
        }
    );
    if let (Some(s), Some(u)) = (senal, x.precio_usd) {
        let lista = a_f64(u, shield_lista::cadena::DECIMALES_PRECIO);
        println!(
            "24/7 market {}: {:.2} USD against Lista's {:.2} ({:+.2} %) · {}",
            s.mercado,
            s.marca,
            lista,
            shield_lista::senales::diferencia_pct(lista, s.marca),
            if pl.factor_senal.is_some() { "lower off-hours: the forecast starts from it" } else { "not used (not lower, or New York is open)" }
        );
    }
    if k.caida_para(&x) > 0.0 || pl.factor_senal.is_some() {
        if let (Some(pp), Some(lp)) = (pl.precio_previsto, pl.ltv_previsto) {
            println!(
                "Forecast{}, minus a {:.2} % off-hours drop: collateral worth {:.4} {} · forecast LTV {:.2} %",
                if pl.factor_senal.is_some() { " from the 24/7 price" } else { "" },
                k.caida_para(&x),
                a_f64(defensa::valor_colateral(x.colateral, pp), x.dec_prestado as u32),
                x.prestado_simbolo,
                a_f64(lp, 18) * 100.0
            );
        }
    }
    let Some(def) = pl.defensa else { return Ok(()) };
    println!("Decision: {}", pl.decision.en());
    if def.repago.is_zero() {
        println!("Repayment to get back to the target: none, it is already below.");
    } else {
        println!(
            "Repayment to get back to the target: {:.4} {}{}",
            a_f64(def.repago, x.dec_prestado as u32),
            x.prestado_simbolo,
            if def.total {
                " (the whole debt: the rest would be below the minimum loan)".to_string()
            } else {
                format!(" (a debt of {:.4} remains)", a_f64(def.resto, x.dec_prestado as u32))
            }
        );
        println!(
            "A liquidation of that same amount would cost the borrower {:.4} {} in incentive.",
            a_f64(def.repago, x.dec_prestado as u32) * incentivo / 100.0,
            x.prestado_simbolo
        );
    }
    println!(
        "Minimum loan: {}",
        x.prestamo_minimo.map(|m| format!("{:.4} {}", a_f64(m, x.dec_prestado as u32), x.prestado_simbolo)).unwrap_or_else(|| "not read".into())
    );
    if let Some(b) = x.broker {
        println!("WARNING: market with a broker ({b}): only the broker can call repay, so a direct defense does not work.");
    }
    match x.liquidadores {
        Some(0) => println!("Liquidation open to anyone (empty whitelist)."),
        Some(n) => println!("Liquidation restricted to {n} whitelisted addresses."),
        None => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloy::primitives::U256;
    use alloy::primitives::{Bytes, Log as LogPrim};
    use alloy::providers::ProviderBuilder;
    use alloy::rpc::types::{Block, Log, Transaction};
    use alloy::sol_types::{SolCall, SolEvent};
    use alloy::transports::mock::Asserter;
    use shield_lista::bindings::{IMoolah, IMulticall3, IStockOracle, IStockSwitch};

    const CABEZA: u64 = 71_000_000;
    const AHORA: u64 = 1_797_000_000;

    fn res(datos: Vec<u8>) -> IMulticall3::Result {
        IMulticall3::Result { success: true, returnData: datos.into() }
    }

    fn agregado(r: Vec<IMulticall3::Result>) -> Bytes {
        IMulticall3::aggregate3Call::abi_encode_returns(&r).into()
    }

    // a chain at 0.75 s per block
    fn bloque(n: u64) -> Block<Transaction> {
        let mut b = Block::<Transaction>::default();
        b.header.inner.number = n;
        b.header.inner.timestamp = AHORA - (CABEZA - n) * 3 / 4;
        b
    }

    fn log_de<E: SolEvent>(e: &E, n: u64, indice: u64) -> Log {
        Log {
            inner: LogPrim { address: shield_lista::cadena::STOCK_SWITCH, data: e.encode_log_data() },
            block_number: Some(n),
            block_timestamp: Some(AHORA - (CABEZA - n) * 3 / 4),
            log_index: Some(indice),
            ..Default::default()
        }
    }

    /// The whole `switch` command against a mocked RPC: check, pace, start block, events in two
    /// chunks, snapshot and CSV.
    #[tokio::test]
    async fn switch_end_to_end() {
        let d = Dir::default();
        let nvdab = primeras_acciones()[0].1;
        let lecturas = Asserter::new();
        // check: chain, code of the five contracts and the four reads
        lecturas.push_success(&U256::from(56u64));
        for _ in 0..5 {
            lecturas.push_success(&Bytes::from(vec![0x60, 0x80]));
        }
        lecturas.push_success(&agregado(vec![
            res(IStockOracle::stockSwitchCall::abi_encode_returns(&d.interruptor)),
            res(IStockOracle::resilientOracleCall::abi_encode_returns(&d.precios)),
            res(IMoolah::minLoanValueCall::abi_encode_returns(&U256::from(15_00000000u64))),
            res(IMoolah::pausedCall::abi_encode_returns(&false)),
        ]));
        // pace, and again inside bloque_en, which finds the block at the first try
        let desde = CABEZA - 1152; // 0.01 days at 0.75 s per block
        for _ in 0..2 {
            lecturas.push_success(&U256::from(CABEZA));
            lecturas.push_success(&bloque(CABEZA));
            lecturas.push_success(&bloque(CABEZA - 20_000));
        }
        lecturas.push_success(&bloque(desde));
        // snapshot: global open; NVDAB with its own switch on
        let mut foto = vec![
            res(IMulticall3::getBlockNumberCall::abi_encode_returns(&U256::from(CABEZA))),
            res(IMulticall3::getCurrentBlockTimestampCall::abi_encode_returns(&U256::from(AHORA))),
            res(IStockSwitch::globalEnabledCall::abi_encode_returns(&true)),
        ];
        for _ in 0..primeras_acciones().len() {
            foto.push(res(IStockSwitch::registeredCall::abi_encode_returns(&true)));
            foto.push(res(IStockSwitch::enabledCall::abi_encode_returns(&true)));
            foto.push(res(IStockOracle::peekCall::abi_encode_returns(&U256::from(131_42000000u64))));
        }
        lecturas.push_success(&agregado(foto));

        // events: the probe and two chunks of 1,000 blocks, newest first
        let eventos = Asserter::new();
        eventos.push_success(&Vec::<Log>::new());
        eventos.push_success(&vec![log_de(&IStockSwitch::GlobalEnabledSet { enabled: true }, CABEZA - 100, 0)]);
        eventos.push_success(&vec![
            log_de(&IStockSwitch::StockEnable { token: nvdab, enabled: false }, CABEZA - 1120, 0),
            log_de(&IStockSwitch::GlobalEnabledSet { enabled: false }, CABEZA - 1100, 0),
            log_de(&IStockSwitch::StockEnable { token: nvdab, enabled: true }, CABEZA - 1050, 0),
        ]);

        let p = ProviderBuilder::new().connect_mocked_client(lecturas);
        let pl = ProviderBuilder::new().connect_mocked_client(eventos);
        let csv = std::env::temp_dir().join(format!("lista_interruptor_{}.csv", std::process::id()));
        interruptor_en(&p, &pl, "simulado", &d, 0.01, 1000, 1, Some(csv.clone())).await.unwrap();
        let texto = std::fs::read_to_string(&csv).unwrap();
        let _ = std::fs::remove_file(&csv);
        let lineas: Vec<&str> = texto.lines().collect();
        assert_eq!(lineas.len(), 5, "{texto}");
        assert_eq!(lineas[0], "t_utc,t_ny,block,tx,scope,symbol,event,value");
        // in block order: NVDAB off, global closed, NVDAB on, global open
        assert!(lineas[1].ends_with(",NVDAB,stock,0"), "{}", lineas[1]);
        assert!(lineas[2].ends_with(",global,global,0"), "{}", lineas[2]);
        assert!(lineas[3].ends_with(",NVDAB,stock,1"), "{}", lineas[3]);
        assert!(lineas[4].ends_with(",global,global,1"), "{}", lineas[4]);
    }

    /// English names, and the Spanish ones the agent and older scripts use.
    #[test]
    fn english_and_spanish_names_parse_the_same() {
        use clap::Parser;
        #[derive(Parser)]
        struct T {
            #[command(subcommand)]
            cmd: Cmd,
        }
        let m = "0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a";
        let b = "0xFcC4343f766Af57a157BCe775631eaC1736a3b38";
        for args in [
            vec!["shield", "position", "--market", m, "--borrower", b, "--drop", "10", "--trigger-points", "6", "--target-points", "12", "--off-hours-only", "--json"],
            vec!["shield", "posicion", "--mercado", m, "--prestatario", b, "--caida", "10", "--disparo-puntos", "6", "--objetivo-puntos", "12", "--solo-cerrada", "--json"],
        ] {
            match T::try_parse_from(&args).unwrap().cmd {
                Cmd::Posicion { caida, disparo_puntos, objetivo_puntos, solo_cerrada, json, .. } => {
                    assert_eq!((caida, disparo_puntos, objetivo_puntos, solo_cerrada, json), (10.0, 6.0, 12.0, true, true))
                }
                _ => panic!("{args:?}"),
            }
        }
        for args in [vec!["shield", "report", "--json", "--hours", "5"], vec!["shield", "informe", "--json", "--horas", "5"]] {
            assert!(matches!(T::try_parse_from(&args).unwrap().cmd, Cmd::Informe { json: true, horas, .. } if horas == 5.0));
        }
        for args in [vec!["shield", "web", "--out", "/tmp/x.json", "--days", "3"], vec!["shield", "web", "--salida", "/tmp/x.json", "--dias", "3"]] {
            assert!(matches!(T::try_parse_from(&args).unwrap().cmd, Cmd::Web { dias, .. } if dias == 3.0));
        }
        for (en, es) in [("status", "estado"), ("watch", "vigilar"), ("markets", "mercados"), ("switch", "interruptor")] {
            assert!(T::try_parse_from(["shield", en]).is_ok() && T::try_parse_from(["shield", es]).is_ok(), "{en}/{es}");
        }
    }

    #[test]
    fn the_archives_come_from_one_setting() {
        use shield_lista::historial::PORTAL;
        assert_eq!(leer_archivos(None), [PORTAL]);
        assert!(leer_archivos(Some("off")).is_empty());
        assert_eq!(leer_archivos(Some(" https://a.example/datasets/bsc/ , https://b.example/v1/k ")), ["https://a.example/datasets/bsc", "https://b.example/v1/k"]);
    }

    #[test]
    fn without_the_bsc_url_the_error_says_it_is_missing() {
        if std::env::var("BSC_RPC_URL").is_ok() {
            return;
        }
        let e = rpc_bsc(Path::new("/no/existe/.env")).unwrap_err().to_string();
        assert!(e.contains("BSC_RPC_URL is missing"), "{e}");
    }
}
