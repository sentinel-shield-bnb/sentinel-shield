//! Lecturas de BNB Smart Chain: comprobacion de los contratos, foto del interruptor y de los
//! precios, eventos del interruptor y posicion de un prestatario. Solo `eth_call` y `eth_getLogs`.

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

/// Llamadas en un solo `eth_call` con Multicall3, permitiendo fallos individuales.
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

/// Una linea de la comprobacion: que se mira, si esta bien y el detalle.
#[derive(Debug, Clone)]
pub struct Linea {
    pub que: String,
    pub bien: bool,
    pub detalle: String,
}

/// Comprueba que las direcciones son las de Lista en BSC: cadena 56, codigo en cada contrato y
/// que el oraculo de acciones apunta a este interruptor y a este oraculo de precios.
pub async fn comprobar<P: Provider>(p: &P, d: &Dir) -> Result<Vec<Linea>> {
    let mut out = Vec::new();
    let cadena = p.get_chain_id().await.context("el RPC no responde a eth_chainId")?;
    out.push(Linea { que: "cadena".into(), bien: cadena == CHAIN_ID, detalle: format!("{cadena} (se espera {CHAIN_ID})") });
    for (nombre, dir) in [
        ("Moolah", d.moolah),
        ("StockOracle", d.oraculo),
        ("StockOracleSwitch", d.interruptor),
        ("oraculo de precios", d.precios),
        ("Multicall3", d.multicall),
    ] {
        let codigo = p.get_code_at(dir).await.with_context(|| format!("no puedo leer el codigo de {nombre}"))?;
        out.push(Linea { que: format!("codigo de {nombre}"), bien: !codigo.is_empty(), detalle: format!("{dir} ({} bytes)", codigo.len()) });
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
        que: "el oraculo usa este interruptor".into(),
        bien: interruptor == Some(d.interruptor),
        detalle: interruptor.map(|a| a.to_string()).unwrap_or_else(|| "sin respuesta".into()),
    });
    let precios = dec::<IStockOracle::resilientOracleCall>(&r[1]);
    out.push(Linea {
        que: "el oraculo usa este oraculo de precios".into(),
        bien: precios == Some(d.precios),
        detalle: precios.map(|a| a.to_string()).unwrap_or_else(|| "sin respuesta".into()),
    });
    let minimo = dec::<IMoolah::minLoanValueCall>(&r[2]);
    out.push(Linea {
        que: "prestamo minimo de Moolah".into(),
        bien: minimo.is_some(),
        detalle: minimo
            .map(|m| format!("{:.2} USD", defensa::a_f64(m, crate::cadena::DECIMALES_PRECIO)))
            .unwrap_or_else(|| "sin respuesta".into()),
    });
    let pausado = dec::<IMoolah::pausedCall>(&r[3]);
    out.push(Linea {
        que: "Moolah sin pausar".into(),
        bien: pausado == Some(false),
        detalle: match pausado {
            Some(true) => "PAUSADO".into(),
            Some(false) => "en marcha".into(),
            None => "sin respuesta".into(),
        },
    });
    Ok(out)
}

/// Estado de una accion en una foto.
#[derive(Debug, Clone)]
pub struct EstadoToken {
    pub simbolo: String,
    pub token: Address,
    pub registrada: Option<bool>,
    pub habilitada: Option<bool>,
    /// Precio del oraculo de precios (8 decimales), leido sin pasar por el interruptor: sigue
    /// respondiendo con la accion cerrada si el feed sigue dando precio.
    pub precio: Option<U256>,
}

impl EstadoToken {
    /// Abierta: se puede pedir prestado, retirar colateral y liquidar. Una accion sin dar de
    /// alta pasa sin control; una dada de alta necesita el interruptor global y el suyo.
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

/// Foto del interruptor y de los precios en un mismo bloque (un solo `eth_call`).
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
    let bloque = dec::<IMulticall3::getBlockNumberCall>(&r[0]).context("Multicall3 no da el numero de bloque")?;
    let t_s = dec::<IMulticall3::getCurrentBlockTimestampCall>(&r[1]).context("Multicall3 no da la hora del bloque")?;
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

/// Simbolo de cada token (la direccion abreviada si no responde).
pub async fn simbolos<P: Provider>(p: &P, d: &Dir, tokens: &[Address]) -> Result<Vec<String>> {
    let calls: Vec<_> = tokens.iter().map(|t| (*t, enc(IERC20Meta::symbolCall {}))).collect();
    let r = multicall(p, d.multicall, &calls).await?;
    Ok(tokens
        .iter()
        .zip(&r)
        .map(|(t, x)| dec::<IERC20Meta::symbolCall>(x).filter(|s| !s.is_empty()).unwrap_or_else(|| corta(*t)))
        .collect())
}

/// Una direccion abreviada: "0x02Fc…7436".
pub fn corta(a: Address) -> String {
    let s = a.to_string();
    format!("{}…{}", &s[..6], &s[s.len() - 4..])
}

/// Un evento del interruptor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventoInt {
    /// Interruptor global (el horario de mercado): abierto o cerrado.
    Global { abierta: bool },
    /// Interruptor de una accion.
    Accion { token: Address, habilitada: bool },
    /// Alta o baja de una accion en el control de horario.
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

/// Decodifica un log del interruptor; `None` si es de otro tipo (cambios de rol, mejoras).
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

/// Hora de un bloque (segundos UTC).
pub async fn hora_bloque<P: Provider>(p: &P, bloque: u64) -> Result<i64> {
    let b = p.get_block_by_number(bloque.into()).await?.with_context(|| format!("el nodo no tiene el bloque {bloque}"))?;
    Ok(b.header.timestamp as i64)
}

/// Numero y hora del ultimo bloque, y segundos por bloque medidos en los ultimos `ventana` bloques.
///
/// Los planes sin archivo (como el Developer de Chainstack) no dan cabeceras de bloques
/// antiguos: si la ventana pedida falla, se mide con los ultimos 100 bloques y, si tampoco,
/// con los ultimos 20.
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
    Err(ultimo_error.unwrap_or_else(|| anyhow::anyhow!("sin ventana para medir el ritmo")))
}

/// Ventanas de reserva para medir el ritmo cuando el nodo no da bloques antiguos.
const VENTANAS_RECIENTES: [u64; 2] = [100, 20];

/// true si el error es de un nodo sin datos de archivo (bloques o estado antiguos).
pub fn es_error_de_archivo(msg: &str) -> bool {
    let m = msg.to_lowercase();
    m.contains("archive") || m.contains("missing trie node") || m.contains("historical state") || m.contains("pruned")
}

/// Aviso cuando el nodo no da bloques antiguos.
pub const SIN_ARCHIVO: &str = "el nodo no da datos de bloques antiguos (plan sin archivo)";

/// Bloque mas cercano a un instante. Parte de una estimacion con el ritmo actual y la corrige
/// leyendo cabeceras; si el nodo no guarda cabeceras tan antiguas, se queda con la estimacion.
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
                    info!("{SIN_ARCHIVO}: el bloque de inicio se estima con el ritmo actual");
                } else {
                    warn!("no puedo leer la cabecera del bloque {n} ({e}): uso la estimacion");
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

/// Resultado del recorrido de eventos: lo encontrado y hasta donde se pudo llegar hacia atras.
#[derive(Debug, Default)]
pub struct Recorrido {
    pub eventos: Vec<EventoFechado>,
    /// Primer bloque del que hay datos (el pedido, o posterior si el nodo no dio los mas viejos).
    pub desde: u64,
    pub peticiones: u64,
    /// Bloques por peticion que acepto el nodo (el pedido, o menos si lo rechazo).
    pub tramo: u64,
    /// Motivo por el que no se llego hasta el bloque pedido, si paso.
    pub cortado: Option<String>,
}

/// Prueba con los bloques mas recientes cuantos bloques por peticion acepta el nodo, bajando
/// desde `tramo`: mitades hasta 20 y luego 10, 5 y 1 (los planes gratuitos limitan el rango).
async fn tramo_aceptado<P: Provider>(p: &P, f: &Filter, hasta: u64, tramo: u64, peticiones: &AtomicU64) -> Result<u64> {
    let mut t = tramo.max(1);
    loop {
        let x = hasta.saturating_sub(t - 1);
        peticiones.fetch_add(1, Ordering::Relaxed);
        let motivo = match tokio::time::timeout(Duration::from_secs(30), p.get_logs(&f.clone().from_block(x).to_block(hasta))).await {
            Ok(Ok(_)) => return Ok(t),
            Ok(Err(e)) => e.to_string(),
            Err(_) => "sin respuesta en 30 s".to_string(),
        };
        if t == 1 {
            bail!("el nodo no devuelve logs ni de un solo bloque: {motivo}");
        }
        t = match t {
            21.. => t / 2,
            11..=20 => 10,
            6..=10 => 5,
            _ => 1,
        };
    }
}

async fn logs_del_tramo<P: Provider>(p: &P, f: &Filter, a: u64, b: u64, peticiones: &AtomicU64) -> Result<Vec<Log>> {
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
                    _ => "sin respuesta en 30 s".to_string(),
                };
                if es_error_de_archivo(&motivo) {
                    bail!("{SIN_ARCHIVO} desde el bloque {y}");
                }
                intentos += 1;
                if y > x && intentos <= 12 {
                    // el nodo no acepta un rango tan ancho: se parte en dos
                    let medio = x + (y - x) / 2;
                    pendientes.push((medio + 1, y));
                    pendientes.push((x, medio));
                } else {
                    bail!("bloques {x}-{y}: {motivo}");
                }
            }
        }
    }
    Ok(out)
}

/// Eventos del interruptor entre dos bloques, del mas reciente al mas antiguo, en tramos de
/// `tramo` bloques y `paralelo` peticiones a la vez. Si el nodo deja de responder en los bloques
/// viejos (los planes gratuitos no siempre los guardan), devuelve lo que haya hasta ahi.
pub async fn eventos<P: Provider>(p: &P, interruptor: Address, desde: u64, hasta: u64, tramo: u64, paralelo: usize) -> Result<Recorrido> {
    let filtro = Filter::new().address(interruptor);
    let peticiones = AtomicU64::new(0);
    let pedido = tramo.max(1);
    let tramo = tramo_aceptado(p, &filtro, hasta, pedido, &peticiones).await?;
    if tramo < pedido {
        info!("interruptor: el nodo solo acepta {tramo} bloques por peticion (se pidieron {pedido})");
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
                info!("interruptor: {hechos} de {total} tramos ({:.0} %), {} logs, quedan unos {:.0} min", hechos as f64 / total as f64 * 100.0, logs.len(), resto / 60.0);
                aviso = Instant::now();
            }
        }
    }
    // hora de cada bloque: la del propio log si el nodo la da; si no, la cabecera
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

/// Posicion de un prestatario en un mercado de Moolah, con lo necesario para defenderla.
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
    /// Precio del colateral en el token prestado (escala 1e36), y de donde sale.
    pub precio: Option<U256>,
    pub precio_de: &'static str,
    /// La accion esta abierta en el interruptor (`None` si no se pudo leer).
    pub abierta: Option<bool>,
    pub oraculo: Address,
    pub es_mercado_de_acciones: bool,
    pub prestamo_minimo: Option<U256>,
    pub broker: Option<Address>,
    pub liquidadores: Option<usize>,
}

pub async fn posicion<P: Provider>(p: &P, d: &Dir, mercado: B256, prestatario: Address) -> Result<Posicion> {
    let r = multicall(
        p,
        d.multicall,
        &[
            (d.moolah, enc(IMoolah::idToMarketParamsCall { id: mercado })),
            (d.moolah, enc(IMoolah::marketCall { id: mercado })),
            (d.moolah, enc(IMoolah::positionCall { id: mercado, user: prestatario })),
            (d.moolah, enc(IMoolah::brokersCall { id: mercado })),
            (d.moolah, enc(IMoolah::getLiquidationWhitelistCall { id: mercado })),
        ],
    )
    .await?;
    let mp = dec::<IMoolah::idToMarketParamsCall>(&r[0]).context("Moolah no devuelve los parametros del mercado")?;
    if mp.collateralToken.is_zero() {
        bail!("el mercado {mercado} no existe en Moolah");
    }
    let m = dec::<IMoolah::marketCall>(&r[1]).context("Moolah no devuelve el estado del mercado")?;
    let pos = dec::<IMoolah::positionCall>(&r[2]).context("Moolah no devuelve la posicion")?;
    let params = IMoolah::MarketParams {
        loanToken: mp.loanToken,
        collateralToken: mp.collateralToken,
        oracle: mp.oracle,
        irm: mp.irm,
        lltv: mp.lltv,
    };
    let r2 = multicall(
        p,
        d.multicall,
        &[
            (d.moolah, enc(IMoolah::getPriceCall { marketParams: params.clone() })),
            (d.moolah, enc(IMoolah::minLoanCall { marketParams: params })),
            (d.precios, enc(IStockOracle::peekCall { asset: mp.collateralToken })),
            (d.precios, enc(IStockOracle::peekCall { asset: mp.loanToken })),
            (mp.collateralToken, enc(IERC20Meta::decimalsCall {})),
            (mp.loanToken, enc(IERC20Meta::decimalsCall {})),
            (mp.collateralToken, enc(IERC20Meta::symbolCall {})),
            (mp.loanToken, enc(IERC20Meta::symbolCall {})),
            (d.interruptor, enc(IStockSwitch::isEnabledCall { token: mp.collateralToken })),
            (mp.oracle, enc(IStockOracle::stockSwitchCall {})),
        ],
    )
    .await?;
    let dec_colateral = dec::<IERC20Meta::decimalsCall>(&r2[4]).unwrap_or(18);
    let dec_prestado = dec::<IERC20Meta::decimalsCall>(&r2[5]).unwrap_or(18);
    // con la accion abierta, el precio de Moolah; cerrada, el del oraculo de precios sin el interruptor
    let (precio, precio_de) = match dec::<IMoolah::getPriceCall>(&r2[0]) {
        Some(x) => (Some(x), "Moolah"),
        None => {
            let directo = match (dec::<IStockOracle::peekCall>(&r2[2]), dec::<IStockOracle::peekCall>(&r2[3])) {
                (Some(c), Some(q)) => defensa::precio_mercado(c, q, dec_colateral, dec_prestado),
                _ => None,
            };
            (directo, "oraculo de precios, con Moolah sin dar precio")
        }
    };
    Ok(Posicion {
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
        abierta: dec::<IStockSwitch::isEnabledCall>(&r2[8]),
        oraculo: mp.oracle,
        es_mercado_de_acciones: dec::<IStockOracle::stockSwitchCall>(&r2[9]).is_some(),
        prestamo_minimo: dec::<IMoolah::minLoanCall>(&r2[1]),
        broker: dec::<IMoolah::brokersCall>(&r[3]).filter(|a| !a.is_zero()),
        liquidadores: dec::<IMoolah::getLiquidationWhitelistCall>(&r[4]).map(|v| v.len()),
    })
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
    fn decodifica_los_eventos_del_interruptor() {
        let g = log_de(&IStockSwitch::GlobalEnabledSet { enabled: false }, 1, 0, 10);
        assert_eq!(decodificar(&g), Some(EventoInt::Global { abierta: false }));
        let a = log_de(&IStockSwitch::StockEnable { token: NVDAB, enabled: true }, 1, 1, 10);
        assert_eq!(decodificar(&a), Some(EventoInt::Accion { token: NVDAB, habilitada: true }));
        let s = log_de(&IStockSwitch::StockSet { token: NVDAB, registered: true }, 1, 2, 10);
        assert_eq!(decodificar(&s), Some(EventoInt::Alta { token: NVDAB, registrada: true }));
        // un log de otro tipo (sin topics) no es un evento del interruptor
        assert_eq!(decodificar(&Log::default()), None);
        assert_eq!(corta(NVDAB), "0x02Fc…7436");
    }

    fn res(ok: bool, datos: Vec<u8>) -> IMulticall3::Result {
        IMulticall3::Result { success: ok, returnData: datos.into() }
    }

    #[tokio::test]
    async fn la_foto_lee_el_interruptor_y_los_precios_de_un_multicall() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let u = |x: u64| U256::from(x);
        // bloque, hora, global cerrado; NVDAB: alta, encendida y con precio; la otra: sin alta y sin precio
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
        // dada de alta y con el global cerrado: cerrada, pero el oraculo de precios sigue dando precio
        assert_eq!(f.tokens[0].abierta(f.global), Some(false));
        assert_eq!(f.tokens[0].precio_usd(), Some(131.42));
        // sin alta: pasa sin control; sin precio
        assert_eq!(f.tokens[1].abierta(f.global), Some(true));
        assert_eq!(f.tokens[1].precio, None);
    }

    #[tokio::test]
    async fn comprueba_los_contratos_y_detecta_un_oraculo_que_apunta_a_otro_interruptor() {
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
        // el oraculo apunta a otro interruptor: la comprobacion lo marca
        let lineas = comprobar(&preparar(NVDAB), &d).await.unwrap();
        let mal: Vec<_> = lineas.iter().filter(|l| !l.bien).collect();
        assert_eq!(mal.len(), 1);
        assert_eq!(mal[0].que, "el oraculo usa este interruptor");
    }

    #[tokio::test]
    async fn una_cadena_que_no_es_bsc_no_pasa_la_comprobacion() {
        let asserter = Asserter::new();
        asserter.push_success(&U256::from(4663u64));
        for _ in 0..5 {
            asserter.push_success(&Bytes::new()); // sin codigo
        }
        let p = ProviderBuilder::new().connect_mocked_client(asserter);
        let lineas = comprobar(&p, &Dir::default()).await.unwrap();
        // cadena y los cinco contratos sin codigo; no sigue con las lecturas
        assert_eq!(lineas.len(), 6);
        assert!(lineas.iter().all(|l| !l.bien));
    }

    #[tokio::test]
    async fn posicion_con_la_accion_cerrada_usa_el_oraculo_de_precios() {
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
            // 1.000.000 de activos y 1e12 participaciones: 1e6 participaciones por activo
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
            res(false, Vec::new()), // getPrice revierte: la accion esta cerrada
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
        assert_eq!(x.precio_de, "oraculo de precios, con Moolah sin dar precio");
        // 145 USD por accion con 18 decimales en los dos tokens: 145e36
        assert_eq!(x.precio, defensa::precio_mercado(U256::from(145_00000000u64), U256::from(1_00000000u64), 18, 18));
        // 5e11 participaciones de 1e12 (+1e6 virtuales) sobre 1.000.001 activos: 500.000, hacia arriba
        assert_eq!(x.deuda, U256::from(500_000u64));
        assert_eq!((x.broker, x.liquidadores, x.prestamo_minimo), (None, Some(1), Some(e18(15))));
        assert_eq!(x.lltv, lltv);
    }

    #[tokio::test]
    async fn encuentra_el_bloque_de_una_hora() {
        use alloy::rpc::types::Block;
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        // cadena a 0,75 s por bloque; cabeza en el bloque 71.000.000 a la hora 1.797.000.000
        let (cabeza, ahora) = (71_000_000u64, 1_797_000_000u64);
        let bloque = |n: u64| {
            let mut b = Block::<alloy::rpc::types::Transaction>::default();
            b.header.inner.number = n;
            b.header.inner.timestamp = ahora - (cabeza - n) * 3 / 4;
            b
        };
        // un dia atras: 115.200 bloques
        let objetivo = cabeza - 115_200;
        asserter.push_success(&U256::from(cabeza)); // eth_blockNumber
        asserter.push_success(&bloque(cabeza));
        asserter.push_success(&bloque(cabeza - 20_000));
        asserter.push_success(&bloque(objetivo));
        let n = bloque_en(&p, ahora as i64 - 86_400).await.unwrap();
        assert_eq!(n, objetivo);
        // un instante futuro es la cabeza
        asserter.push_success(&U256::from(cabeza));
        asserter.push_success(&bloque(cabeza));
        asserter.push_success(&bloque(cabeza - 20_000));
        assert_eq!(bloque_en(&p, ahora as i64 + 10).await.unwrap(), cabeza);
    }

    #[tokio::test]
    async fn recorre_los_eventos_del_mas_nuevo_al_mas_viejo() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        // tres tramos de 100 bloques: 1200-1299, 1100-1199 y 1000-1099
        let reabre = log_de(&IStockSwitch::GlobalEnabledSet { enabled: true }, 1250, 3, 5_000);
        let cierra = log_de(&IStockSwitch::GlobalEnabledSet { enabled: false }, 1010, 0, 1_000);
        let accion = log_de(&IStockSwitch::StockEnable { token: NVDAB, enabled: false }, 1010, 1, 1_000);
        asserter.push_success(&Vec::<Log>::new()); // la sonda del tramo
        asserter.push_success(&vec![reabre]);
        asserter.push_success(&Vec::<Log>::new());
        asserter.push_success(&vec![accion, cierra]);
        let r = eventos(&p, crate::cadena::STOCK_SWITCH, 1000, 1299, 100, 1).await.unwrap();
        assert_eq!((r.desde, r.peticiones, r.tramo, r.cortado.is_none()), (1000, 4, 100, true));
        // salen ordenados por bloque e indice, aunque lleguen al reves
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
    fn reconoce_los_errores_de_archivo() {
        assert!(es_error_de_archivo(&format!("HTTP error 403 with body: {{\"code\":-32002,\"message\":\"{ARCHIVO}\"}}")));
        assert!(es_error_de_archivo("missing trie node 0xabc (path )"));
        assert!(!es_error_de_archivo("block range limit exceeded"));
        assert!(!es_error_de_archivo("sin respuesta en 30 s"));
    }

    #[tokio::test]
    async fn sin_archivo_mide_el_ritmo_con_bloques_recientes() {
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
        asserter.push_failure_msg(ARCHIVO); // 2.000 bloques atras: no lo da
        asserter.push_success(&bloque(cabeza - 100, ahora - 45)); // 100 atras: 0,45 s por bloque
        let (n, t, por_bloque) = ritmo(&p, 2000).await.unwrap();
        assert_eq!((n, t as u64), (cabeza, ahora));
        assert!((por_bloque - 0.45).abs() < 1e-9);
        // y si ni 100 ni 20 estan, el error llega
        asserter.push_success(&U256::from(cabeza));
        asserter.push_success(&bloque(cabeza, ahora));
        for _ in 0..3 {
            asserter.push_failure_msg(ARCHIVO);
        }
        assert!(ritmo(&p, 2000).await.is_err());
    }

    #[tokio::test]
    async fn sin_archivo_el_recorrido_para_sin_trocear() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let reciente = log_de(&IStockSwitch::GlobalEnabledSet { enabled: true }, 1250, 0, 5_000);
        asserter.push_success(&Vec::<Log>::new()); // la sonda del tramo
        asserter.push_success(&vec![reciente]); // 1200-1299
        asserter.push_failure_msg(ARCHIVO); // 1100-1199: plan sin archivo
        let r = eventos(&p, crate::cadena::STOCK_SWITCH, 1000, 1299, 100, 1).await.unwrap();
        // tres peticiones y no doce: un error de archivo no se parte en trozos
        assert_eq!((r.peticiones, r.desde, r.eventos.len()), (3, 1200, 1));
        assert!(r.cortado.unwrap().starts_with(SIN_ARCHIVO));
    }

    #[tokio::test]
    async fn baja_el_tramo_si_el_nodo_rechaza_rangos_anchos() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        // como el plan gratuito de Alchemy: rechaza 100, 50, 25 y 12 bloques y acepta 10
        for _ in 0..4 {
            asserter.push_failure_msg("block range limit exceeded");
        }
        asserter.push_success(&Vec::<Log>::new());
        // 20 bloques en dos tramos de 10
        asserter.push_success(&Vec::<Log>::new());
        asserter.push_success(&Vec::<Log>::new());
        let r = eventos(&p, crate::cadena::STOCK_SWITCH, 1000, 1019, 100, 1).await.unwrap();
        assert_eq!((r.tramo, r.peticiones, r.desde, r.cortado.is_none()), (10, 7, 1000, true));
    }

    #[tokio::test]
    async fn si_el_nodo_no_da_los_bloques_viejos_devuelve_lo_que_hay() {
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let reabre = log_de(&IStockSwitch::GlobalEnabledSet { enabled: true }, 1001, 0, 5_000);
        // tramos de un bloque: el 1001 responde y el 1000 falla (no se puede partir mas)
        asserter.push_success(&Vec::<Log>::new()); // la sonda del tramo
        asserter.push_success(&vec![reabre]);
        asserter.push_failure_msg("archive data is not available on this plan");
        let r = eventos(&p, crate::cadena::STOCK_SWITCH, 1000, 1001, 1, 1).await.unwrap();
        assert_eq!(r.eventos.len(), 1);
        assert_eq!(r.desde, 1001);
        assert_eq!(r.cortado.unwrap(), format!("{SIN_ARCHIVO} desde el bloque 1000"));
    }
}
