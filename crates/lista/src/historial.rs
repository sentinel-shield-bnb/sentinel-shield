//! Old logs from a public archive.
//!
//! Most BNB Chain nodes drop old logs (the free plan Shield runs on keeps about a minute of them),
//! so the radar reads history elsewhere, from two kinds of source:
//!
//! - SQD's Portal, by default: an HTTP stream of the whole chain, filtered on their side by contract
//!   and event. It answers newline-delimited JSON, one block per line, from the start of the range up,
//!   and may stop before the end: the next request goes on after the last block it sent. It needs no
//!   key, but then it is shared capacity, and when it is full it answers HTTP 529 with how long to wait.
//! - A JSON-RPC node of the owner's that keeps old logs: `eth_getLogs`, some thousands of blocks at a
//!   time. No public one found so far allows more than a hundred, so none is asked by default.
//!
//! An archive only says which markets and accounts exist and which liquidations happened. Every
//! position, price and total is read from the chain afterwards, and no address of ours is ever
//! asked for: the query is «these events of Lista's contracts».

use std::time::Duration;

use alloy::primitives::{address, Address, Bytes, Log as LogPrim, LogData, B256};
use alloy::rpc::types::Log;
use alloy::transports::http::reqwest;
use anyhow::{bail, Context, Result};
use futures::StreamExt;
use serde_json::{json, Value};

use crate::lectura::es_error_de_archivo;

/// BNB Smart Chain on SQD's public Portal.
pub const PORTAL: &str = "https://portal.sqd.dev/datasets/binance-mainnet";
/// Blocks asked of a node in one request, to begin with and at least.
pub const TRAMO: (u64, u64) = (10_000, 500);

/// USDT on BNB Chain: it moves in every handful of blocks, so a node with no USDT logs in twenty of
/// them does not have logs for that time.
const TESTIGO: Address = address!("55d398326f99059fF775485246999027B3197955");

/// What is asked of an archive: every log of these contracts with one of these events.
#[derive(Debug, Clone)]
pub struct Consulta {
    pub contratos: Vec<Address>,
    pub temas: Vec<B256>,
}

impl Consulta {
    // lowercase text, as the Portal matches it
    fn direcciones(&self) -> Vec<String> {
        self.contratos.iter().map(|c| format!("{c:#x}")).collect()
    }
    fn eventos(&self) -> Vec<String> {
        self.temas.iter().map(|t| format!("{t:#x}")).collect()
    }
}

/// How a request ended.
#[derive(Debug, Clone, PartialEq)]
pub enum Fin {
    /// It answered, perhaps not to the end of the range.
    Bien,
    /// It has nothing for this range yet.
    SinDatos,
    /// Try again later: after how long, if it says, and why.
    Esperar(Option<Duration>, String),
    /// It wants fewer blocks per request.
    Menos(String),
    /// It is no use here: it keeps no old logs, asks for a key or does not understand the query.
    No(String),
}

/// What a step brought.
#[derive(Debug)]
pub struct Paso {
    pub logs: Vec<Log>,
    /// The blocks read, without a gap between the two.
    pub leido: Option<(u64, u64)>,
    pub peticiones: u64,
    pub fin: Fin,
}

impl Paso {
    fn nada(fin: Fin) -> Self {
        Self { logs: Vec::new(), leido: None, peticiones: 1, fin }
    }
}

pub fn cliente() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder().user_agent("shield-radar (https://shield.h10xindex.xyz)").connect_timeout(Duration::from_secs(10)).build()?)
}

/// A short line from an error answer: the Portal's and a node's own words, if it brings any.
fn mensaje(cuerpo: &str) -> String {
    let v: Value = serde_json::from_str(cuerpo).unwrap_or(Value::Null);
    let e = &v["error"];
    let codigo = e["code"].as_str().map(str::to_string).or_else(|| e["code"].as_i64().map(|c| c.to_string()));
    let texto = e["message"].as_str().or(e.as_str()).unwrap_or(if v.is_null() { cuerpo } else { "" });
    let t = [codigo.unwrap_or_default(), texto.trim().to_string()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(": ");
    t.chars().map(|c| if c.is_control() { ' ' } else { c }).take(160).collect()
}

/// What an HTTP status other than 200 means.
async fn fin_http(r: reqwest::Response) -> Fin {
    let estado = r.status().as_u16();
    let espera = r.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok()).map(Duration::from_secs);
    let m = mensaje(&r.text().await.unwrap_or_default());
    let texto = if m.is_empty() { format!("HTTP {estado}") } else { format!("HTTP {estado}, {m}") };
    match estado {
        408 | 425 | 429 | 500..=599 => Fin::Esperar(espera, texto),
        _ => match fin_error(&m) {
            // a node may give its JSON-RPC error with a 4xx status
            Fin::Menos(_) => Fin::Menos(texto),
            _ => Fin::No(texto),
        },
    }
}

fn fin_red(e: &reqwest::Error) -> Fin {
    Fin::Esperar(None, format!("no answer ({})", if e.is_timeout() { "timeout" } else { "connection" }))
}

/// What a node's JSON-RPC error means, from its words: each provider has its own.
fn fin_error(m: &str) -> Fin {
    let t = m.to_lowercase();
    let dice = |x: &[&str]| x.iter().any(|p| t.contains(p));
    if es_error_de_archivo(&t) || dice(&["header not found", "history", "api key", "unauthorized", "forbidden", "authenticat"]) {
        Fin::No(m.to_string())
    } else if dice(&["range", "too large", "too many results", "more than", "response size", "blocks limit", "block limit", "timeout", "timed out"]) {
        Fin::Menos(m.to_string())
    } else {
        Fin::Esperar(None, m.to_string())
    }
}

/// The newest block the Portal has.
pub async fn cabeza(c: &reqwest::Client, portal: &str) -> std::result::Result<u64, Fin> {
    let r = c.get(format!("{portal}/head")).timeout(Duration::from_secs(15)).send().await.map_err(|e| fin_red(&e))?;
    if r.status().as_u16() != 200 {
        return Err(fin_http(r).await);
    }
    let v: Value = r.text().await.ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    // a null head: the archive is starting up
    v["number"].as_u64().ok_or_else(|| Fin::Esperar(None, "it has no head yet".into()))
}

/// One line of the Portal's stream: the block's number and its logs, with the block's time.
pub fn leer_linea(linea: &str) -> Result<(u64, Vec<Log>)> {
    let v: Value = serde_json::from_str(linea).context("a line from the archive is not JSON")?;
    let numero = v["header"]["number"].as_u64().context("a block without a number")?;
    // seconds, as on chain; milliseconds would be far in the future
    let t = v["header"]["timestamp"].as_u64().map(|t| if t > 100_000_000_000 { t / 1000 } else { t });
    let mut logs = Vec::new();
    for l in v["logs"].as_array().into_iter().flatten() {
        let direccion: Address = l["address"].as_str().context("a log without an address")?.parse()?;
        let temas = l["topics"].as_array().context("a log without topics")?.iter().map(|t| Ok(t.as_str().context("a topic that is not text")?.parse::<B256>()?)).collect::<Result<Vec<_>>>()?;
        let datos: Bytes = l["data"].as_str().unwrap_or("0x").parse()?;
        logs.push(Log {
            inner: LogPrim { address: direccion, data: LogData::new(temas, datos).context("a log with too many topics")? },
            block_number: Some(numero),
            block_timestamp: t,
            transaction_hash: l["transactionHash"].as_str().and_then(|h| h.parse().ok()),
            log_index: l["logIndex"].as_u64(),
            ..Default::default()
        });
    }
    Ok((numero, logs))
}

fn sumar_linea(linea: &[u8], desde: u64, out: &mut Paso) -> Result<()> {
    let texto = std::str::from_utf8(linea).context("the archive's answer is not UTF-8")?.trim();
    if texto.is_empty() {
        return Ok(());
    }
    let (numero, mut logs) = leer_linea(texto)?;
    if numero < desde || out.leido.is_some_and(|(_, y)| numero <= y) {
        bail!("the archive's blocks are not in order ({numero})");
    }
    out.logs.append(&mut logs);
    out.leido = Some((desde, numero));
    Ok(())
}

/// One request to the Portal: the logs from `desde` up, as far as it gets in `limite`. Whatever
/// arrived counts, even if the stream was cut halfway: its blocks come in order.
pub async fn portal(c: &reqwest::Client, url: &str, q: &Consulta, desde: u64, hasta: u64, limite: Duration) -> Paso {
    let cuerpo = json!({
        "type": "evm", "fromBlock": desde, "toBlock": hasta,
        "fields": { "block": { "number": true, "timestamp": true }, "log": { "address": true, "topics": true, "data": true, "transactionHash": true, "logIndex": true } },
        "logs": [{ "address": q.direcciones(), "topic0": q.eventos() }],
    });
    let mut r = match c.post(format!("{url}/stream")).header("content-type", "application/json").body(cuerpo.to_string()).timeout(limite).send().await {
        Ok(r) => r,
        Err(e) => return Paso::nada(fin_red(&e)),
    };
    match r.status().as_u16() {
        200 => {}
        204 => return Paso::nada(Fin::SinDatos),
        _ => return Paso::nada(fin_http(r).await),
    }
    let mut out = Paso::nada(Fin::Bien);
    let mut resto: Vec<u8> = Vec::new();
    loop {
        let trozo = match r.chunk().await {
            Ok(Some(t)) => t,
            Ok(None) => break,
            Err(e) => {
                // cut halfway, or out of time: the next request goes on after the last block
                if out.leido.is_none() {
                    out.fin = fin_red(&e);
                }
                return out;
            }
        };
        resto.extend_from_slice(&trozo);
        while let Some(i) = resto.iter().position(|b| *b == b'\n') {
            let linea: Vec<u8> = resto.drain(..=i).collect();
            if let Err(e) = sumar_linea(&linea, desde, &mut out) {
                out.fin = Fin::Esperar(None, e.to_string());
                return out;
            }
        }
    }
    if let Err(e) = sumar_linea(&resto, desde, &mut out) {
        out.fin = Fin::Esperar(None, e.to_string());
    } else if out.leido.is_none() {
        out.fin = Fin::Esperar(None, "an empty answer".into());
    }
    out
}

/// One `eth_getLogs` on a node.
async fn pedir(c: &reqwest::Client, url: &str, filtro: Value, a: u64, b: u64, limite: Duration) -> std::result::Result<Vec<Log>, Fin> {
    let mut f = filtro;
    f["fromBlock"] = json!(format!("{a:#x}"));
    f["toBlock"] = json!(format!("{b:#x}"));
    let cuerpo = json!({ "jsonrpc": "2.0", "id": 1, "method": "eth_getLogs", "params": [f] });
    let r = c.post(url).header("content-type", "application/json").body(cuerpo.to_string()).timeout(limite).send().await.map_err(|e| fin_red(&e))?;
    if r.status().as_u16() != 200 {
        return Err(fin_http(r).await);
    }
    let texto = r.text().await.map_err(|e| fin_red(&e))?;
    let v: Value = serde_json::from_str(&texto).map_err(|_| Fin::Esperar(None, "an answer that is not JSON".into()))?;
    if !v["error"].is_null() {
        return Err(fin_error(&mensaje(&texto)));
    }
    serde_json::from_value(v["result"].clone()).map_err(|_| Fin::Esperar(None, "an answer without logs".into()))
}

/// Several requests to a node that keeps old logs: from `hasta` down, `paralelo` chunks of `tramo`
/// blocks. It stops at the first that fails; the ones before it count.
#[allow(clippy::too_many_arguments)]
pub async fn nodo(c: &reqwest::Client, url: &str, q: &Consulta, desde: u64, hasta: u64, tramo: u64, paralelo: usize, limite: Duration) -> Paso {
    let mut rangos = Vec::new();
    let mut y = hasta;
    while rangos.len() < paralelo.max(1) {
        let x = y.saturating_sub(tramo.max(1) - 1).max(desde);
        rangos.push((x, y));
        if x <= desde {
            break;
        }
        y = x - 1;
    }
    let filtro = json!({ "address": q.direcciones(), "topics": [q.eventos()] });
    let mut out = Paso { logs: Vec::new(), leido: None, peticiones: rangos.len() as u64, fin: Fin::Bien };
    let mut cola = futures::stream::iter(rangos).map(|(a, b)| { let f = filtro.clone(); async move { (a, pedir(c, url, f, a, b, limite).await) } }).buffered(paralelo.max(1));
    while let Some((a, r)) = cola.next().await {
        match r {
            Ok(mut l) => {
                out.logs.append(&mut l);
                out.leido = Some((a, hasta));
            }
            Err(f) => {
                out.fin = f;
                break;
            }
        }
    }
    drop(cola);
    // no logs at all: before believing it, see that the node has any for those blocks
    if let (true, Some((a, _))) = (out.logs.is_empty(), out.leido) {
        out.peticiones += 1;
        match pedir(c, url, json!({ "address": format!("{TESTIGO:#x}") }), a, (a + 19).min(hasta), limite).await {
            Ok(l) if !l.is_empty() => {}
            Ok(_) => {
                out.leido = None;
                out.fin = Fin::No("it has no logs for blocks this old".into());
            }
            Err(f) => {
                out.leido = None;
                out.fin = f;
            }
        }
    }
    out
}

/// A block's time (UTC seconds) on a node that keeps old headers.
pub async fn hora(c: &reqwest::Client, url: &str, bloque: u64) -> Option<i64> {
    let cuerpo = json!({ "jsonrpc": "2.0", "id": 1, "method": "eth_getBlockByNumber", "params": [format!("{bloque:#x}"), false] });
    let r = c.post(url).header("content-type", "application/json").body(cuerpo.to_string()).timeout(Duration::from_secs(15)).send().await.ok()?;
    let v: Value = serde_json::from_str(&r.text().await.ok()?).ok()?;
    i64::from_str_radix(v["result"]["timestamp"].as_str()?.trim_start_matches("0x"), 16).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const MOOLAH: Address = address!("8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C");
    const LINEA: &str = r#"{"header":{"number":120,"hash":"0xaa","parentHash":"0xbb","timestamp":1781740920},"logs":[{"logIndex":4,"transactionHash":"0x0707070707070707070707070707070707070707070707070707070707070707","address":"0x8f73b65b4caaf64fba2af91cc5d4a2a1318e5d8c","topics":["0x1111111111111111111111111111111111111111111111111111111111111111"],"data":"0x00ff"}]}"#;

    fn consulta() -> Consulta {
        Consulta { contratos: vec![MOOLAH], temas: vec![B256::repeat_byte(0x11)] }
    }
    const TIEMPO: Duration = Duration::from_secs(20);

    #[test]
    fn reads_a_line_of_the_stream() {
        let (n, l) = leer_linea(LINEA).unwrap();
        assert_eq!((n, l.len()), (120, 1));
        assert_eq!((l[0].block_number, l[0].block_timestamp, l[0].log_index), (Some(120), Some(1_781_740_920), Some(4)));
        assert_eq!(l[0].inner.address, MOOLAH);
        assert_eq!(l[0].inner.data.data.as_ref(), [0x00, 0xff]);
        // the last block of an answer comes without logs
        assert_eq!(leer_linea(r#"{"header":{"number":199}}"#).unwrap(), (199, vec![]));
        assert!(leer_linea("<html>").is_err());
    }

    #[test]
    fn tells_apart_what_a_node_answers() {
        let es = |m: &str| fin_error(m);
        for m in ["ranges over 10000 blocks are not supported on freetier", "exceed maximum block range 5000", "query returned more than 10000 results", "Request timeout on the free tier, please upgrade"] {
            assert_eq!(es(m), Fin::Menos(m.into()));
        }
        for m in ["Archive requests require a personal token", "missing trie node", "header not found", "pruned history unavailable", "Unauthorized: You must authenticate your request with an API key"] {
            assert_eq!(es(m), Fin::No(m.into()));
        }
        for m in ["limit exceeded", "too many requests", "Service is overloaded", "internal error"] {
            assert_eq!(es(m), Fin::Esperar(None, m.into()));
        }
    }

    type Respuesta = (u16, &'static str, String);

    /// A stand-in for an archive: answers each request with what `f` says, and records them.
    async fn servidor(f: impl Fn(usize, &str, &Value) -> Respuesta + Send + Sync + 'static) -> (String, Arc<Mutex<Vec<Value>>>) {
        let s = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", s.local_addr().unwrap());
        let vistas: Arc<Mutex<Vec<Value>>> = Arc::default();
        let (v, f) = (vistas.clone(), Arc::new(f));
        tokio::spawn(async move {
            loop {
                let (mut c, _) = s.accept().await.unwrap();
                let (v, f) = (v.clone(), f.clone());
                tokio::spawn(async move {
                    let (mut b, mut t) = (Vec::new(), [0u8; 4096]);
                    let (linea, cuerpo) = loop {
                        let n = c.read(&mut t).await.unwrap();
                        b.extend_from_slice(&t[..n]);
                        let txt = String::from_utf8_lossy(&b).to_string();
                        let Some((cab, resto)) = txt.split_once("\r\n\r\n") else { continue };
                        let largo = cab.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length: ").and_then(|x| x.parse::<usize>().ok())).unwrap_or(0);
                        if resto.len() >= largo {
                            break (cab.lines().next().unwrap_or("").to_string(), serde_json::from_str(resto).unwrap_or(Value::Null));
                        }
                    };
                    let (estado, cabeceras, texto) = {
                        let mut v = v.lock().unwrap();
                        v.push(cuerpo.clone());
                        f(v.len() - 1, &linea, &cuerpo)
                    };
                    let r = format!("HTTP/1.1 {estado} X\r\n{cabeceras}content-length: {}\r\nconnection: close\r\n\r\n{texto}", texto.len());
                    c.write_all(r.as_bytes()).await.unwrap();
                });
            }
        });
        (url, vistas)
    }

    #[tokio::test]
    async fn a_step_on_the_portal_keeps_what_arrived_and_says_how_long_to_wait() {
        let (url, vistas) = servidor(|i, linea, _| {
            if linea.starts_with("GET") {
                return if i == 0 { (529, "retry-after: 7\r\n", r#"{"error":{"type":"rate_limit_error","code":"overloaded","message":"Service is overloaded, please try again later"}}"#.into()) } else { (200, "", r#"{"number":140706247,"hash":"0xaa"}"#.into()) };
            }
            match i {
                2 => (200, "", format!("{LINEA}\n")), // it stops at block 120 of 100-199
                3 => (529, "retry-after: 12\r\n", r#"{"error":{"type":"rate_limit_error","code":"overloaded","message":"Service is overloaded, please try again later"}}"#.into()),
                4 => (200, "", format!("{}\n{}", LINEA.replace("\"number\":120", "\"number\":150"), r#"{"header":{"number":199,"timestamp":1781740999}}"#)),
                5 => (204, "", String::new()),
                6 => (400, "", r#"{"error":{"type":"invalid_request_error","code":"invalid_query","message":"unknown field"}}"#.into()),
                _ => (200, "", format!("{LINEA}\nnot json")),
            }
        })
        .await;
        let c = cliente().unwrap();
        // the newest block, once it is not full
        assert_eq!(cabeza(&c, &url).await, Err(Fin::Esperar(Some(Duration::from_secs(7)), "HTTP 529, overloaded: Service is overloaded, please try again later".into())));
        assert_eq!(cabeza(&c, &url).await, Ok(140_706_247));
        let q = consulta();
        let r = portal(&c, &url, &q, 100, 199, TIEMPO).await;
        assert_eq!((r.leido, r.logs.len(), r.fin), (Some((100, 120)), 1, Fin::Bien));
        let r = portal(&c, &url, &q, 121, 199, TIEMPO).await;
        assert_eq!((r.leido, r.fin), (None, Fin::Esperar(Some(Duration::from_secs(12)), "HTTP 529, overloaded: Service is overloaded, please try again later".into())));
        let r = portal(&c, &url, &q, 121, 199, TIEMPO).await;
        assert_eq!((r.leido, r.logs.len(), r.fin), (Some((121, 199)), 1, Fin::Bien));
        assert_eq!(portal(&c, &url, &q, 200, 299, TIEMPO).await.fin, Fin::SinDatos);
        assert_eq!(portal(&c, &url, &q, 200, 299, TIEMPO).await.fin, Fin::No("HTTP 400, invalid_query: unknown field".into()));
        // an answer that breaks halfway: the blocks before count
        let r = portal(&c, &url, &q, 100, 199, TIEMPO).await;
        assert!(r.leido == Some((100, 120)) && matches!(r.fin, Fin::Esperar(None, _)));
        assert!(matches!(portal(&c, "http://127.0.0.1:1", &q, 100, 199, TIEMPO).await.fin, Fin::Esperar(None, m) if m.contains("connection")));
        // lowercase, as the Portal wants them, and nothing but the contract and its events
        let v = vistas.lock().unwrap();
        assert_eq!((v[2]["fromBlock"].as_u64(), v[2]["toBlock"].as_u64()), (Some(100), Some(199)));
        assert_eq!(v[2]["logs"][0], json!({ "address": ["0x8f73b65b4caaf64fba2af91cc5d4a2a1318e5d8c"], "topic0": [format!("0x{}", "11".repeat(32))] }));
    }

    fn log_json(bloque: u64) -> Value {
        json!({ "address": "0x8f73b65b4caaf64fba2af91cc5d4a2a1318e5d8c", "topics": [format!("0x{}", "11".repeat(32))], "data": "0x00ff",
                "blockNumber": format!("{bloque:#x}"), "transactionHash": format!("0x{}", "07".repeat(32)), "transactionIndex": "0x0",
                "blockHash": format!("0x{}", "08".repeat(32)), "logIndex": "0x4", "removed": false })
    }
    fn limites(q: &Value) -> (u64, u64) {
        let n = |k: &str| u64::from_str_radix(q["params"][0][k].as_str().unwrap().trim_start_matches("0x"), 16).unwrap();
        (n("fromBlock"), n("toBlock"))
    }
    fn logs(v: Vec<Value>) -> Respuesta {
        (200, "", json!({ "jsonrpc": "2.0", "id": 1, "result": v }).to_string())
    }

    #[tokio::test]
    async fn a_step_on_a_node_goes_down_and_stops_at_the_first_failure() {
        let (url, vistas) = servidor(|_, _, q| {
            let (a, b) = limites(q);
            match a {
                901 => logs(vec![log_json(950)]),
                801 => logs(vec![log_json(810), log_json(890)]),
                701 => (200, "", r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32005,"message":"limit exceeded"}}"#.into()),
                1 => (200, "", r#"{"jsonrpc":"2.0","id":1,"error":{"code":35,"message":"ranges over 10000 blocks are not supported on freetier"}}"#.into()),
                2 => (429, "retry-after: 3\r\n", String::new()),
                _ => logs(vec![log_json(b)]),
            }
        })
        .await;
        let (c, q) = (cliente().unwrap(), consulta());
        let r = nodo(&c, &url, &q, 100, 1000, 100, 4, TIEMPO).await;
        assert_eq!((r.leido, r.fin, r.peticiones), (Some((801, 1000)), Fin::Esperar(None, "-32005: limit exceeded".into()), 4));
        assert_eq!(r.logs.iter().map(|l| l.block_number.unwrap()).collect::<Vec<_>>(), vec![950, 810, 890]);
        assert_eq!((r.logs[0].inner.address, r.logs[0].log_index), (MOOLAH, Some(4)));
        // the last chunk ends exactly at the start of the range
        let r = nodo(&c, &url, &q, 650, 700, 100, 4, TIEMPO).await;
        assert_eq!((r.leido, r.fin, r.peticiones), (Some((650, 700)), Fin::Bien, 1));
        assert!(matches!(nodo(&c, &url, &q, 1, 20_000, 20_000, 1, TIEMPO).await.fin, Fin::Menos(m) if m.contains("ranges over")));
        assert_eq!(nodo(&c, &url, &q, 2, 20, 100, 1, TIEMPO).await.fin, Fin::Esperar(Some(Duration::from_secs(3)), "HTTP 429".into()));
        let v = vistas.lock().unwrap();
        assert_eq!(v[0]["params"][0]["address"], json!(["0x8f73b65b4caaf64fba2af91cc5d4a2a1318e5d8c"]));
        assert_eq!(v[0]["params"][0]["topics"], json!([[format!("0x{}", "11".repeat(32))]]));
    }

    #[tokio::test]
    async fn a_node_without_old_logs_is_not_believed() {
        // it answers old blocks with an empty list instead of an error
        let (url, vistas) = servidor(|_, _, q| {
            let (a, _) = limites(q);
            let testigo = q["params"][0]["address"].is_string();
            logs(if testigo && a >= 5_000 { vec![log_json(a)] } else { vec![] })
        })
        .await;
        let (c, q) = (cliente().unwrap(), consulta());
        let r = nodo(&c, &url, &q, 1_000, 2_999, 1_000, 2, TIEMPO).await;
        assert_eq!((r.leido, r.fin), (None, Fin::No("it has no logs for blocks this old".into())));
        // a stretch where nothing happened, on a node that does have logs for it
        let r = nodo(&c, &url, &q, 6_000, 7_999, 1_000, 2, TIEMPO).await;
        assert_eq!((r.leido, r.fin, r.logs.len(), r.peticiones), (Some((6_000, 7_999)), Fin::Bien, 0, 3));
        let v = vistas.lock().unwrap();
        assert_eq!((v.last().unwrap()["params"][0]["address"].as_str(), limites(v.last().unwrap())), (Some("0x55d398326f99059ff775485246999027b3197955"), (6_000, 6_019)));
    }
}
