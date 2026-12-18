//! Comandos de `shield`: Lista Lending (Moolah) en BNB Smart Chain, en solo lectura.
//!
//! - `estado`: comprueba los contratos en la cadena y ensena el interruptor de mercado y los precios.
//! - `interruptor`: recorre los eventos del interruptor hacia atras y saca su horario real.
//! - `vigilar`: guarda una foto por minuto del interruptor y de los precios en SQLite.
//! - `informe`: resume lo guardado: cambios del interruptor y huecos de reapertura.
//! - `posicion`: salud de un prestamo y repago que lo devuelve al LTV objetivo.
//!
//! Lee `BSC_RPC_URL` (y, si existe, `BSC_LOGS_RPC_URL` para los recorridos de eventos) del
//! entorno o del fichero `--env`. No firma ni envia nada.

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
use shield_lista::cadena::{Dir, BSTOCKS};
use shield_lista::defensa::{self, a_f64};
use shield_lista::horario::{cierres, efectivo, es_fin_de_semana, estado_inicial, hora_mas_repetida, hora_ny, hora_utc, mediana, Cambio, Cierre};
use shield_lista::lectura::{self, EventoInt, Foto};
use shield_lista::registro::{huecos, Registro};
use shield_lista::vigia;
use clap::Subcommand;

#[derive(Subcommand)]
pub enum Cmd {
    /// Comprueba en la cadena los contratos de Lista y ensena el interruptor de mercado y los precios
    Estado {
        /// Mas acciones que mirar, ademas de las seis iniciales (direcciones separadas por comas)
        #[arg(long, value_delimiter = ',')]
        tokens: Vec<Address>,
    },
    /// Horario real del interruptor de mercado: recorre sus eventos hacia atras
    Interruptor {
        /// Dias hacia atras
        #[arg(long, default_value_t = 7.0)]
        dias: f64,
        /// Bloques por peticion de eth_getLogs (100 en el plan gratuito de Chainstack, 10 en el de Alchemy)
        #[arg(long, default_value_t = 100)]
        tramo: u64,
        /// Peticiones a la vez
        #[arg(long, default_value_t = 3)]
        paralelo: usize,
        /// Guardar los eventos en un CSV
        #[arg(long)]
        csv: Option<PathBuf>,
    },
    /// Vigila el interruptor y los precios y lo guarda en SQLite (Ctrl+C para parar)
    Vigilar {
        /// Base de datos del vigia
        #[arg(long, default_value = "/srv/shield/data/vigia.db")]
        db: PathBuf,
        /// Segundos entre fotos
        #[arg(long, default_value_t = 60)]
        cada: u64,
        /// Mas acciones que vigilar, ademas de las seis iniciales (direcciones separadas por comas)
        #[arg(long, value_delimiter = ',')]
        tokens: Vec<Address>,
    },
    /// Resumen de lo guardado por `vigilar`: cambios del interruptor y huecos de reapertura
    Informe {
        #[arg(long, default_value = "/srv/shield/data/vigia.db")]
        db: PathBuf,
        /// Ultimas horas a resumir (0 = todo)
        #[arg(long, default_value_t = 0.0)]
        horas: f64,
        /// Solo los huecos de reapertura, en JSON (lo lee el copiloto)
        #[arg(long)]
        json: bool,
    },
    /// Escribe el JSON publico de la web con lo grabado por `vigilar` (sin red)
    Web {
        #[arg(long, default_value = "/srv/shield/data/vigia.db")]
        db: PathBuf,
        /// Fichero JSON de salida (se escribe de golpe)
        #[arg(long, default_value = "/srv/shield-web/datos/shield.json")]
        salida: PathBuf,
        /// Dias de historia en las series de precios
        #[arg(long, default_value_t = 7.0)]
        dias: f64,
    },
    /// Salud de un prestamo y repago que lo devuelve al LTV objetivo
    Posicion {
        /// Identificador del mercado en Moolah
        #[arg(long)]
        mercado: B256,
        #[arg(long)]
        prestatario: Address,
        /// El disparo va estos puntos por debajo del LLTV
        #[arg(long, default_value_t = 5.0)]
        disparo_puntos: f64,
        /// El objetivo va estos puntos por debajo del LLTV
        #[arg(long, default_value_t = 10.0)]
        objetivo_puntos: f64,
        /// Caida de precio prevista a la reapertura, en %: el LTV y el repago se calculan a ese precio
        #[arg(long, default_value_t = 0.0)]
        caida: f64,
        /// Aplicar la caida solo si la accion esta cerrada
        #[arg(long)]
        solo_cerrada: bool,
        /// Salida en JSON, para el agente
        #[arg(long)]
        json: bool,
    },
    /// Busca en Moolah los mercados con bStocks como colateral (sin API de terceros)
    Mercados {
        #[arg(long)]
        json: bool,
    },
}

/// URLs del RPC de BSC: la de lecturas y la de recorridos de eventos (la misma si no hay otra).
fn rpc_bsc(env: &Path) -> Result<(String, String)> {
    let fichero = load_dotenv(env);
    let leer = |k: &str| std::env::var(k).ok().or_else(|| fichero.get(k).cloned()).filter(|v| !v.is_empty());
    let rpc = leer("BSC_RPC_URL")
        .with_context(|| format!("falta BSC_RPC_URL: anadela a {} (BSC_RPC_URL=https://...) o al entorno", env.display()))?;
    let logs = leer("BSC_LOGS_RPC_URL").unwrap_or_else(|| rpc.clone());
    secretos::registrar([rpc.as_str(), logs.as_str()]);
    Ok((rpc, logs))
}

fn host(url: &str) -> &str {
    url.split('/').nth(2).unwrap_or("?")
}

async fn mercados<P: Provider>(p: &P, d: &Dir, json: bool) -> Result<()> {
    let b = shield_lista::mercados::buscar(p, d, &BSTOCKS).await?;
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
        "Mercados de Moolah con bStocks como colateral: {} de {} combinaciones ({} IRM, {} LLTV habilitados)",
        b.mercados.len(),
        b.candidatos,
        b.irms.len(),
        b.lltvs.len()
    );
    println!("{:<14} {:>6} {:>12} {:>12} {:<10} {:<14} id", "mercado", "LLTV", "prestado", "suministro", "oraculo", "defensa");
    for m in &b.mercados {
        let oraculo = if m.oraculo == d.oraculo { "acciones" } else if m.oraculo == d.precios { "precios" } else { "otro" };
        let defensa = match (m.broker, m.liquidadores) {
            (Some(_), _) => "NO: broker",
            (None, Some(0)) => "si (liq. libre)",
            (None, Some(_)) => "si (liq. lista)",
            (None, None) => "si",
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
        println!("Ninguno con estos parametros: puede que usen otro IRM u oraculo.");
    }
    Ok(())
}

fn palabra(abierta: Option<bool>) -> &'static str {
    match abierta {
        Some(true) => "ABIERTA",
        Some(false) => "CERRADA",
        None => "sin leer",
    }
}

fn si_no(x: Option<bool>) -> &'static str {
    match x {
        Some(true) => "si",
        Some(false) => "no",
        None => "?",
    }
}

/// Las seis acciones iniciales mas las que se pidan o aparezcan, con su simbolo.
async fn acciones<P: Provider>(p: &P, d: &Dir, extra: &[Address]) -> Result<Vec<(String, Address)>> {
    let mut out: Vec<(String, Address)> = BSTOCKS.iter().map(|(s, a)| (s.to_string(), *a)).collect();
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
    println!("Interruptor de mercado en el bloque {} ({} UTC, {} NY):", f.bloque, hora_utc(f.t_s), hora_ny(f.t_s));
    println!("  global: {}", match f.global {
        Some(true) => "ABIERTO",
        Some(false) => "CERRADO",
        None => "sin leer",
    });
    println!("  {:<8} {:>5} {:>7} {:>9} {:>14}", "accion", "alta", "propio", "estado", "precio (USD)");
    for t in &f.tokens {
        println!(
            "  {:<8} {:>5} {:>7} {:>9} {:>14}",
            t.simbolo,
            si_no(t.registrada),
            si_no(t.habilitada),
            palabra(t.abierta(f.global)),
            t.precio_usd().map(|p| format!("{p:.4}")).unwrap_or_else(|| "sin precio".into())
        );
    }
}

pub async fn ejecutar(env: &Path, cmd: Cmd) -> Result<()> {
    let d = Dir::default();
    match cmd {
        Cmd::Estado { tokens } => {
            let (rpc, _) = rpc_bsc(env)?;
            let p = http_provider(&rpc, CUPS)?;
            println!("Lista Lending en BNB Smart Chain · RPC {}", host(&rpc));
            println!("Comprobacion de los contratos:");
            let lineas = lectura::comprobar(&p, &d).await?;
            for l in &lineas {
                println!("  [{}] {}: {}", if l.bien { "bien" } else { "MAL " }, l.que, l.detalle);
            }
            if lineas.iter().any(|l| !l.bien) {
                bail!("la comprobacion ha fallado: no des por buenas estas direcciones ni lo que salga de ellas");
            }
            let lista = acciones(&p, &d, &tokens).await?;
            let f = lectura::foto(&p, &d, &lista).await?;
            println!();
            pintar_foto(&f);
            println!();
            match lectura::ritmo(&p, 2000).await {
                Ok((_, _, por_bloque)) => {
                    println!("Ritmo de la cadena: {por_bloque:.2} s por bloque ({:.0} bloques al dia).", 86_400.0 / por_bloque)
                }
                Err(e) => println!("Ritmo de la cadena: no disponible ({})", secretos::limpiar(&e.to_string())),
            }
            Ok(())
        }
        Cmd::Interruptor { dias, tramo, paralelo, csv } => interruptor(env, &d, dias, tramo, paralelo, csv).await,
        Cmd::Vigilar { db, cada, tokens } => {
            let (rpc, _) = rpc_bsc(env)?;
            let p = http_provider(&rpc, CUPS)?;
            let lineas = lectura::comprobar(&p, &d).await?;
            if let Some(l) = lineas.iter().find(|l| !l.bien) {
                bail!("la comprobacion de los contratos ha fallado ({}: {}); mira `shield estado`", l.que, l.detalle);
            }
            let lista = acciones(&p, &d, &tokens).await?;
            let reg = Registro::abrir(&db)?;
            vigia::vigilar(&p, &d, &lista, &reg, Duration::from_secs(cada.max(10))).await
        }
        Cmd::Informe { db, horas, json } => if json { informe_json(&db, horas) } else { informe(&db, horas) },
        Cmd::Web { db, salida, dias } => {
            let reg = Registro::abrir_lectura(&db)?;
            let ahora_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64;
            let v = crate::web::generar(&reg, ahora_ms, dias, env!("CARGO_PKG_VERSION"))?;
            crate::web::escribir(&salida, &v)?;
            tracing::info!("web: {} ({} acciones, {} muestras)", salida.display(), v["stocks"].as_array().map_or(0, Vec::len), v["watcher"]["samples"]);
            Ok(())
        }
        Cmd::Posicion { mercado, prestatario, disparo_puntos, objetivo_puntos, caida, solo_cerrada, json } => {
            let (rpc, _) = rpc_bsc(env)?;
            let p = http_provider(&rpc, CUPS)?;
            let k = plan::Parametros { disparo_puntos, objetivo_puntos, caida_pct: caida, solo_cerrada };
            if json {
                let bloque = p.get_block_number().await?;
                let x = lectura::posicion(&p, &d, mercado, prestatario).await?;
                let pl = plan::calcular(&x, k);
                println!("{}", plan::json(&x, mercado, prestatario, k, &pl, bloque));
                return Ok(());
            }
            posicion(&p, &d, mercado, prestatario, k).await
        }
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
        "{etiqueta}: cierres {} (completos {}: fin de semana {nf}, mediana {}; entre semana {ns}, mediana {})",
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

/// El recorrido del interruptor con los proveedores ya construidos: `p` para las lecturas y
/// `pl` para los eventos.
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
        bail!("la comprobacion de los contratos ha fallado ({}: {}); mira `shield estado`", l.que, l.detalle);
    }
    let (cabeza, ahora, por_bloque) = lectura::ritmo(p, 20_000).await?;
    let desde = lectura::bloque_en(p, ahora - (dias.max(0.01) * 86_400.0) as i64).await?;
    let bloques = cabeza.saturating_sub(desde) + 1;
    println!(
        "Eventos del interruptor en los ultimos {dias} dias: bloques {desde} a {cabeza} ({bloques} bloques, {por_bloque:.2} s por bloque).",
    );
    println!(
        "Unas {} peticiones de eth_getLogs en tramos de {tramo} bloques, {paralelo} a la vez, por {}.",
        bloques.div_ceil(tramo.max(1)),
        host_logs
    );
    let rec = lectura::eventos(pl, d.interruptor, desde, cabeza, tramo, paralelo).await?;
    let inicio = ahora - ((cabeza.saturating_sub(rec.desde)) as f64 * por_bloque) as i64;
    if let Some(motivo) = &rec.cortado {
        println!();
        println!(
            "AVISO: el nodo no dio los bloques anteriores al {} ({} UTC): {}",
            rec.desde,
            hora_utc(inicio),
            secretos::limpiar(motivo)
        );
        if lectura::es_error_de_archivo(motivo) || motivo.starts_with(lectura::SIN_ARCHIVO) {
            println!("Lo que sigue cubre solo desde ahi. Este RPC no guarda bloques antiguos: el vigia mide desde que arranca,");
            println!("y para el historico hace falta un RPC con archivo en BSC_LOGS_RPC_URL.");
        } else {
            println!("Lo que sigue cubre solo desde ahi. Prueba con menos --dias, con --tramo mas pequeno o con otro BSC_LOGS_RPC_URL.");
        }
    }
    println!();
    println!(
        "{} eventos en {} peticiones (tramos de {} bloques), desde el {} UTC.",
        rec.eventos.len(),
        rec.peticiones,
        rec.tramo,
        hora_utc(inicio)
    );

    // acciones: las iniciales y las que salgan en los eventos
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

    // interruptor global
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
    println!("{}", resumen_cierres("Interruptor global", &cs, ahora));
    if global.is_empty() {
        println!(
            "  Sin cambios en la ventana: el interruptor global ha estado {} todo el tiempo.",
            if g_ahora { "ABIERTO" } else { "CERRADO" }
        );
    } else {
        let cierra: Vec<i64> = global.iter().filter(|c| !c.abierta).map(|c| c.t_s).collect();
        let abre: Vec<i64> = global.iter().filter(|c| c.abierta).map(|c| c.t_s).collect();
        if let Some((h, n)) = hora_mas_repetida(&cierra) {
            println!("  Cierre mas repetido: {h} NY ({n} de {})", cierra.len());
        }
        if let Some((h, n)) = hora_mas_repetida(&abre) {
            println!("  Apertura mas repetida: {h} NY ({n} de {})", abre.len());
        }
        println!("  Ultimos cierres (hora de Nueva York):");
        for c in cs.iter().rev().take(20).rev() {
            println!(
                "    {}{} -> {}  {:>6.1} h  {}",
                if c.desde_antes { "antes de " } else { "" },
                hora_ny(c.desde_s),
                c.hasta_s.map(hora_ny).unwrap_or_else(|| "sigue cerrado".into()),
                c.horas(ahora),
                if es_fin_de_semana(c, ahora) { "fin de semana" } else { "entre semana" }
            );
        }
    }

    // cada accion: estado efectivo = global y el suyo
    println!();
    println!("Por accion (abierta = interruptor global y el suyo):");
    for t in &f.tokens {
        let propios: Vec<Cambio> = rec
            .eventos
            .iter()
            .filter_map(|e| match e.ev {
                EventoInt::Accion { token, habilitada } if token == t.token => Some(Cambio { t_s: e.t_s, abierta: habilitada }),
                // el alta enciende el interruptor propio; la baja deja la accion sin control (abierta)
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
        println!("  {} · {} cambios propios · ahora {}", resumen_cierres(&t.simbolo, &cs, ahora), propios.len(), palabra(t.abierta(f.global)));
    }

    if let Some(ruta) = csv {
        let mut w = std::fs::File::create(&ruta).with_context(|| format!("no puedo crear {}", ruta.display()))?;
        writeln!(w, "t_utc,t_ny,bloque,tx,ambito,simbolo,evento,valor")?;
        for e in &rec.eventos {
            let (ambito, evento, valor) = match e.ev {
                EventoInt::Global { abierta } => ("global".to_string(), "global", abierta),
                EventoInt::Accion { token, habilitada } => (token.to_string(), "accion", habilitada),
                EventoInt::Alta { token, registrada } => (token.to_string(), "alta", registrada),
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
        println!("Eventos guardados en {}", ruta.display());
    }
    Ok(())
}

/// Los huecos de reapertura grabados, en JSON: lo que el copiloto usa como historial.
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
    println!("{}", serde_json::json!({ "muestras": n, "desde_ms": t0, "hasta_ms": t1, "huecos": v }));
    Ok(())
}

fn informe(db: &Path, horas: f64) -> Result<()> {
    let reg = Registro::abrir_lectura(db)?;
    let (n, t0, t1) = reg.resumen()?;
    let (Some(t0), Some(t1)) = (t0, t1) else {
        println!("Todavia no hay muestras en {}.", db.display());
        return Ok(());
    };
    let desde_ms = if horas > 0.0 { t1 - (horas * 3_600_000.0) as i64 } else { 0 };
    println!("Vigia de Lista: {n} muestras, del {} al {} UTC.", hora_utc(t0 / 1000), hora_utc(t1 / 1000));
    let cambios = reg.cambios(desde_ms)?;
    println!();
    println!("Cambios del interruptor ({}):", cambios.len());
    for c in cambios.iter().rev().take(60).rev() {
        println!(
            "  {} UTC ({} NY)  {:<8} {}{}",
            hora_utc(c.t_ms / 1000),
            hora_ny(c.t_ms / 1000),
            c.simbolo,
            if c.abierta { "ABIERTA" } else { "CERRADA" },
            if c.origen == "inicio" { "  (primer estado visto)" } else { "" }
        );
    }
    println!();
    println!("Huecos de reapertura (precio al cerrar, ultimo precio con la accion cerrada y primer precio al reabrir):");
    let (mut err_ultimo, mut err_cierre, mut total) = (Vec::new(), Vec::new(), 0usize);
    for (token, simbolo) in reg.tokens()? {
        for h in huecos(&reg.muestras(&token, desde_ms)?) {
            total += 1;
            err_cierre.push(h.error_cierre_pct().abs());
            if let Some(e) = h.error_ultimo_pct() {
                err_ultimo.push(e.abs());
            }
            println!(
                "  {:<8} {} -> {} NY ({:.1} h)  cierre {:.4}  ultimo cerrada {}  apertura {:.4}  salto {:+.2} %{}",
                simbolo,
                hora_ny(h.cierre_ms / 1000),
                hora_ny(h.apertura_ms / 1000),
                (h.apertura_ms - h.cierre_ms) as f64 / 3_600_000.0,
                h.precio_cierre,
                h.ultimo_cerrada.map(|u| format!("{u:.4}")).unwrap_or_else(|| "sin precio".into()),
                h.precio_apertura,
                h.salto_pct(),
                h.error_ultimo_pct().map(|e| format!("  error con el ultimo {e:+.2} %")).unwrap_or_default()
            );
        }
    }
    if total == 0 {
        println!("  Ninguno todavia: hace falta ver un cierre y su reapertura completos.");
    } else {
        let n_ultimo = err_ultimo.len();
        println!();
        println!(
            "Error mediano al prever la reapertura: {} con el ultimo precio con la accion cerrada (n = {n_ultimo}); {} con el precio del cierre (n = {total}).",
            mediana(&mut err_ultimo).map(|e| format!("{e:.2} %")).unwrap_or_else(|| "sin datos".into()),
            mediana(&mut err_cierre).map(|e| format!("{e:.2} %")).unwrap_or_else(|| "sin datos".into()),
        );
    }
    Ok(())
}

async fn posicion<P: Provider>(p: &P, d: &Dir, mercado: B256, prestatario: Address, k: plan::Parametros) -> Result<()> {
    let (disparo_puntos, objetivo_puntos) = (k.disparo_puntos, k.objetivo_puntos);
    let x = lectura::posicion(p, d, mercado, prestatario).await?;
    let pl = plan::calcular(&x, k);
    let lltv = a_f64(x.lltv, 18) * 100.0;
    let incentivo = (a_f64(defensa::factor_incentivo(x.lltv), 18) - 1.0) * 100.0;
    println!(
        "Mercado {mercado} · {} / {} · LLTV {lltv:.1} % · incentivo de liquidacion {incentivo:.2} %",
        x.colateral_simbolo, x.prestado_simbolo
    );
    if x.es_mercado_de_acciones {
        println!(
            "Accion {}: {}",
            palabra(x.abierta),
            match x.abierta {
                Some(false) => "ahora nadie puede liquidar, pedir prestado ni retirar colateral; repagar si se puede",
                Some(true) => "se puede liquidar si pasa del LLTV",
                None => "no se pudo leer el interruptor",
            }
        );
    } else {
        println!("Este mercado no usa el oraculo de acciones ({}): no tiene horario de mercado.", x.oraculo);
    }
    let colateral = a_f64(x.colateral, x.dec_colateral as u32);
    let deuda = a_f64(x.deuda, x.dec_prestado as u32);
    println!("Colateral: {colateral:.6} {} · deuda: {deuda:.4} {} (sin los intereses desde la ultima operacion del mercado)", x.colateral_simbolo, x.prestado_simbolo);
    if x.deuda.is_zero() {
        println!("No hay deuda: nada que defender.");
        return Ok(());
    }
    let Some(precio) = x.precio else {
        println!("Ni Moolah ni el oraculo de precios dan precio ahora: no se puede calcular el LTV.");
        return Ok(());
    };
    let valor = defensa::valor_colateral(x.colateral, precio);
    let Some(ltv) = defensa::ltv(x.deuda, valor) else {
        println!("El colateral no vale nada al precio actual.");
        return Ok(());
    };
    println!(
        "Valor del colateral: {:.4} {} (precio de {}) · LTV {:.2} %",
        a_f64(valor, x.dec_prestado as u32),
        x.prestado_simbolo,
        x.precio_de,
        a_f64(ltv, 18) * 100.0
    );
    let (disparo, objetivo) = (pl.disparo, pl.objetivo);
    println!(
        "Disparo: {:.1} % (LLTV - {disparo_puntos}) · objetivo: {:.1} % (LLTV - {objetivo_puntos}) · {}",
        a_f64(disparo, 18) * 100.0,
        a_f64(objetivo, 18) * 100.0,
        if ltv >= x.lltv {
            "POR ENCIMA DEL LLTV: liquidable en cuanto la accion este abierta"
        } else if ltv >= disparo {
            "por encima del disparo: toca defender"
        } else {
            "por debajo del disparo"
        }
    );
    if k.caida_para(&x) > 0.0 {
        if let (Some(pp), Some(lp)) = (pl.precio_previsto, pl.ltv_previsto) {
            println!(
                "Con una caida del {:.2} % a la reapertura: colateral a {:.4} {} · LTV previsto {:.2} %",
                k.caida_para(&x),
                a_f64(defensa::valor_colateral(x.colateral, pp), x.dec_prestado as u32),
                x.prestado_simbolo,
                a_f64(lp, 18) * 100.0
            );
        }
    }
    let Some(def) = pl.defensa else { return Ok(()) };
    println!("Decision: {}", pl.decision.clave());
    if def.repago.is_zero() {
        println!("Repago para volver al objetivo: ninguno, ya esta por debajo.");
    } else {
        println!(
            "Repago para volver al objetivo: {:.4} {}{}",
            a_f64(def.repago, x.dec_prestado as u32),
            x.prestado_simbolo,
            if def.total {
                " (toda la deuda: el resto quedaria por debajo del prestamo minimo)".to_string()
            } else {
                format!(" (queda una deuda de {:.4})", a_f64(def.resto, x.dec_prestado as u32))
            }
        );
        println!(
            "Una liquidacion de ese mismo importe le costaria al prestatario {:.4} {} de incentivo.",
            a_f64(def.repago, x.dec_prestado as u32) * incentivo / 100.0,
            x.prestado_simbolo
        );
    }
    println!(
        "Prestamo minimo: {}",
        x.prestamo_minimo.map(|m| format!("{:.4} {}", a_f64(m, x.dec_prestado as u32), x.prestado_simbolo)).unwrap_or_else(|| "sin leer".into())
    );
    if let Some(b) = x.broker {
        println!("AVISO: mercado con broker ({b}): solo el broker puede llamar a repay, una defensa directa no funciona.");
    }
    match x.liquidadores {
        Some(0) => println!("Liquidacion abierta a cualquiera (lista blanca vacia)."),
        Some(n) => println!("Liquidacion restringida a {n} direcciones de la lista blanca."),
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

    // cadena a 0,75 s por bloque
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

    /// El comando `interruptor` entero contra un RPC simulado: comprobacion, ritmo, bloque de
    /// inicio, eventos en dos tramos, foto y CSV.
    #[tokio::test]
    async fn interruptor_de_principio_a_fin() {
        let d = Dir::default();
        let nvdab = BSTOCKS[0].1;
        let lecturas = Asserter::new();
        // comprobar: cadena, codigo de los cinco contratos y las cuatro lecturas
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
        // ritmo, y otra vez dentro de bloque_en, que acierta el bloque a la primera
        let desde = CABEZA - 1152; // 0,01 dias a 0,75 s por bloque
        for _ in 0..2 {
            lecturas.push_success(&U256::from(CABEZA));
            lecturas.push_success(&bloque(CABEZA));
            lecturas.push_success(&bloque(CABEZA - 20_000));
        }
        lecturas.push_success(&bloque(desde));
        // foto: global abierto; NVDAB con su interruptor encendido; las demas sin leer
        let mut foto = vec![
            res(IMulticall3::getBlockNumberCall::abi_encode_returns(&U256::from(CABEZA))),
            res(IMulticall3::getCurrentBlockTimestampCall::abi_encode_returns(&U256::from(AHORA))),
            res(IStockSwitch::globalEnabledCall::abi_encode_returns(&true)),
        ];
        for _ in 0..BSTOCKS.len() {
            foto.push(res(IStockSwitch::registeredCall::abi_encode_returns(&true)));
            foto.push(res(IStockSwitch::enabledCall::abi_encode_returns(&true)));
            foto.push(res(IStockOracle::peekCall::abi_encode_returns(&U256::from(131_42000000u64))));
        }
        lecturas.push_success(&agregado(foto));

        // eventos: la sonda y dos tramos de 1.000 bloques, del mas nuevo al mas viejo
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
        assert_eq!(lineas[0], "t_utc,t_ny,bloque,tx,ambito,simbolo,evento,valor");
        // por orden de bloque: apaga NVDAB, cierra el global, enciende NVDAB, abre el global
        assert!(lineas[1].ends_with(",NVDAB,accion,0"), "{}", lineas[1]);
        assert!(lineas[2].ends_with(",global,global,0"), "{}", lineas[2]);
        assert!(lineas[3].ends_with(",NVDAB,accion,1"), "{}", lineas[3]);
        assert!(lineas[4].ends_with(",global,global,1"), "{}", lineas[4]);
    }

    #[test]
    fn sin_la_url_de_bsc_el_error_dice_que_falta() {
        if std::env::var("BSC_RPC_URL").is_ok() {
            return;
        }
        let e = rpc_bsc(Path::new("/no/existe/.env")).unwrap_err().to_string();
        assert!(e.contains("falta BSC_RPC_URL"), "{e}");
    }
}
