//! BNB Smart Chain reads: contract checks, a snapshot of the switch and prices, the switch's
//! events and a borrower's position. Only `eth_call` and `eth_getLogs`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use alloy::primitives::{Address, Bytes, B256, U256};
use alloy::providers::Provider;
use alloy::rpc::types::{Filter, Log};
use alloy::sol_types::SolCall;
use anyhow::{bail, Context, Result};
use futures::StreamExt;
use tracing::{info, warn};

use crate::bindings::{IERC20Meta, IMoolah, IMulticall3, IStockOracle, IStockSwitch};
use crate::cadena::{Dir, CHAIN_ID};
use crate::defensa;

pub(crate) fn enc<C: SolCall>(c: C) -> Bytes {
    c.abi_encode().into()
}

pub(crate) fn dec<C: SolCall>(r: &(bool, Bytes)) -> Option<C::Return> {
    r.0.then(|| C::abi_decode_returns(&r.1).ok()).flatten()
}

/// Calls in a single `eth_call` through Multicall3, allowing individual failures.
pub async fn multicall<P: Provider>(p: &P, mc: Address, calls: &[(Address, Bytes)]) -> Result<Vec<(bool, Bytes)>> {
    let contrato = IMulticall3::new(mc, p);
    let mut out = Vec::with_capacity(calls.len());
    for trozo in calls.chunks(150) {
        let req: Vec<IMulticall3::Call3> =
            trozo.iter().map(|(t, d)| IMulticall3::Call3 { target: *t, allowFailure: true, callData: d.clone() }).collect();
        let res = contrato.aggregate3(req).call().await?;
        out.extend(res.into_iter().map(|r| (r.success, r.returnData)));
    }
    Ok(out)
}

/// One line of the check: what is checked, whether it passed, and the detail.
#[derive(Debug, Clone)]
pub struct Linea {
    pub que: String,
    pub bien: bool,
    pub detalle: String,
}

/// Checks that the addresses are Lista's on BSC: chain 56, code at every contract, and that the
/// stock oracle points to this switch and this price oracle.
pub async fn comprobar<P: Provider>(p: &P, d: &Dir) -> Result<Vec<Linea>> {
    let mut out = Vec::new();
    let cadena = p.get_chain_id().await.context("the RPC does not answer eth_chainId")?;
    out.push(Linea { que: "chain".into(), bien: cadena == CHAIN_ID, detalle: format!("{cadena} (expected {CHAIN_ID})") });
    for (nombre, dir) in [
        ("Moolah", d.moolah),
        ("StockOracle", d.oraculo),
        ("StockOracleSwitch", d.interruptor),
        ("price oracle", d.precios),
        ("Multicall3", d.multicall),
    ] {
        let codigo = p.get_code_at(dir).await.with_context(|| format!("cannot read the code of {nombre}"))?;
        out.push(Linea { que: format!("code of {nombre}"), bien: !codigo.is_empty(), detalle: format!("{dir} ({} bytes)", codigo.len()) });
    }
    if out.iter().any(|l| !l.bien) {
        return Ok(out);
    }
    let r = multicall(
        p,
        d.multicall,
        &[
            (d.oraculo, enc(IStockOracle::stockSwitchCall {})),
            (d.oraculo, enc(IStockOracle::resilientOracleCall {})),
            (d.moolah, enc(IMoolah::minLoanValueCall {})),
            (d.moolah, enc(IMoolah::pausedCall {})),
        ],
    )
    .await?;
    let interruptor = dec::<IStockOracle::stockSwitchCall>(&r[0]);
    out.push(Linea {
        que: "the oracle uses this switch".into(),
        bien: interruptor == Some(d.interruptor),
        detalle: interruptor.map(|a| a.to_string()).unwrap_or_else(|| "no answer".into()),
    });
    let precios = dec::<IStockOracle::resilientOracleCall>(&r[1]);
    out.push(Linea {
        que: "the oracle uses this price oracle".into(),
        bien: precios == Some(d.precios),
        detalle: precios.map(|a| a.to_string()).unwrap_or_else(|| "no answer".into()),
    });
    let minimo = dec::<IMoolah::minLoanValueCall>(&r[2]);
    out.push(Linea {
        que: "Moolah minimum loan".into(),
        bien: minimo.is_some(),
        detalle: minimo
            .map(|m| format!("{:.2} USD", defensa::a_f64(m, crate::cadena::DECIMALES_PRECIO)))
            .unwrap_or_else(|| "no answer".into()),
    });
    let pausado = dec::<IMoolah::pausedCall>(&r[3]);
    out.push(Linea {
        que: "Moolah not paused".into(),
        bien: pausado == Some(false),
        detalle: match pausado {
            Some(true) => "PAUSED".into(),
            Some(false) => "running".into(),
            None => "no answer".into(),
        },
    });
    Ok(out)
}

/// A stock's state in a snapshot.
#[derive(Debug, Clone)]
pub struct EstadoToken {
    pub simbolo: String,
    pub token: Address,
    pub registrada: Option<bool>,
    pub habilitada: Option<bool>,
    /// The price oracle's price (8 decimals), read without going through the switch: it still
    /// answers while the stock is closed if the feed keeps giving prices.
    pub precio: Option<U256>,
}

impl EstadoToken {
    /// Open: borrowing, withdrawing collateral and liquidating are possible. An unlisted stock
    /// passes unchecked; a listed one needs the global switch and its own.
    pub fn abierta(&self, global: Option<bool>) -> Option<bool> {
        match self.registrada? {
            false => Some(true),
            true => Some(global? && self.habilitada?),
        }
    }

    pub fn precio_usd(&self) -> Option<f64> {
        self.precio.map(|p| defensa::a_f64(p, crate::cadena::DECIMALES_PRECIO))
    }
}

/// A snapshot of the switch and prices at one block (a single `eth_call`).
#[derive(Debug, Clone)]
pub struct Foto {
    pub bloque: u64,
    pub t_s: i64,
    pub global: Option<bool>,
    pub tokens: Vec<EstadoToken>,
}

pub async fn foto<P: Provider>(p: &P, d: &Dir, tokens: &[(String, Address)]) -> Result<Foto> {
    let mut calls = vec![
        (d.multicall, enc(IMulticall3::getBlockNumberCall {})),
        (d.multicall, enc(IMulticall3::getCurrentBlockTimestampCall {})),
        (d.interruptor, enc(IStockSwitch::globalEnabledCall {})),
    ];
    for (_, t) in tokens {
        calls.push((d.interruptor, enc(IStockSwitch::registeredCall { token: *t })));
        calls.push((d.interruptor, enc(IStockSwitch::enabledCall { token: *t })));
        calls.push((d.precios, enc(IStockOracle::peekCall { asset: *t })));
    }
    let r = multicall(p, d.multicall, &calls).await?;
    let bloque = dec::<IMulticall3::getBlockNumberCall>(&r[0]).context("Multicall3 gives no block number")?;
    let t_s = dec::<IMulticall3::getCurrentBlockTimestampCall>(&r[1]).context("Multicall3 gives no block time")?;
    let estados = tokens
        .iter()
        .enumerate()
        .map(|(i, (simbolo, token))| EstadoToken {
            simbolo: simbolo.clone(),
            token: *token,
            registrada: dec::<IStockSwitch::registeredCall>(&r[3 + 3 * i]),
            habilitada: dec::<IStockSwitch::enabledCall>(&r[4 + 3 * i]),
            precio: dec::<IStockOracle::peekCall>(&r[5 + 3 * i]).filter(|x| !x.is_zero()),
        })
        .collect();
    Ok(Foto {
        bloque: bloque.saturating_to::<u64>(),
        t_s: t_s.saturating_to::<u64>() as i64,
        global: dec::<IStockSwitch::globalEnabledCall>(&r[2]),
        tokens: estados,
    })
}

/// Each token's symbol (the shortened address if it does not answer).
pub async fn simbolos<P: Provider>(p: &P, d: &Dir, tokens: &[Address]) -> Result<Vec<String>> {
    let calls: Vec<_> = tokens.iter().map(|t| (*t, enc(IERC20Meta::symbolCall {}))).collect();
    let r = multicall(p, d.multicall, &calls).await?;
    Ok(tokens
        .iter()
        .zip(&r)
        .map(|(t, x)| dec::<IERC20Meta::symbolCall>(x).filter(|s| !s.is_empty()).unwrap_or_else(|| corta(*t)))
        .collect())
}

/// A shortened address: "0x02Fc…7436".
pub fn corta(a: Address) -> String {
    let s = a.to_string();
    format!("{}…{}", &s[..6], &s[s.len() - 4..])
}

/// A switch event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventoInt {
    /// Global switch (market hours): open or closed.
    Global { abierta: bool },
    /// A stock's own switch.
    Accion { token: Address, habilitada: bool },
    /// A stock listed in or removed from the market-hours control.
    Alta { token: Address, registrada: bool },
}

#[derive(Debug, Clone, Copy)]
pub struct EventoFechado {
    pub bloque: u64,
    pub indice: u64,
    pub t_s: i64,
    pub tx: Option<B256>,
    pub ev: EventoInt,
}

/// Decodes a switch log; `None` if it is another kind (role changes, upgrades).
pub fn decodificar(l: &Log) -> Option<EventoInt> {
    if let Ok(d) = l.log_decode::<IStockSwitch::GlobalEnabledSet>() {
        return Some(EventoInt::Global { abierta: d.inner.data.enabled });
    }
    if let Ok(d) = l.log_decode::<IStockSwitch::StockEnable>() {
        return Some(EventoInt::Accion { token: d.inner.data.token, habilitada: d.inner.data.enabled });
    }
    if let Ok(d) = l.log_decode::<IStockSwitch::StockSet>() {
        return Some(EventoInt::Alta { token: d.inner.data.token, registrada: d.inner.data.registered });
    }
    None
}

/// A block's time (UTC seconds).
pub async fn hora_bloque<P: Provider>(p: &P, bloque: u64) -> Result<i64> {
    let b = p.get_block_by_number(bloque.into()).await?.with_context(|| format!("the node does not have block {bloque}"))?;
    Ok(b.header.timestamp as i64)
}

/// Number and time of the latest block, and seconds per block measured over the last `ventana`
/// blocks.
///
/// Plans without archive data (such as Chainstack's Developer plan) do not return old block
/// headers: if the requested window fails, it measures over the last 100 blocks, then 20.
pub async fn ritmo<P: Provider>(p: &P, ventana: u64) -> Result<(u64, i64, f64)> {
    let cabeza = p.get_block_number().await?;
    let t1 = hora_bloque(p, cabeza).await?;
    let mut ventanas = vec![ventana.max(1)];
    ventanas.extend(VENTANAS_RECIENTES.iter().copied().filter(|v| *v < ventana));
    let mut ultimo_error = None;
    for v in ventanas {
        let atras = cabeza.saturating_sub(v);
        match hora_bloque(p, atras).await {
            Ok(t0) => {
                let por_bloque = if cabeza > atras { (t1 - t0) as f64 / (cabeza - atras) as f64 } else { 1.0 };
                return Ok((cabeza, t1, por_bloque.max(0.05)));
            }
            Err(e) => ultimo_error = Some(e),
        }
    }
    Err(ultimo_error.unwrap_or_else(|| anyhow::anyhow!("no window to measure the pace")))
}

/// Fallback windows to measure the pace when the node returns no old blocks.
const VENTANAS_RECIENTES: [u64; 2] = [100, 20];

/// true if the error comes from a node without archive data (old blocks or state).
pub fn es_error_de_archivo(msg: &str) -> bool {
    let m = msg.to_lowercase();
    m.contains("archive") || m.contains("missing trie node") || m.contains("historical state") || m.contains("pruned")
}

/// Warning when the node returns no old blocks.
pub const SIN_ARCHIVO: &str = "the node returns no data for old blocks (plan without archive)";

/// The block closest to an instant. It starts from an estimate at the current pace and corrects
/// it by reading headers; if the node keeps no headers that old, it keeps the estimate.
pub async fn bloque_en<P: Provider>(p: &P, t_s: i64) -> Result<u64> {
    let (cabeza, ahora, mut por_bloque) = ritmo(p, 20_000).await?;
    if t_s >= ahora {
        return Ok(cabeza);
    }
    let mut n = cabeza.saturating_sub(((ahora - t_s) as f64 / por_bloque) as u64);
    let (mut ref_n, mut ref_t) = (cabeza, ahora);
    for _ in 0..8 {
        let t = match hora_bloque(p, n).await {
            Ok(t) => t,
            Err(e) => {
                if es_error_de_archivo(&e.to_string()) {
                    info!("{SIN_ARCHIVO}: the start block is estimated at the current pace");
                } else {
                    warn!("cannot read the header of block {n} ({e}): using the estimate");
                }
                break;
            }
        };
        if (t - t_s).abs() <= 120 {
            break;
        }
        if ref_n != n && ref_t != t {
            por_bloque = ((ref_t - t) as f64 / (ref_n as f64 - n as f64)).abs().max(0.05);
        }
        (ref_n, ref_t) = (n, t);
        let salto = ((t_s - t) as f64 / por_bloque) as i64;
        n = (n as i64 + salto).clamp(1, cabeza as i64) as u64;
    }
    Ok(n)
}

/// Result of the event scan: what was found and how far back it could go.
#[derive(Debug, Default)]
pub struct Recorrido {
    pub eventos: Vec<EventoFechado>,
    /// First block with data (the requested one, or later if the node did not return the oldest).
    pub desde: u64,
    pub peticiones: u64,
    /// Blocks per request the node accepted (the requested number, or fewer if it refused).
    pub tramo: u64,
    /// Why the scan did not reach the requested block, if it did not.
    pub cortado: Option<String>,
}

/// Finds, with the latest blocks, how many blocks per request the node accepts, going down from
/// `tramo`: halving until 20, then 10, 5 and 1 (free plans limit the range).
pub async fn tramo_aceptado<P: Provider>(p: &P, f: &Filter, hasta: u64, tramo: u64, peticiones: &AtomicU64) -> Result<u64> {
    let mut t = tramo.max(1);
    loop {
        let x = hasta.saturating_sub(t - 1);
        peticiones.fetch_add(1, Ordering::Relaxed);
        let motivo = match tokio::time::timeout(Duration::from_secs(30), p.get_logs(&f.clone().from_block(x).to_block(hasta))).await {
            Ok(Ok(_)) => return Ok(t),
            Ok(Err(e)) => e.to_string(),
            Err(_) => "no answer in 30 s".to_string(),
        };
        if t == 1 {
            bail!("the node returns no logs even for a single block: {motivo}");
        }
        t = match t {
            21.. => t / 2,
            11..=20 => 10,
            6..=10 => 5,
            _ => 1,
        };
    }
}

pub async fn logs_del_tramo<P: Provider>(p: &P, f: &Filter, a: u64, b: u64, peticiones: &AtomicU64) -> Result<Vec<Log>> {
    let mut pendientes = vec![(a, b)];
    let mut out = Vec::new();
    let mut intentos = 0u32;
    while let Some((x, y)) = pendientes.pop() {
        peticiones.fetch_add(1, Ordering::Relaxed);
        match tokio::time::timeout(Duration::from_secs(30), p.get_logs(&f.clone().from_block(x).to_block(y))).await {
            Ok(Ok(mut l)) => out.append(&mut l),
            fallo => {
                let motivo = match fallo {
                    Ok(Err(e)) => e.to_string(),
                    _ => "no answer in 30 s".to_string(),
                };
                if es_error_de_archivo(&motivo) {
                    bail!("{SIN_ARCHIVO} from block {y}");
                }
                intentos += 1;
                if y > x && intentos <= 12 {
                    // the node does not accept such a wide range: split it in two
                    let medio = x + (y - x) / 2;
                    pendientes.push((medio + 1, y));
                    pendientes.push((x, medio));
                } else {
                    bail!("blocks {x}-{y}: {motivo}");
                }
            }
        }
    }
    Ok(out)
}

/// The switch's events between two blocks, newest first, in chunks of `tramo` blocks and
/// `paralelo` requests at a time. If the node stops answering for old blocks (free plans do not
/// always keep them), it returns what it has up to there.
pub async fn eventos<P: Provider>(p: &P, interruptor: Address, desde: u64, hasta: u64, tramo: u64, paralelo: usize) -> Result<Recorrido> {
    let filtro = Filter::new().address(interruptor);
    let peticiones = AtomicU64::new(0);
    let pedido = tramo.max(1);
    let tramo = tramo_aceptado(p, &filtro, hasta, pedido, &peticiones).await?;
    if tramo < pedido {
        info!("switch: the node only accepts {tramo} blocks per request ({pedido} were asked for)");
    }
    let mut rangos = Vec::new();
    let mut y = hasta;
    loop {
        let x = y.saturating_sub(tramo - 1).max(desde);
        rangos.push((x, y));
        if x <= desde {
            break;
        }
        y = x - 1;
    }
    let total = rangos.len();
    let (mut logs, mut hechos, mut primero, mut cortado) = (Vec::new(), 0usize, hasta + 1, None);
    let inicio = Instant::now();
    let mut aviso = Instant::now();
    {
        let (pr, fr) = (&peticiones, &filtro);
        let mut cola = futures::stream::iter(rangos)
            .map(|(a, b)| async move { (a, logs_del_tramo(p, fr, a, b, pr).await) })
            .buffered(paralelo.max(1));
        while let Some((a, r)) = cola.next().await {
            match r {
                Ok(mut l) => {
                    logs.append(&mut l);
                    primero = a;
                    hechos += 1;
                }
                Err(e) => {
                    cortado = Some(e.to_string());
                    break;
                }
            }
            if aviso.elapsed() >= Duration::from_secs(15) {
                let resto = inicio.elapsed().as_secs_f64() / hechos.max(1) as f64 * (total - hechos) as f64;
                info!("switch: {hechos} of {total} chunks ({:.0} %), {} logs, about {:.0} min left", hechos as f64 / total as f64 * 100.0, logs.len(), resto / 60.0);
                aviso = Instant::now();
            }
        }
    }
    // each block's time: the log's own if the node gives it; otherwise the header's
    let mut horas: HashMap<u64, i64> = HashMap::new();
    let mut out = Vec::new();
    for l in &logs {
        let Some(ev) = decodificar(l) else { continue };
        let Some(bloque) = l.block_number else { continue };
        let t_s = match l.block_timestamp.map(|t| t as i64).or_else(|| horas.get(&bloque).copied()) {
            Some(t) => t,
            None => {
                let t = hora_bloque(p, bloque).await.unwrap_or(0);
                horas.insert(bloque, t);
                t
            }
        };
        out.push(EventoFechado { bloque, indice: l.log_index.unwrap_or(0), t_s, tx: l.transaction_hash, ev });
    }
    out.sort_by_key(|e| (e.bloque, e.indice));
    Ok(Recorrido { eventos: out, desde: primero.min(hasta), peticiones: peticiones.load(Ordering::Relaxed), tramo, cortado })
}

/// A borrower's position in a Moolah market, with what is needed to defend it.
#[derive(Debug, Clone)]
pub struct Posicion {
    pub colateral_token: Address,
    pub prestado: Address,
    pub colateral_simbolo: String,
    pub prestado_simbolo: String,
    pub dec_colateral: u8,
    pub dec_prestado: u8,
    pub colateral: U256,
    pub deuda: U256,
    pub lltv: U256,
    /// The collateral's price in the loan token (1e36 scale), and where it comes from.
    pub precio: Option<U256>,
    pub precio_de: &'static str,
    /// The collateral's USD price from Lista's price oracle (8 decimals), to compare it with a
    /// 24/7 market.
    pub precio_usd: Option<U256>,
    /// Whether the stock is open on the switch (`None` if it could not be read).
    pub abierta: Option<bool>,
    pub oraculo: Address,
    pub es_mercado_de_acciones: bool,
    pub prestamo_minimo: Option<U256>,
    pub broker: Option<Address>,
    pub liquidadores: Option<usize>,
}

pub async fn posicion<P: Provider>(p: &P, d: &Dir, mercado: B256, prestatario: Address) -> Result<Posicion> {
    Ok(posicion_cubierta(p, d, mercado, prestatario, &[]).await?.0)
}

/// How a position was read: how many accounts and markets went in the same calls, and whether the
/// loan was already in the cover.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lectura {
    pub cuentas: usize,
    pub mercados: usize,
    pub en_cubierta: bool,
}

/// A borrower's position, read together with every (market, account) of `cubierta`.
///
/// Reading one loan every minute tells the RPC which loan is being watched. With the radar's list
/// of every bStock market and borrower as cover, the calls are the same whichever loan is the one
/// defended: sorted by market and account, per market its parameters, its state, its accounts'
/// positions, its broker and its liquidators; then, per market, its prices, minimum loan, tokens
/// and switch. With an empty cover the calls are exactly those of a single loan.
pub async fn posicion_cubierta<P: Provider>(
    p: &P,
    d: &Dir,
    mercado: B256,
    prestatario: Address,
    cubierta: &[(B256, Address)],
) -> Result<(Posicion, Lectura)> {
    let en_cubierta = cubierta.contains(&(mercado, prestatario));
    let mut cuentas: Vec<(B256, Address)> = cubierta.to_vec();
    cuentas.push((mercado, prestatario));
    cuentas.sort();
    cuentas.dedup();
    let mut mercados: Vec<B256> = cuentas.iter().map(|(m, _)| *m).collect();
    mercados.dedup();
    let lectura = Lectura { cuentas: cuentas.len(), mercados: mercados.len(), en_cubierta };

    // 1. per market: parameters, state, its accounts' positions, broker and liquidators
    let mut llamadas = Vec::new();
    let mut bloques: Vec<(B256, usize, usize)> = Vec::with_capacity(mercados.len());
    let mut i_posicion = None;
    for m in &mercados {
        let inicio = llamadas.len();
        llamadas.push((d.moolah, enc(IMoolah::idToMarketParamsCall { id: *m })));
        llamadas.push((d.moolah, enc(IMoolah::marketCall { id: *m })));
        for (_, c) in cuentas.iter().filter(|(x, _)| x == m) {
            if *m == mercado && *c == prestatario {
                i_posicion = Some(llamadas.len());
            }
            llamadas.push((d.moolah, enc(IMoolah::positionCall { id: *m, user: *c })));
        }
        llamadas.push((d.moolah, enc(IMoolah::brokersCall { id: *m })));
        llamadas.push((d.moolah, enc(IMoolah::getLiquidationWhitelistCall { id: *m })));
        bloques.push((*m, inicio, llamadas.len()));
    }
    let r = multicall(p, d.multicall, &llamadas).await?;
    let &(_, ini, fin) = bloques.iter().find(|(m, _, _)| *m == mercado).context("the loan's market was not read")?;
    let i_posicion = i_posicion.context("the loan's position was not read")?;
    let mp = dec::<IMoolah::idToMarketParamsCall>(&r[ini]).context("Moolah returns no market parameters")?;
    if mp.collateralToken.is_zero() {
        bail!("market {mercado} does not exist on Moolah");
    }
    let m = dec::<IMoolah::marketCall>(&r[ini + 1]).context("Moolah returns no market state")?;
    let pos = dec::<IMoolah::positionCall>(&r[i_posicion]).context("Moolah returns no position")?;

    // 2. per market that exists: prices, minimum loan, tokens and switch
    let mut llamadas2 = Vec::new();
    let mut i2 = None;
    for &(id, inicio, _) in &bloques {
        let Some(q) = dec::<IMoolah::idToMarketParamsCall>(&r[inicio]).filter(|q| !q.collateralToken.is_zero()) else { continue };
        if id == mercado {
            i2 = Some(llamadas2.len());
        }
        let params = IMoolah::MarketParams {
            loanToken: q.loanToken,
            collateralToken: q.collateralToken,
            oracle: q.oracle,
            irm: q.irm,
            lltv: q.lltv,
        };
        llamadas2.push((d.moolah, enc(IMoolah::getPriceCall { marketParams: params.clone() })));
        llamadas2.push((d.moolah, enc(IMoolah::minLoanCall { marketParams: params })));
        llamadas2.push((d.precios, enc(IStockOracle::peekCall { asset: q.collateralToken })));
        llamadas2.push((d.precios, enc(IStockOracle::peekCall { asset: q.loanToken })));
        llamadas2.push((q.collateralToken, enc(IERC20Meta::decimalsCall {})));
        llamadas2.push((q.loanToken, enc(IERC20Meta::decimalsCall {})));
        llamadas2.push((q.collateralToken, enc(IERC20Meta::symbolCall {})));
        llamadas2.push((q.loanToken, enc(IERC20Meta::symbolCall {})));
        llamadas2.push((d.interruptor, enc(IStockSwitch::isEnabledCall { token: q.collateralToken })));
        llamadas2.push((q.oracle, enc(IStockOracle::stockSwitchCall {})));
    }
    let i2 = i2.context("the loan's market has no parameters")?;
    let todas = multicall(p, d.multicall, &llamadas2).await?;
    let r2 = &todas[i2..i2 + 10];
    let dec_colateral = dec::<IERC20Meta::decimalsCall>(&r2[4]).unwrap_or(18);
    let dec_prestado = dec::<IERC20Meta::decimalsCall>(&r2[5]).unwrap_or(18);
    // with the stock open, Moolah's price; closed, the price oracle's, without the switch
    let (precio, precio_de) = match dec::<IMoolah::getPriceCall>(&r2[0]) {
        Some(x) => (Some(x), "Moolah"),
        None => {
            let directo = match (dec::<IStockOracle::peekCall>(&r2[2]), dec::<IStockOracle::peekCall>(&r2[3])) {
                (Some(c), Some(q)) => defensa::precio_mercado(c, q, dec_colateral, dec_prestado),
                _ => None,
            };
            (directo, "price oracle, Moolah gives no price")
        }
    };
    let x = Posicion {
        colateral_token: mp.collateralToken,
        prestado: mp.loanToken,
        colateral_simbolo: dec::<IERC20Meta::symbolCall>(&r2[6]).unwrap_or_else(|| corta(mp.collateralToken)),
        prestado_simbolo: dec::<IERC20Meta::symbolCall>(&r2[7]).unwrap_or_else(|| corta(mp.loanToken)),
        dec_colateral,
        dec_prestado,
        colateral: U256::from(pos.collateral),
        deuda: defensa::deuda_de(U256::from(pos.borrowShares), U256::from(m.totalBorrowAssets), U256::from(m.totalBorrowShares)),
        lltv: mp.lltv,
        precio,
        precio_de,
        precio_usd: dec::<IStockOracle::peekCall>(&r2[2]).filter(|x| !x.is_zero()),
        abierta: dec::<IStockSwitch::isEnabledCall>(&r2[8]),
        oraculo: mp.oracle,
        es_mercado_de_acciones: dec::<IStockOracle::stockSwitchCall>(&r2[9]).is_some(),
        prestamo_minimo: dec::<IMoolah::minLoanCall>(&r2[1]),
        broker: dec::<IMoolah::brokersCall>(&r[fin - 2]).filter(|a| !a.is_zero()),
        liquidadores: dec::<IMoolah::getLiquidationWhitelistCall>(&r[fin - 1]).map(|v| v.len()),
    };
    Ok((x, lectura))
}

/// The radar's cover list (`shield radar --cover` writes it): every (market, account) it knows in
/// bStock markets. A file that does not exist gives an empty list.
pub fn leer_cubierta(ruta: &std::path::Path) -> Result<Vec<(B256, Address)>> {
    let texto = match std::fs::read_to_string(ruta) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e).with_context(|| format!("cannot read {}", ruta.display())),
    };
    let v: serde_json::Value = serde_json::from_str(&texto).with_context(|| format!("{} is not JSON", ruta.display()))?;
    let mut out = Vec::new();
    for par in v["cuentas"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
        let m = par[0].as_str().and_then(|t| t.parse::<B256>().ok());
        let c = par[1].as_str().and_then(|t| t.parse::<Address>().ok());
        if let (Some(m), Some(c)) = (m, c) {
            out.push((m, c));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloy::primitives::{address, Log as LogPrim};
    use alloy::providers::ProviderBuilder;
    use alloy::sol_types::SolEvent;
    use alloy::transports::mock::Asserter;

    const NVDAB: Address = address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436");

    fn log_de<E: SolEvent>(e: &E, bloque: u64, indice: u64, t_s: u64) -> Log {
        Log {
            inner: LogPrim { address: crate::cadena::STOCK_SWITCH, data: e.encode_log_data() },
            block_number: Some(bloque),
            block_timestamp: Some(t_s),
            log_index: Some(indice),
            ..Default::default()
        }
    }

    #[test]
    fn decodes_switch_events() {
        let g = log_de(&IStockSwitch::GlobalEnabledSet { enabled: false }, 1, 0, 10);
        assert_eq!(decodificar(&g), Some(EventoInt::Global { abierta: false }));
        let a = log_de(&IStockSwitch::StockEnable { token: NVDAB, enabled: true }, 1, 1, 10);
        assert_eq!(decodificar(&a), Some(EventoInt::Accion { token: NVDAB, habilitada: true }));
        let s = log_de(&IStockSwitch::StockSet { token: NVDAB, registered: true }, 1, 2, 10);
        assert_eq!(decodificar(&s), Some(EventoInt::Alta { token: NVDAB, registrada: true }));
        // a log of another kind (no topics) is not a switch event
        assert_eq!(decodificar(&Log::default()), None);
        assert_eq!(corta(NVDAB), "0x02Fc…7436");
    }

    fn res(ok: bool, datos: Vec<u8>) -> IMulticall3::Result {
        IMulticall3::Result { success: ok, returnData: datos.into() }
    }

    #[tokio::test]
    async fn the_snapshot_reads_switch_and_prices_from_one_multicall() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let u = |x: u64| U256::from(x);
        // block, time, global closed; NVDAB: listed, on and priced; the other: unlisted, no price
        let respuestas = vec![
            res(true, IMulticall3::getBlockNumberCall::abi_encode_returns(&u(71_000_123))),
            res(true, IMulticall3::getCurrentBlockTimestampCall::abi_encode_returns(&u(1_797_000_000))),
            res(true, IStockSwitch::globalEnabledCall::abi_encode_returns(&false)),
            res(true, IStockSwitch::registeredCall::abi_encode_returns(&true)),
            res(true, IStockSwitch::enabledCall::abi_encode_returns(&true)),
            res(true, IStockOracle::peekCall::abi_encode_returns(&u(131_42000000))),
            res(true, IStockSwitch::registeredCall::abi_encode_returns(&false)),
            res(true, IStockSwitch::enabledCall::abi_encode_returns(&false)),
            res(false, Vec::new()),
        ];
        let cruda: Bytes = IMulticall3::aggregate3Call::abi_encode_returns(&respuestas).into();
        asserter.push_success(&cruda);
        let otra = address!("5b1910eAaD6450E50f816082Aa078C41F10C292f");
        let f = foto(&p, &Dir::default(), &[("NVDAB".into(), NVDAB), ("TSLAB".into(), otra)]).await.unwrap();
        assert_eq!((f.bloque, f.t_s, f.global), (71_000_123, 1_797_000_000, Some(false)));
        // listed with the global switch closed: closed, but the price oracle still gives a price
        assert_eq!(f.tokens[0].abierta(f.global), Some(false));
        assert_eq!(f.tokens[0].precio_usd(), Some(131.42));
        // unlisted: passes unchecked; no price
        assert_eq!(f.tokens[1].abierta(f.global), Some(true));
        assert_eq!(f.tokens[1].precio, None);
    }

    #[tokio::test]
    async fn checks_contracts_and_flags_an_oracle_pointing_elsewhere() {
        let d = Dir::default();
        let preparar = |interruptor: Address| {
            let asserter = Asserter::new();
            asserter.push_success(&U256::from(56u64)); // eth_chainId
            for _ in 0..5 {
                asserter.push_success(&Bytes::from(vec![0x60, 0x80])); // eth_getCode
            }
            let respuestas = vec![
                res(true, IStockOracle::stockSwitchCall::abi_encode_returns(&interruptor)),
                res(true, IStockOracle::resilientOracleCall::abi_encode_returns(&d.precios)),
                res(true, IMoolah::minLoanValueCall::abi_encode_returns(&U256::from(15_00000000u64))),
                res(true, IMoolah::pausedCall::abi_encode_returns(&false)),
            ];
            let cruda: Bytes = IMulticall3::aggregate3Call::abi_encode_returns(&respuestas).into();
            asserter.push_success(&cruda);
            ProviderBuilder::new().connect_mocked_client(asserter)
        };
        let lineas = comprobar(&preparar(d.interruptor), &d).await.unwrap();
        assert_eq!(lineas.len(), 10);
        assert!(lineas.iter().all(|l| l.bien), "{lineas:?}");
        assert!(lineas.iter().any(|l| l.detalle == "15.00 USD"));
        // the oracle points to another switch: the check flags it
        let lineas = comprobar(&preparar(NVDAB), &d).await.unwrap();
        let mal: Vec<_> = lineas.iter().filter(|l| !l.bien).collect();
        assert_eq!(mal.len(), 1);
        assert_eq!(mal[0].que, "the oracle uses this switch");
    }

    #[tokio::test]
    async fn a_chain_other_than_bsc_fails_the_check() {
        let asserter = Asserter::new();
        asserter.push_success(&U256::from(4663u64));
        for _ in 0..5 {
            asserter.push_success(&Bytes::new()); // no code
        }
        let p = ProviderBuilder::new().connect_mocked_client(asserter);
        let lineas = comprobar(&p, &Dir::default()).await.unwrap();
        // chain and the five contracts without code; it stops before the reads
        assert_eq!(lineas.len(), 6);
        assert!(lineas.iter().all(|l| !l.bien));
    }

    #[tokio::test]
    async fn a_closed_stock_position_uses_the_price_oracle() {
        let d = Dir::default();
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let usdt = address!("55d398326f99059fF775485246999027B3197955");
        let e18 = |x: u64| U256::from(x) * defensa::WAD;
        let lltv = defensa::WAD * U256::from(70u64) / U256::from(100u64);
        let params = IMoolah::idToMarketParamsReturn { loanToken: usdt, collateralToken: NVDAB, oracle: d.oraculo, irm: Address::ZERO, lltv };
        let mercado = IMoolah::marketReturn {
            totalSupplyAssets: 2_000_000,
            totalSupplyShares: 2_000_000_000_000,
            // 1,000,000 assets and 1e12 shares: 1e6 shares per asset
            totalBorrowAssets: 1_000_000,
            totalBorrowShares: 1_000_000_000_000,
            lastUpdate: 1,
            fee: 0,
        };
        let pos = IMoolah::positionReturn { supplyShares: U256::ZERO, borrowShares: 500_000_000_000, collateral: 1_000 };
        let primera = vec![
            res(true, IMoolah::idToMarketParamsCall::abi_encode_returns(&params)),
            res(true, IMoolah::marketCall::abi_encode_returns(&mercado)),
            res(true, IMoolah::positionCall::abi_encode_returns(&pos)),
            res(true, IMoolah::brokersCall::abi_encode_returns(&Address::ZERO)),
            res(true, IMoolah::getLiquidationWhitelistCall::abi_encode_returns(&vec![d.moolah])),
        ];
        let segunda = vec![
            res(false, Vec::new()), // getPrice reverts: the stock is closed
            res(true, IMoolah::minLoanCall::abi_encode_returns(&e18(15))),
            res(true, IStockOracle::peekCall::abi_encode_returns(&U256::from(145_00000000u64))),
            res(true, IStockOracle::peekCall::abi_encode_returns(&U256::from(1_00000000u64))),
            res(true, IERC20Meta::decimalsCall::abi_encode_returns(&18u8)),
            res(true, IERC20Meta::decimalsCall::abi_encode_returns(&18u8)),
            res(true, IERC20Meta::symbolCall::abi_encode_returns(&"NVDAB".to_string())),
            res(true, IERC20Meta::symbolCall::abi_encode_returns(&"USDT".to_string())),
            res(true, IStockSwitch::isEnabledCall::abi_encode_returns(&false)),
            res(true, IStockOracle::stockSwitchCall::abi_encode_returns(&d.interruptor)),
        ];
        for r in [primera, segunda] {
            let cruda: Bytes = IMulticall3::aggregate3Call::abi_encode_returns(&r).into();
            asserter.push_success(&cruda);
        }
        let x = posicion(&p, &d, B256::repeat_byte(7), NVDAB).await.unwrap();
        assert_eq!((x.colateral_simbolo.as_str(), x.prestado_simbolo.as_str()), ("NVDAB", "USDT"));
        assert_eq!(x.abierta, Some(false));
        assert!(x.es_mercado_de_acciones);
        assert_eq!(x.precio_de, "price oracle, Moolah gives no price");
        // 145 USD per share with 18 decimals in both tokens: 145e36
        assert_eq!(x.precio, defensa::precio_mercado(U256::from(145_00000000u64), U256::from(1_00000000u64), 18, 18));
        // 5e11 of 1e12 shares (+1e6 virtual) over 1,000,001 assets: 500,000, rounded up
        assert_eq!(x.deuda, U256::from(500_000u64));
        assert_eq!((x.broker, x.liquidadores, x.prestamo_minimo), (None, Some(1), Some(e18(15))));
        assert_eq!(x.lltv, lltv);
    }

    /// A loan read inside the radar's cover: every market's block and every account's position go in
    /// the same calls, sorted, and the loan's own numbers come out of its place among them.
    #[tokio::test]
    async fn a_position_read_inside_the_cover_comes_out_of_its_place() {
        let d = Dir::default();
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let usdt = address!("55d398326f99059fF775485246999027B3197955");
        let e18 = |x: u64| U256::from(x) * defensa::WAD;
        let lltv = defensa::WAD * U256::from(70u64) / U256::from(100u64);
        // a market that does not exist sorts first; the loan's market has two accounts: the loan's
        // borrower (NVDAB's address, 0x02...) and another one (0xff...), in that order
        let (m3, m7) = (B256::repeat_byte(3), B256::repeat_byte(7));
        let a = address!("1111111111111111111111111111111111111111");
        let b = address!("ffffffffffffffffffffffffffffffffffffffff");
        let respuestas = || {
            let params = IMoolah::idToMarketParamsReturn { loanToken: usdt, collateralToken: NVDAB, oracle: d.oraculo, irm: Address::ZERO, lltv };
            let estado = IMoolah::marketReturn {
                totalSupplyAssets: 2_000_000,
                totalSupplyShares: 2_000_000_000_000,
                totalBorrowAssets: 1_000_000,
                totalBorrowShares: 1_000_000_000_000,
                lastUpdate: 1,
                fee: 0,
            };
            let suya = IMoolah::positionReturn { supplyShares: U256::ZERO, borrowShares: 500_000_000_000, collateral: 1_000 };
            let otra = IMoolah::positionReturn { supplyShares: U256::ZERO, borrowShares: 9_000_000_000, collateral: 77 };
            let primera = vec![
                // market 3: parameters, state, account a's position, broker, liquidators: all fail
                res(false, Vec::new()),
                res(false, Vec::new()),
                res(false, Vec::new()),
                res(false, Vec::new()),
                res(false, Vec::new()),
                // market 7: the loan's
                res(true, IMoolah::idToMarketParamsCall::abi_encode_returns(&params)),
                res(true, IMoolah::marketCall::abi_encode_returns(&estado)),
                res(true, IMoolah::positionCall::abi_encode_returns(&suya)),
                res(true, IMoolah::positionCall::abi_encode_returns(&otra)),
                res(true, IMoolah::brokersCall::abi_encode_returns(&Address::ZERO)),
                res(true, IMoolah::getLiquidationWhitelistCall::abi_encode_returns(&vec![d.moolah])),
            ];
            // only market 7 exists, so only its ten calls follow
            let segunda = vec![
                res(false, Vec::new()),
                res(true, IMoolah::minLoanCall::abi_encode_returns(&e18(15))),
                res(true, IStockOracle::peekCall::abi_encode_returns(&U256::from(145_00000000u64))),
                res(true, IStockOracle::peekCall::abi_encode_returns(&U256::from(1_00000000u64))),
                res(true, IERC20Meta::decimalsCall::abi_encode_returns(&18u8)),
                res(true, IERC20Meta::decimalsCall::abi_encode_returns(&18u8)),
                res(true, IERC20Meta::symbolCall::abi_encode_returns(&"NVDAB".to_string())),
                res(true, IERC20Meta::symbolCall::abi_encode_returns(&"USDT".to_string())),
                res(true, IStockSwitch::isEnabledCall::abi_encode_returns(&false)),
                res(true, IStockOracle::stockSwitchCall::abi_encode_returns(&d.interruptor)),
            ];
            [primera, segunda]
        };
        for r in respuestas() {
            let cruda: Bytes = IMulticall3::aggregate3Call::abi_encode_returns(&r).into();
            asserter.push_success(&cruda);
        }
        // the radar has not seen this borrower: it is read with the others, but it is not in the cover
        let (x, leida) = posicion_cubierta(&p, &d, m7, NVDAB, &[(m7, b), (m3, a)]).await.unwrap();
        assert_eq!(leida, Lectura { cuentas: 3, mercados: 2, en_cubierta: false });
        assert_eq!(x.colateral, U256::from(1_000u64), "the loan's own position, not the other account's");
        assert_eq!(x.deuda, U256::from(500_000u64));
        assert_eq!((x.colateral_simbolo.as_str(), x.prestado_simbolo.as_str()), ("NVDAB", "USDT"));
        assert_eq!((x.broker, x.liquidadores, x.prestamo_minimo), (None, Some(1), Some(e18(15))));
        // once the radar knows it, the same calls, and the loan is one of the cover's accounts
        for r in respuestas() {
            let cruda: Bytes = IMulticall3::aggregate3Call::abi_encode_returns(&r).into();
            asserter.push_success(&cruda);
        }
        let (y, leida) = posicion_cubierta(&p, &d, m7, NVDAB, &[(m3, a), (m7, NVDAB), (m7, b)]).await.unwrap();
        assert_eq!(leida, Lectura { cuentas: 3, mercados: 2, en_cubierta: true });
        assert_eq!((y.colateral, y.deuda), (x.colateral, x.deuda));
    }

    #[test]
    fn reads_the_radar_cover_list() {
        let ruta = std::env::temp_dir().join(format!("shield_cubierta_{}.json", std::process::id()));
        let _ = std::fs::remove_file(&ruta);
        assert!(leer_cubierta(&ruta).unwrap().is_empty(), "no file, no cover");
        let m = B256::repeat_byte(7);
        std::fs::write(&ruta, format!(r#"{{"formato":1,"cuentas":[["{m}","{NVDAB}"],["no","0x00"],["{m}"]]}}"#)).unwrap();
        assert_eq!(leer_cubierta(&ruta).unwrap(), vec![(m, NVDAB)], "pairs that do not parse are skipped");
        std::fs::write(&ruta, "not json").unwrap();
        assert!(leer_cubierta(&ruta).is_err());
        let _ = std::fs::remove_file(&ruta);
    }

    #[tokio::test]
    async fn finds_the_block_at_a_time() {
        use alloy::rpc::types::Block;
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        // a chain at 0.75 s per block; head at block 71,000,000 at time 1,797,000,000
        let (cabeza, ahora) = (71_000_000u64, 1_797_000_000u64);
        let bloque = |n: u64| {
            let mut b = Block::<alloy::rpc::types::Transaction>::default();
            b.header.inner.number = n;
            b.header.inner.timestamp = ahora - (cabeza - n) * 3 / 4;
            b
        };
        // one day back: 115,200 blocks
        let objetivo = cabeza - 115_200;
        asserter.push_success(&U256::from(cabeza)); // eth_blockNumber
        asserter.push_success(&bloque(cabeza));
        asserter.push_success(&bloque(cabeza - 20_000));
        asserter.push_success(&bloque(objetivo));
        let n = bloque_en(&p, ahora as i64 - 86_400).await.unwrap();
        assert_eq!(n, objetivo);
        // a future instant is the head
        asserter.push_success(&U256::from(cabeza));
        asserter.push_success(&bloque(cabeza));
        asserter.push_success(&bloque(cabeza - 20_000));
        assert_eq!(bloque_en(&p, ahora as i64 + 10).await.unwrap(), cabeza);
    }

    #[tokio::test]
    async fn scans_events_newest_first() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        // three chunks of 100 blocks: 1200-1299, 1100-1199 and 1000-1099
        let reabre = log_de(&IStockSwitch::GlobalEnabledSet { enabled: true }, 1250, 3, 5_000);
        let cierra = log_de(&IStockSwitch::GlobalEnabledSet { enabled: false }, 1010, 0, 1_000);
        let accion = log_de(&IStockSwitch::StockEnable { token: NVDAB, enabled: false }, 1010, 1, 1_000);
        asserter.push_success(&Vec::<Log>::new()); // the chunk-size probe
        asserter.push_success(&vec![reabre]);
        asserter.push_success(&Vec::<Log>::new());
        asserter.push_success(&vec![accion, cierra]);
        let r = eventos(&p, crate::cadena::STOCK_SWITCH, 1000, 1299, 100, 1).await.unwrap();
        assert_eq!((r.desde, r.peticiones, r.tramo, r.cortado.is_none()), (1000, 4, 100, true));
        // they come out sorted by block and index, even if they arrive reversed
        let evs: Vec<_> = r.eventos.iter().map(|e| (e.bloque, e.t_s, e.ev)).collect();
        assert_eq!(
            evs,
            vec![
                (1010, 1_000, EventoInt::Global { abierta: false }),
                (1010, 1_000, EventoInt::Accion { token: NVDAB, habilitada: false }),
                (1250, 5_000, EventoInt::Global { abierta: true }),
            ]
        );
    }

    const ARCHIVO: &str = "Archive, Debug and Trace requests are not available on your current plan.";

    #[test]
    fn recognizes_archive_errors() {
        assert!(es_error_de_archivo(&format!("HTTP error 403 with body: {{\"code\":-32002,\"message\":\"{ARCHIVO}\"}}")));
        assert!(es_error_de_archivo("missing trie node 0xabc (path )"));
        assert!(!es_error_de_archivo("block range limit exceeded"));
        assert!(!es_error_de_archivo("no answer in 30 s"));
    }

    #[tokio::test]
    async fn without_archive_it_measures_pace_on_recent_blocks() {
        use alloy::rpc::types::Block;
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let (cabeza, ahora) = (140_013_070u64, 1_797_000_000u64);
        let bloque = |n: u64, t: u64| {
            let mut b = Block::<alloy::rpc::types::Transaction>::default();
            b.header.inner.number = n;
            b.header.inner.timestamp = t;
            b
        };
        asserter.push_success(&U256::from(cabeza));
        asserter.push_success(&bloque(cabeza, ahora));
        asserter.push_failure_msg(ARCHIVO); // 2,000 blocks back: not returned
        asserter.push_success(&bloque(cabeza - 100, ahora - 45)); // 100 back: 0.45 s per block
        let (n, t, por_bloque) = ritmo(&p, 2000).await.unwrap();
        assert_eq!((n, t as u64), (cabeza, ahora));
        assert!((por_bloque - 0.45).abs() < 1e-9);
        // and if neither 100 nor 20 are there, the error comes through
        asserter.push_success(&U256::from(cabeza));
        asserter.push_success(&bloque(cabeza, ahora));
        for _ in 0..3 {
            asserter.push_failure_msg(ARCHIVO);
        }
        assert!(ritmo(&p, 2000).await.is_err());
    }

    #[tokio::test]
    async fn without_archive_the_scan_stops_without_splitting() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let reciente = log_de(&IStockSwitch::GlobalEnabledSet { enabled: true }, 1250, 0, 5_000);
        asserter.push_success(&Vec::<Log>::new()); // the chunk-size probe
        asserter.push_success(&vec![reciente]); // 1200-1299
        asserter.push_failure_msg(ARCHIVO); // 1100-1199: plan without archive
        let r = eventos(&p, crate::cadena::STOCK_SWITCH, 1000, 1299, 100, 1).await.unwrap();
        // three requests, not twelve: an archive error is not split
        assert_eq!((r.peticiones, r.desde, r.eventos.len()), (3, 1200, 1));
        assert!(r.cortado.unwrap().starts_with(SIN_ARCHIVO));
    }

    #[tokio::test]
    async fn shrinks_the_chunk_if_the_node_refuses_wide_ranges() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        // like Alchemy's free plan: refuses 100, 50, 25 and 12 blocks and accepts 10
        for _ in 0..4 {
            asserter.push_failure_msg("block range limit exceeded");
        }
        asserter.push_success(&Vec::<Log>::new());
        // 20 blocks in two chunks of 10
        asserter.push_success(&Vec::<Log>::new());
        asserter.push_success(&Vec::<Log>::new());
        let r = eventos(&p, crate::cadena::STOCK_SWITCH, 1000, 1019, 100, 1).await.unwrap();
        assert_eq!((r.tramo, r.peticiones, r.desde, r.cortado.is_none()), (10, 7, 1000, true));
    }

    #[tokio::test]
    async fn if_the_node_lacks_old_blocks_it_returns_what_it_has() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let reabre = log_de(&IStockSwitch::GlobalEnabledSet { enabled: true }, 1001, 0, 5_000);
        // one-block chunks: 1001 answers and 1000 fails (it cannot be split further)
        asserter.push_success(&Vec::<Log>::new()); // the chunk-size probe
        asserter.push_success(&vec![reabre]);
        asserter.push_failure_msg("archive data is not available on this plan");
        let r = eventos(&p, crate::cadena::STOCK_SWITCH, 1000, 1001, 1, 1).await.unwrap();
        assert_eq!(r.eventos.len(), 1);
        assert_eq!(r.desde, 1001);
        assert_eq!(r.cortado.unwrap(), format!("{SIN_ARCHIVO} from block 1000"));
    }
}
