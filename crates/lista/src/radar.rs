//! Lista radar: every loan backed by a bStock on Lista Lending, and how many a weekend gap would
//! make liquidatable. Read-only.
//!
//! Moolah's events say which markets exist (`CreateMarket`), which accounts have borrowed there
//! (`Borrow`: no debt exists without one) and which were liquidated (`Liquidate`); the market
//! switch's say which bStocks Lista has listed. A market counts when its collateral is a bStock. The other way round, markets that lend the bStock itself
//! against stablecoins (a short: a rise liquidates it, not a fall), are counted apart.
//! Positions, prices and totals are then read on-chain with Multicall3: the radar trusts no API.
//!
//! What is scanned is kept in SQLite (`radar.db`), with the ranges of blocks still to be read: each
//! run reads the new blocks and fills in some more of the history from a public archive
//! (`historial`). The published coverage says how much is left.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

use alloy::primitives::{Address, B256, U256};
use alloy::providers::Provider;
use alloy::rpc::types::{Filter, Log};
use alloy::sol_types::SolEvent;
use anyhow::{Context, Result};
use futures::StreamExt;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use crate::bindings::{IERC20Meta, IMoolah, IMoolahEventos as E, IStockOracle, IStockSwitch};
use crate::cadena::{Dir, DECIMALES_PRECIO};
use crate::defensa::{self, a_f64};
use crate::horario::{bolsa_abierta, dias_desde_civil, ventanas_fuera_de_horario};
use crate::lectura::{corta, dec, enc, logs_del_tramo, multicall};

/// Lista added bStocks as collateral on 18 June 2026: nothing older matters.
pub fn inicio_bstocks_s() -> i64 {
    dias_desde_civil(2026, 6, 18) * 86_400
}

/// Price drops (in %) the radar reports: how many loans each one would make liquidatable.
pub const CAIDAS_PCT: [f64; 6] = [5.0, 10.0, 15.0, 20.0, 25.0, 30.0];
/// Loans with less debt than this (USD) are dust and are not counted.
pub const POLVO_USD: f64 = 1.0;
/// Stablecoins Lista lends, priced at 1 USD if the price oracle does not answer.
const ESTABLES: [&str; 5] = ["USDT", "USDC", "USD1", "U", "lisUSD"];

/// A Moolah market's parameters.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Params {
    pub prestado: Address,
    pub colateral: Address,
    pub oraculo: Address,
    pub irm: Address,
    pub lltv: U256,
}

impl Params {
    fn moolah(&self) -> IMoolah::MarketParams {
        IMoolah::MarketParams { loanToken: self.prestado, collateralToken: self.colateral, oracle: self.oraculo, irm: self.irm, lltv: self.lltv }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Liquidacion {
    pub mercado: B256,
    pub prestatario: Address,
    pub repagado: U256,
    pub incautado: U256,
    pub deuda_mala: U256,
    pub bloque: u64,
    pub indice: u64,
    pub tx: B256,
    pub t_s: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Evento {
    Mercado { id: B256, params: Params },
    Cuenta { id: B256, cuenta: Address },
    Liquidacion(Liquidacion),
}

/// The events the radar asks for: three of Moolah's, and the two that list a bStock on the switch.
pub fn temas() -> Vec<B256> {
    vec![
        E::CreateMarket::SIGNATURE_HASH,
        E::Borrow::SIGNATURE_HASH,
        E::Liquidate::SIGNATURE_HASH,
        IStockSwitch::StockSet::SIGNATURE_HASH,
        IStockSwitch::StockEnable::SIGNATURE_HASH,
    ]
}

/// The contracts they come from.
pub fn contratos(d: &Dir) -> Vec<Address> {
    vec![d.moolah, d.interruptor]
}

pub fn filtro(d: &Dir) -> Filter {
    Filter::new().address(contratos(d)).event_signature(temas())
}

pub fn decodificar(l: &Log) -> Option<Evento> {
    let t0 = *l.topic0()?;
    if t0 == E::CreateMarket::SIGNATURE_HASH {
        let d = l.log_decode::<E::CreateMarket>().ok()?.inner.data;
        let m = d.marketParams;
        return Some(Evento::Mercado {
            id: d.id,
            params: Params { prestado: m.loanToken, colateral: m.collateralToken, oraculo: m.oracle, irm: m.irm, lltv: m.lltv },
        });
    }
    let cuenta = |id: B256, cuenta: Address| Some(Evento::Cuenta { id, cuenta });
    if t0 == E::Borrow::SIGNATURE_HASH {
        let d = l.log_decode::<E::Borrow>().ok()?.inner.data;
        return cuenta(d.id, d.onBehalf);
    }
    if t0 == E::Repay::SIGNATURE_HASH {
        let d = l.log_decode::<E::Repay>().ok()?.inner.data;
        return cuenta(d.id, d.onBehalf);
    }
    if t0 == E::SupplyCollateral::SIGNATURE_HASH {
        let d = l.log_decode::<E::SupplyCollateral>().ok()?.inner.data;
        return cuenta(d.id, d.onBehalf);
    }
    if t0 == E::WithdrawCollateral::SIGNATURE_HASH {
        let d = l.log_decode::<E::WithdrawCollateral>().ok()?.inner.data;
        return cuenta(d.id, d.onBehalf);
    }
    if t0 == E::Liquidate::SIGNATURE_HASH {
        let d = l.log_decode::<E::Liquidate>().ok()?.inner.data;
        return Some(Evento::Liquidacion(Liquidacion {
            mercado: d.id,
            prestatario: d.borrower,
            repagado: d.repaidAssets,
            incautado: d.seizedAssets,
            deuda_mala: d.badDebtAssets,
            bloque: l.block_number?,
            indice: l.log_index.unwrap_or(0),
            tx: l.transaction_hash.unwrap_or_default(),
            t_s: l.block_timestamp.map(|t| t as i64),
        }));
    }
    None
}

/// What a scan between two blocks returned.
#[derive(Debug, Default)]
pub struct Recorrido {
    pub logs: Vec<Log>,
    /// Lowest block covered without a gap (from the top of the range).
    pub desde: u64,
    pub peticiones: u64,
    /// Why it stopped before `desde`, if it did (the node refused, or time ran out).
    pub cortado: Option<String>,
}

/// Logs from `hasta` down to `desde`, in chunks of `tramo` blocks, `paralelo` at a time, newest
/// first. It stops at the first chunk that fails or when `plazo` passes, and returns what it has.
pub async fn recorrer<P: Provider>(p: &P, f: &Filter, desde: u64, hasta: u64, tramo: u64, paralelo: usize, plazo: Instant) -> Recorrido {
    let tramo = tramo.max(1);
    let mut rangos = Vec::new();
    let mut y = hasta;
    while y >= desde {
        let x = y.saturating_sub(tramo - 1).max(desde);
        rangos.push((x, y));
        if x == 0 || x <= desde {
            break;
        }
        y = x - 1;
    }
    let peticiones = AtomicU64::new(0);
    let mut out = Recorrido { desde: hasta.saturating_add(1), ..Default::default() };
    {
        let pr = &peticiones;
        let mut cola = futures::stream::iter(rangos).map(|(a, b)| async move { (a, logs_del_tramo(p, f, a, b, pr).await) }).buffered(paralelo.max(1));
        while let Some((a, r)) = cola.next().await {
            match r {
                Ok(mut l) => {
                    out.logs.append(&mut l);
                    out.desde = a;
                }
                Err(e) => {
                    out.cortado = Some(e.to_string());
                    break;
                }
            }
            if Instant::now() >= plazo && out.desde > desde {
                out.cortado = Some("time budget used up; it goes on next run".into());
                break;
            }
        }
    }
    out.peticiones = peticiones.load(Ordering::Relaxed);
    out
}

/// A bStock market with its tokens' symbols and decimals.
#[derive(Debug, Clone, PartialEq)]
pub struct Mercado {
    pub id: B256,
    pub params: Params,
    /// The collateral is a bStock: a fall in its price can liquidate the loan.
    pub accion: bool,
    /// The borrowed token is a bStock (a short): only a rise can liquidate it.
    pub corto: bool,
    pub simbolo: String,
    pub simbolo_prestado: String,
    pub dec_colateral: u8,
    pub dec_prestado: u8,
}

/// Which side of a market is a bStock: (the collateral, the borrowed token). The market switch lists
/// Lista's bStocks; the stock oracle also tells, for one the switch does not list yet.
fn lado(oraculo_de_acciones: bool, colateral_listado: bool, prestado_listado: bool, simbolo_colateral: &str) -> (bool, bool) {
    let accion = colateral_listado || (oraculo_de_acciones && !prestado_listado && !ESTABLES.contains(&simbolo_colateral));
    (accion, !accion && (prestado_listado || oraculo_de_acciones))
}

/// Classifies markets: reads the parameters of those that come without them, whether the
/// collateral is listed on the market switch, and the tokens' symbols and decimals.
pub async fn clasificar<P: Provider>(p: &P, d: &Dir, ids: &[(B256, Option<Params>)]) -> Result<Vec<Mercado>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let r = multicall(p, d.multicall, &ids.iter().map(|(id, _)| (d.moolah, enc(IMoolah::idToMarketParamsCall { id: *id }))).collect::<Vec<_>>()).await?;
    let params: Vec<Option<Params>> = ids
        .iter()
        .zip(&r)
        .map(|((_, conocidos), x)| {
            conocidos.or_else(|| {
                let mp = dec::<IMoolah::idToMarketParamsCall>(x)?;
                (!mp.collateralToken.is_zero())
                    .then_some(Params { prestado: mp.loanToken, colateral: mp.collateralToken, oraculo: mp.oracle, irm: mp.irm, lltv: mp.lltv })
            })
        })
        .collect();
    let mut tokens: Vec<Address> = params.iter().flatten().flat_map(|m| [m.colateral, m.prestado]).collect::<HashSet<_>>().into_iter().collect();
    tokens.sort();
    let mut llamadas = Vec::new();
    for t in &tokens {
        llamadas.push((*t, enc(IERC20Meta::symbolCall {})));
        llamadas.push((*t, enc(IERC20Meta::decimalsCall {})));
        llamadas.push((d.interruptor, enc(IStockSwitch::registeredCall { token: *t })));
    }
    let r = multicall(p, d.multicall, &llamadas).await?;
    let mut info: HashMap<Address, (String, u8, bool)> = HashMap::new();
    for (i, t) in tokens.iter().enumerate() {
        let simbolo = dec::<IERC20Meta::symbolCall>(&r[3 * i]).filter(|s| !s.is_empty()).unwrap_or_else(|| corta(*t));
        let decimales = dec::<IERC20Meta::decimalsCall>(&r[3 * i + 1]).unwrap_or(18);
        let registrada = dec::<IStockSwitch::registeredCall>(&r[3 * i + 2]).unwrap_or(false);
        info.insert(*t, (simbolo, decimales, registrada));
    }
    Ok(ids
        .iter()
        .zip(params)
        .filter_map(|((id, _), m)| {
            let m = m?;
            let (sc, dc, col) = info.get(&m.colateral).cloned()?;
            let (sp, dp, pres) = info.get(&m.prestado).cloned()?;
            let (accion, corto) = lado(m.oraculo == d.oraculo, col, pres, &sc);
            Some(Mercado { id: *id, params: m, accion, corto, simbolo: sc, simbolo_prestado: sp, dec_colateral: dc, dec_prestado: dp })
        })
        .collect())
}

/// A loan as the radar sees it.
#[derive(Debug, Clone, PartialEq)]
pub struct Prestamo {
    pub mercado: B256,
    pub cuenta: Address,
    pub colateral: U256,
    pub deuda: U256,
    pub deuda_usd: f64,
    pub colateral_usd: f64,
    pub ltv_pct: Option<f64>,
    pub lltv_pct: f64,
}

impl Prestamo {
    /// The price drop (in %) that makes it liquidatable: 0 if it already is.
    pub fn caida_liquidacion_pct(&self) -> Option<f64> {
        let l = self.ltv_pct?;
        Some(if l >= self.lltv_pct { 0.0 } else { (1.0 - l / self.lltv_pct) * 100.0 })
    }
}

/// A market's state: price (Moolah's 1e36 scale, or the price oracle's while it is closed), the
/// tokens' USD prices and the borrow totals.
#[derive(Debug, Clone, Copy, Default)]
pub struct EstadoMercado {
    pub precio: Option<U256>,
    pub usd_colateral: Option<f64>,
    pub usd_prestado: Option<f64>,
    pub total_activos: U256,
    pub total_participaciones: U256,
    pub abierta: Option<bool>,
}

fn usd(x: Option<U256>) -> Option<f64> {
    x.filter(|v| !v.is_zero()).map(|v| a_f64(v, DECIMALES_PRECIO))
}

/// Reads every market's state and every account's position.
pub async fn leer_prestamos<P: Provider>(p: &P, d: &Dir, mercados: &[Mercado], cuentas: &[(B256, Address)]) -> Result<(HashMap<B256, EstadoMercado>, Vec<Prestamo>)> {
    let mut llamadas = Vec::new();
    for m in mercados {
        llamadas.push((d.moolah, enc(IMoolah::marketCall { id: m.id })));
        llamadas.push((d.moolah, enc(IMoolah::getPriceCall { marketParams: m.params.moolah() })));
        llamadas.push((d.precios, enc(IStockOracle::peekCall { asset: m.params.colateral })));
        llamadas.push((d.precios, enc(IStockOracle::peekCall { asset: m.params.prestado })));
        llamadas.push((d.interruptor, enc(IStockSwitch::isEnabledCall { token: m.params.colateral })));
    }
    let r = multicall(p, d.multicall, &llamadas).await?;
    let mut estados = HashMap::new();
    for (i, m) in mercados.iter().enumerate() {
        let x = &r[5 * i..5 * i + 5];
        let tot = dec::<IMoolah::marketCall>(&x[0]);
        let (pc, pp) = (dec::<IStockOracle::peekCall>(&x[2]), dec::<IStockOracle::peekCall>(&x[3]));
        let precio = dec::<IMoolah::getPriceCall>(&x[1]).or_else(|| match (pc, pp) {
            (Some(c), Some(q)) => defensa::precio_mercado(c, q, m.dec_colateral, m.dec_prestado),
            _ => None,
        });
        let usd_prestado = usd(pp).or_else(|| ESTABLES.contains(&m.simbolo_prestado.as_str()).then_some(1.0));
        estados.insert(
            m.id,
            EstadoMercado {
                precio,
                usd_colateral: usd(pc),
                usd_prestado,
                total_activos: tot.as_ref().map(|t| U256::from(t.totalBorrowAssets)).unwrap_or_default(),
                total_participaciones: tot.as_ref().map(|t| U256::from(t.totalBorrowShares)).unwrap_or_default(),
                abierta: dec::<IStockSwitch::isEnabledCall>(&x[4]),
            },
        );
    }
    let por_id: HashMap<B256, &Mercado> = mercados.iter().map(|m| (m.id, m)).collect();
    let cuentas: Vec<&(B256, Address)> = cuentas.iter().filter(|(id, _)| por_id.contains_key(id)).collect();
    let r = multicall(p, d.multicall, &cuentas.iter().map(|(id, c)| (d.moolah, enc(IMoolah::positionCall { id: *id, user: *c }))).collect::<Vec<_>>()).await?;
    let mut prestamos = Vec::new();
    for ((id, cuenta), x) in cuentas.iter().zip(&r) {
        let (Some(pos), Some(m), Some(e)) = (dec::<IMoolah::positionCall>(x), por_id.get(id), estados.get(id)) else { continue };
        let colateral = U256::from(pos.collateral);
        let deuda = defensa::deuda_de(U256::from(pos.borrowShares), e.total_activos, e.total_participaciones);
        if colateral.is_zero() && pos.borrowShares == 0 {
            continue;
        }
        let ltv_pct = e.precio.and_then(|pr| defensa::ltv(deuda, defensa::valor_colateral(colateral, pr))).map(|l| a_f64(l, 16));
        prestamos.push(Prestamo {
            mercado: *id,
            cuenta: *cuenta,
            colateral,
            deuda,
            deuda_usd: a_f64(deuda, m.dec_prestado as u32) * e.usd_prestado.unwrap_or(0.0),
            colateral_usd: a_f64(colateral, m.dec_colateral as u32) * e.usd_colateral.unwrap_or(0.0),
            ltv_pct,
            lltv_pct: a_f64(m.params.lltv, 16),
        });
    }
    Ok((estados, prestamos))
}

fn r2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0 + 0.0
}

/// Whether New York was closed for longer than a night at that time: a weekend or a holiday.
fn cierre_largo(t_s: i64) -> bool {
    ventanas_fuera_de_horario(t_s - 6 * 86_400, t_s + 6 * 86_400).into_iter().any(|(a, b)| a <= t_s && t_s < b && b - a > 86_400)
}

fn mediana(mut v: Vec<f64>) -> Option<f64> {
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    match n {
        0 => None,
        _ if n % 2 == 1 => Some(v[n / 2]),
        _ => Some((v[n / 2 - 1] + v[n / 2]) / 2.0),
    }
}

/// The radar's public summary: totals, exposure to each drop, each stock, the liquidations seen and
/// the markets (for the browser to read any address's loans). No account addresses.
pub fn resumen(mercados: &[Mercado], estados: &HashMap<B256, EstadoMercado>, prestamos: &[Prestamo], liquidaciones: &[Liquidacion]) -> Value {
    let por_id: HashMap<B256, &Mercado> = mercados.iter().map(|m| (m.id, m)).collect();
    let de = |corto: bool| -> Vec<&Prestamo> {
        prestamos.iter().filter(|p| p.deuda_usd >= POLVO_USD && por_id.get(&p.mercado).is_some_and(|m| if corto { m.corto } else { m.accion })).collect()
    };
    let (vivos, cortos) = (de(false), de(true));
    let deuda: f64 = vivos.iter().map(|p| p.deuda_usd).sum();
    let colateral: f64 = vivos.iter().map(|p| p.colateral_usd).sum();
    let caidas: Vec<(f64, f64)> = vivos.iter().filter_map(|p| Some((p.caida_liquidacion_pct()?, p.deuda_usd))).collect();
    let tramo = |hasta: f64| {
        let v: Vec<&(f64, f64)> = caidas.iter().filter(|(c, _)| *c <= hasta).collect();
        json!({ "dropPct": hasta, "loans": v.len(), "debtUsd": r2(v.iter().map(|(_, d)| d).sum()) })
    };
    let exposicion: Vec<Value> = CAIDAS_PCT.iter().map(|c| tramo(*c)).collect();

    let mut acciones: BTreeMap<String, (usize, f64, f64, Vec<f64>)> = BTreeMap::new();
    for p in &vivos {
        let Some(m) = por_id.get(&p.mercado) else { continue };
        let a = acciones.entry(m.simbolo.clone()).or_default();
        a.0 += 1;
        a.1 += p.deuda_usd;
        a.2 += p.colateral_usd;
        if let Some(c) = p.caida_liquidacion_pct() {
            a.3.push(c);
        }
    }
    let mut por_accion: Vec<Value> = acciones
        .into_iter()
        .map(|(s, (n, d, c, v))| {
            let minima = v.iter().copied().fold(f64::INFINITY, f64::min);
            json!({ "symbol": s, "loans": n, "debtUsd": r2(d), "collateralUsd": r2(c),
                    "nearestDropPct": minima.is_finite().then(|| r2(minima)), "medianDropPct": mediana(v).map(r2) })
        })
        .collect();
    por_accion.sort_by(|a, b| b["debtUsd"].as_f64().unwrap_or(0.0).total_cmp(&a["debtUsd"].as_f64().unwrap_or(0.0)));

    let mut liqs: Vec<&Liquidacion> = liquidaciones.iter().filter(|l| por_id.get(&l.mercado).is_some_and(|m| m.accion)).collect();
    liqs.sort_by_key(|l| std::cmp::Reverse((l.bloque, l.indice)));
    let usd_liq = |l: &Liquidacion| {
        let m = por_id[&l.mercado];
        let u = estados.get(&l.mercado).and_then(|e| e.usd_prestado).unwrap_or(0.0);
        (a_f64(l.repagado, m.dec_prestado as u32) * u, a_f64(l.deuda_mala, m.dec_prestado as u32) * u)
    };
    let fechadas: Vec<&&Liquidacion> = liqs.iter().filter(|l| l.t_s.is_some()).collect();
    let cerrada: Vec<&&&Liquidacion> = fechadas.iter().filter(|l| !bolsa_abierta(l.t_s.unwrap_or(0))).collect();
    let fuera = cerrada.len();
    let finde: Vec<&&&&Liquidacion> = cerrada.iter().filter(|l| cierre_largo(l.t_s.unwrap_or(0))).collect();
    // what the borrowers paid on top of their debt: Moolah's incentive, all of it the liquidator's
    let castigo = |l: &Liquidacion| usd_liq(l).0 * (a_f64(defensa::factor_incentivo(por_id[&l.mercado].params.lltv), 18) - 1.0);
    let afectados: HashSet<Address> = liqs.iter().map(|l| l.prestatario).collect();
    let ultimas: Vec<Value> = liqs
        .iter()
        .take(25)
        .map(|l| {
            let (rep, mala) = usd_liq(l);
            json!({ "t_ms": l.t_s.map(|t| t * 1000), "symbol": por_id[&l.mercado].simbolo, "repaidUsd": r2(rep), "badDebtUsd": r2(mala),
                    "offHours": l.t_s.map(|t| !bolsa_abierta(t)), "tx": l.tx.to_string() })
        })
        .collect();

    let lista: Vec<Value> = mercados
        .iter()
        .filter(|m| m.accion)
        .map(|m| {
            let e = estados.get(&m.id).copied().unwrap_or_default();
            json!({
                "id": m.id.to_string(), "symbol": m.simbolo, "loanSymbol": m.simbolo_prestado,
                "collateral": m.params.colateral.to_checksum(None), "loan": m.params.prestado.to_checksum(None),
                "oracle": m.params.oraculo.to_checksum(None), "irm": m.params.irm.to_checksum(None), "lltv": m.params.lltv.to_string(),
                "decCollateral": m.dec_colateral, "decLoan": m.dec_prestado,
                "priceUsd": e.usd_colateral, "open": e.abierta,
                "borrowedUsd": r2(a_f64(e.total_activos, m.dec_prestado as u32) * e.usd_prestado.unwrap_or(0.0)),
            })
        })
        .collect();

    json!({
        "loans": { "count": vivos.len(), "debtUsd": r2(deuda), "collateralUsd": r2(colateral),
                   "medianLtvPct": mediana(vivos.iter().filter_map(|p| p.ltv_pct).collect()).map(r2),
                   "liquidatableNow": caidas.iter().filter(|(c, _)| *c == 0.0).count() },
        "shorts": { "loans": cortos.len(), "debtUsd": r2(cortos.iter().map(|p| p.deuda_usd).sum()) },
        "exposure": exposicion,
        "stocks": por_accion,
        "liquidations": {
            "count": liqs.len(),
            "repaidUsd": r2(liqs.iter().map(|l| usd_liq(l).0).sum()),
            "badDebtUsd": r2(liqs.iter().map(|l| usd_liq(l).1).sum()),
            "dated": fechadas.len(),
            "offHours": fuera,
            "offHoursRepaidUsd": r2(cerrada.iter().map(|l| usd_liq(l).0).sum()),
            "weekend": finde.len(),
            "weekendRepaidUsd": r2(finde.iter().map(|l| usd_liq(l).0).sum()),
            "penaltyUsd": r2(liqs.iter().map(|l| castigo(l)).sum()),
            "borrowers": afectados.len(),
            "offHoursPct": (!fechadas.is_empty()).then(|| r2(fuera as f64 / fechadas.len() as f64 * 100.0)),
            "latest": ultimas,
        },
        "markets": lista,
    })
}

const ESQUEMA: &str = r#"
CREATE TABLE IF NOT EXISTS radar_estado (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS radar_mercados (
  id TEXT PRIMARY KEY, prestado TEXT NOT NULL, colateral TEXT NOT NULL, oraculo TEXT NOT NULL,
  irm TEXT NOT NULL, lltv TEXT NOT NULL,
  accion INTEGER NOT NULL,   -- 1: the collateral is a bStock; 2: the borrowed token is
  simbolo TEXT NOT NULL, simbolo_prestado TEXT NOT NULL,
  dec_colateral INTEGER NOT NULL, dec_prestado INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS radar_cuentas (mercado TEXT NOT NULL, cuenta TEXT NOT NULL, PRIMARY KEY (mercado, cuenta));
-- the accounts above that owe something, as last read
CREATE TABLE IF NOT EXISTS radar_abiertos (mercado TEXT NOT NULL, cuenta TEXT NOT NULL, PRIMARY KEY (mercado, cuenta));
CREATE TABLE IF NOT EXISTS radar_liquidaciones (
  tx TEXT NOT NULL, indice INTEGER NOT NULL, bloque INTEGER NOT NULL, t_s INTEGER,
  mercado TEXT NOT NULL, prestatario TEXT NOT NULL,
  repagado TEXT NOT NULL, incautado TEXT NOT NULL, deuda_mala TEXT NOT NULL,
  PRIMARY KEY (tx, indice));
-- blocks the node no longer had when they were asked for; the archive fills them in
CREATE TABLE IF NOT EXISTS radar_huecos (desde INTEGER PRIMARY KEY, hasta INTEGER NOT NULL);
-- every bStock the market switch has ever listed
CREATE TABLE IF NOT EXISTS radar_acciones (token TEXT PRIMARY KEY, simbolo TEXT NOT NULL);
"#;

/// The radar's database (`/srv/shield/data/radar.db`).
pub struct RadarDb {
    conn: Connection,
}

fn b256(s: &str) -> Option<B256> {
    s.parse().ok()
}
fn dir(s: &str) -> Option<Address> {
    s.parse().ok()
}
fn u256(s: &str) -> U256 {
    s.parse().unwrap_or_default()
}

impl RadarDb {
    pub fn abrir(ruta: &Path) -> Result<Self> {
        let conn = Connection::open(ruta).with_context(|| format!("cannot open {}", ruta.display()))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.execute_batch(ESQUEMA)?;
        Ok(Self { conn })
    }

    pub fn en_memoria() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(ESQUEMA)?;
        Ok(Self { conn })
    }

    pub fn leer(&self, clave: &str) -> Result<Option<String>> {
        Ok(self.conn.query_row("SELECT valor FROM radar_estado WHERE clave = ?1", [clave], |r| r.get(0)).optional()?)
    }

    pub fn numero(&self, clave: &str) -> Result<Option<u64>> {
        Ok(self.leer(clave)?.and_then(|v| v.parse().ok()))
    }

    pub fn poner(&self, clave: &str, valor: &str) -> Result<()> {
        self.conn.execute("INSERT INTO radar_estado (clave, valor) VALUES (?1, ?2) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor", [clave, valor])?;
        Ok(())
    }

    pub fn quitar(&self, clave: &str) -> Result<()> {
        self.conn.execute("DELETE FROM radar_estado WHERE clave = ?1", [clave])?;
        Ok(())
    }

    pub fn mercados(&self) -> Result<Vec<Mercado>> {
        let mut st = self.conn.prepare("SELECT id, prestado, colateral, oraculo, irm, lltv, accion, simbolo, simbolo_prestado, dec_colateral, dec_prestado FROM radar_mercados")?;
        let filas = st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                [r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?],
                r.get::<_, String>(5)?,
                r.get::<_, i64>(6)?,
                r.get::<_, String>(7)?,
                r.get::<_, String>(8)?,
                r.get::<_, i64>(9)?,
                r.get::<_, i64>(10)?,
            ))
        })?;
        let mut out = Vec::new();
        for f in filas {
            let (id, [pr, co, or, irm], lltv, accion, s, sp, dc, dp) = f?;
            let (Some(id), Some(pr), Some(co), Some(or), Some(irm)) = (b256(&id), dir(&pr), dir(&co), dir(&or), dir(&irm)) else { continue };
            out.push(Mercado {
                id,
                params: Params { prestado: pr, colateral: co, oraculo: or, irm, lltv: u256(&lltv) },
                accion: accion == 1,
                corto: accion == 2,
                simbolo: s,
                simbolo_prestado: sp,
                dec_colateral: dc as u8,
                dec_prestado: dp as u8,
            });
        }
        Ok(out)
    }

    pub fn guardar_mercado(&self, m: &Mercado) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO radar_mercados VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                m.id.to_string(),
                m.params.prestado.to_string(),
                m.params.colateral.to_string(),
                m.params.oraculo.to_string(),
                m.params.irm.to_string(),
                m.params.lltv.to_string(),
                if m.accion { 1i64 } else { 2 * i64::from(m.corto) },
                m.simbolo,
                m.simbolo_prestado,
                m.dec_colateral,
                m.dec_prestado
            ],
        )?;
        Ok(())
    }

    pub fn cuentas(&self) -> Result<Vec<(B256, Address)>> {
        let mut st = self.conn.prepare("SELECT mercado, cuenta FROM radar_cuentas")?;
        let filas = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        Ok(filas.filter_map(|f| f.ok()).filter_map(|(m, c)| Some((b256(&m)?, dir(&c)?))).collect())
    }

    /// The accounts that owed something the last time the loans were read.
    pub fn abiertos(&self) -> Result<HashSet<(B256, Address)>> {
        let mut st = self.conn.prepare("SELECT mercado, cuenta FROM radar_abiertos")?;
        let filas = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        Ok(filas.filter_map(|f| f.ok()).filter_map(|(m, c)| Some((b256(&m)?, dir(&c)?))).collect())
    }

    pub fn poner_abiertos(&self, cuentas: &[(B256, Address)]) -> Result<()> {
        let t = self.conn.unchecked_transaction()?;
        t.execute("DELETE FROM radar_abiertos", [])?;
        for (m, c) in cuentas {
            t.execute("INSERT OR IGNORE INTO radar_abiertos VALUES (?1, ?2)", [m.to_string(), c.to_string()])?;
        }
        Ok(t.commit()?)
    }

    pub fn guardar_cuenta(&self, mercado: B256, cuenta: Address) -> Result<bool> {
        Ok(self.conn.execute("INSERT OR IGNORE INTO radar_cuentas VALUES (?1, ?2)", [mercado.to_string(), cuenta.to_string()])? > 0)
    }

    pub fn liquidaciones(&self) -> Result<Vec<Liquidacion>> {
        let mut st = self.conn.prepare("SELECT tx, indice, bloque, t_s, mercado, prestatario, repagado, incautado, deuda_mala FROM radar_liquidaciones")?;
        let filas = st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, Option<i64>>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                [r.get::<_, String>(6)?, r.get::<_, String>(7)?, r.get::<_, String>(8)?],
            ))
        })?;
        Ok(filas
            .filter_map(|f| f.ok())
            .filter_map(|(tx, i, b, t, m, p, [rep, inc, mala])| {
                Some(Liquidacion {
                    mercado: b256(&m)?,
                    prestatario: dir(&p)?,
                    repagado: u256(&rep),
                    incautado: u256(&inc),
                    deuda_mala: u256(&mala),
                    bloque: b as u64,
                    indice: i as u64,
                    tx: b256(&tx)?,
                    t_s: t,
                })
            })
            .collect())
    }

    pub fn guardar_liquidacion(&self, l: &Liquidacion) -> Result<()> {
        self.conn.execute(
            "INSERT OR IGNORE INTO radar_liquidaciones VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                l.tx.to_string(),
                l.indice as i64,
                l.bloque as i64,
                l.t_s,
                l.mercado.to_string(),
                l.prestatario.to_string(),
                l.repagado.to_string(),
                l.incautado.to_string(),
                l.deuda_mala.to_string()
            ],
        )?;
        Ok(())
    }

    /// Block ranges still to be read, newest first.
    pub fn huecos(&self) -> Result<Vec<(u64, u64)>> {
        let mut st = self.conn.prepare("SELECT desde, hasta FROM radar_huecos ORDER BY desde DESC")?;
        let filas = st.query_map([], |r| Ok((r.get::<_, i64>(0)? as u64, r.get::<_, i64>(1)? as u64)))?;
        Ok(filas.filter_map(|f| f.ok()).collect())
    }

    pub fn guardar_hueco(&self, desde: u64, hasta: u64) -> Result<()> {
        if desde <= hasta {
            self.conn.execute("INSERT INTO radar_huecos VALUES (?1, ?2) ON CONFLICT(desde) DO UPDATE SET hasta = max(hasta, excluded.hasta)", [desde as i64, hasta as i64])?;
        }
        Ok(())
    }

    pub fn vaciar_huecos(&self) -> Result<()> {
        self.conn.execute("DELETE FROM radar_huecos", [])?;
        Ok(())
    }

    /// Takes the blocks from `x` to `y` out of what is still to be read.
    pub fn leido(&self, x: u64, y: u64) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        for (a, b) in self.huecos()? {
            if b < x || a > y {
                continue;
            }
            self.conn.execute("DELETE FROM radar_huecos WHERE desde = ?1", [a as i64])?;
            if a < x {
                self.guardar_hueco(a, x - 1)?;
            }
            self.guardar_hueco(y + 1, b)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// How many blocks are still to be read.
    pub fn pendientes(&self) -> Result<u64> {
        Ok(self.huecos()?.iter().map(|(a, b)| b + 1 - a).sum())
    }

    /// Blocks with a stored liquidation whose time is not known yet.
    pub fn bloques_sin_hora(&self, tope: usize) -> Result<Vec<u64>> {
        let mut st = self.conn.prepare("SELECT DISTINCT bloque FROM radar_liquidaciones WHERE t_s IS NULL ORDER BY bloque DESC LIMIT ?1")?;
        let filas = st.query_map([tope as i64], |r| r.get::<_, i64>(0))?;
        Ok(filas.filter_map(|f| f.ok()).map(|b| b as u64).collect())
    }

    pub fn poner_hora(&self, bloque: u64, t_s: i64) -> Result<()> {
        self.conn.execute("UPDATE radar_liquidaciones SET t_s = ?2 WHERE bloque = ?1 AND t_s IS NULL", [bloque as i64, t_s])?;
        Ok(())
    }

    /// Every bStock known: the switch's list and the collaterals of the bStock markets.
    pub fn acciones(&self) -> Result<Vec<(String, Address)>> {
        let mut st = self.conn.prepare("SELECT simbolo, token FROM radar_acciones UNION SELECT simbolo, colateral FROM radar_mercados WHERE accion = 1 UNION SELECT simbolo_prestado, prestado FROM radar_mercados WHERE accion = 2")?;
        let filas = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let mut vistas = HashSet::new();
        Ok(filas.filter_map(|f| f.ok()).filter_map(|(s, t)| Some((s, dir(&t)?))).filter(|(_, t)| vistas.insert(*t)).collect())
    }

    pub fn guardar_accion(&self, simbolo: &str, token: Address) -> Result<()> {
        self.conn.execute("INSERT OR REPLACE INTO radar_acciones VALUES (?1, ?2)", [token.to_string(), simbolo.to_string()])?;
        Ok(())
    }

    /// Classifies again every market already stored (a newer version may tell them apart better).
    pub async fn reclasificar<P: Provider>(&self, p: &P, d: &Dir) -> Result<usize> {
        let viejos = self.mercados()?;
        let ids: Vec<_> = viejos.iter().map(|m| (m.id, Some(m.params))).collect();
        let mut n = 0;
        for m in clasificar(p, d, &ids).await? {
            if viejos.iter().any(|v| v.id == m.id && (v.accion, v.corto) != (m.accion, m.corto)) {
                n += 1;
            }
            self.guardar_mercado(&m)?;
        }
        Ok(n)
    }

    /// Stores what a scan found: new markets are classified first (one Multicall3 round), then
    /// the accounts and liquidations of markets with a bStock on either side are kept. Returns (markets, accounts,
    /// liquidations) added.
    pub async fn guardar_eventos<P: Provider>(&self, p: &P, d: &Dir, eventos: &[Evento], horas: &HashMap<u64, i64>) -> Result<(usize, usize, usize)> {
        let conocidos: HashMap<B256, bool> = self.mercados()?.into_iter().map(|m| (m.id, m.accion || m.corto)).collect();
        let mut nuevos: BTreeMap<B256, Option<Params>> = BTreeMap::new();
        for e in eventos {
            let (id, params) = match e {
                Evento::Mercado { id, params } => (*id, Some(*params)),
                Evento::Cuenta { id, .. } => (*id, None),
                Evento::Liquidacion(l) => (l.mercado, None),
            };
            if !conocidos.contains_key(&id) {
                let x = nuevos.entry(id).or_insert(None);
                if params.is_some() {
                    *x = params;
                }
            }
        }
        let clasificados = clasificar(p, d, &nuevos.into_iter().collect::<Vec<_>>()).await?;
        let tx = self.conn.unchecked_transaction()?;
        let mut accion: HashMap<B256, bool> = conocidos;
        for m in &clasificados {
            self.guardar_mercado(m)?;
            accion.insert(m.id, m.accion || m.corto);
        }
        let (mut c, mut l) = (0, 0);
        for e in eventos {
            match e {
                Evento::Cuenta { id, cuenta } if accion.get(id) == Some(&true) => c += usize::from(self.guardar_cuenta(*id, *cuenta)?),
                Evento::Liquidacion(x) if accion.get(&x.mercado) == Some(&true) => {
                    let mut x = x.clone();
                    x.t_s = x.t_s.or_else(|| horas.get(&x.bloque).copied());
                    self.guardar_liquidacion(&x)?;
                    // the liquidated borrower is an account too
                    c += usize::from(self.guardar_cuenta(x.mercado, x.prestatario)?);
                    l += 1;
                }
                _ => {}
            }
        }
        tx.commit()?;
        Ok((clasificados.iter().filter(|m| m.accion || m.corto).count(), c, l))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloy::primitives::{address, b256, Log as LogPrim};
    use alloy::sol_types::SolCall;

    const NVDAB: Address = address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436");
    const USDC: Address = address!("8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d");
    const ID: B256 = b256!("0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a");

    fn log_de<T: SolEvent>(e: &T, bloque: u64) -> Log {
        Log {
            inner: LogPrim { address: crate::cadena::MOOLAH, data: e.encode_log_data() },
            block_number: Some(bloque),
            block_timestamp: Some(1_781_740_800 + bloque),
            transaction_hash: Some(B256::repeat_byte(7)),
            log_index: Some(3),
            ..Default::default()
        }
    }

    #[test]
    fn decodes_moolahs_events() {
        let mp = E::MarketParams { loanToken: USDC, collateralToken: NVDAB, oracle: crate::cadena::STOCK_ORACLE, irm: Address::ZERO, lltv: U256::from(75u64) * U256::from(10u64).pow(U256::from(16u64)) };
        let creado = decodificar(&log_de(&E::CreateMarket { id: ID, marketParams: mp }, 1)).unwrap();
        assert!(matches!(creado, Evento::Mercado { id, params } if id == ID && params.colateral == NVDAB && params.oraculo == crate::cadena::STOCK_ORACLE));
        let quien = address!("FcC4343f766Af57a157BCe775631eaC1736a3b38");
        let b = E::Borrow { id: ID, caller: Address::ZERO, onBehalf: quien, receiver: Address::ZERO, assets: U256::from(1u64), shares: U256::from(1u64) };
        assert_eq!(decodificar(&log_de(&b, 2)), Some(Evento::Cuenta { id: ID, cuenta: quien }));
        let s = E::SupplyCollateral { id: ID, caller: Address::ZERO, onBehalf: quien, assets: U256::from(1u64) };
        assert_eq!(decodificar(&log_de(&s, 2)), Some(Evento::Cuenta { id: ID, cuenta: quien }));
        let l = E::Liquidate {
            id: ID,
            caller: Address::ZERO,
            borrower: quien,
            repaidAssets: U256::from(15_000_000u64),
            repaidShares: U256::ZERO,
            seizedAssets: U256::from(9u64),
            badDebtAssets: U256::ZERO,
            badDebtShares: U256::ZERO,
        };
        let Some(Evento::Liquidacion(x)) = decodificar(&log_de(&l, 5)) else { panic!() };
        assert_eq!((x.prestatario, x.repagado, x.bloque, x.indice, x.t_s), (quien, U256::from(15_000_000u64), 5, 3, Some(1_781_740_805)));
        // what it asks for: who has borrowed where, the liquidations, and the bStocks Lista lists
        assert_eq!(
            temas(),
            [E::CreateMarket::SIGNATURE_HASH, E::Borrow::SIGNATURE_HASH, E::Liquidate::SIGNATURE_HASH, IStockSwitch::StockSet::SIGNATURE_HASH, IStockSwitch::StockEnable::SIGNATURE_HASH]
        );
        let d = Dir::default();
        let f = filtro(&d);
        assert!([d.moolah, d.interruptor].iter().all(|a| f.address.matches(a)) && !f.address.matches(&USDC));
        assert!(temas().iter().all(|t| f.topics[0].matches(t)) && !f.topics[0].matches(&E::Repay::SIGNATURE_HASH));
    }

    fn prestamo(ltv: f64, deuda: f64) -> Prestamo {
        Prestamo { mercado: ID, cuenta: Address::ZERO, colateral: U256::from(1u64), deuda: U256::from(1u64), deuda_usd: deuda, colateral_usd: deuda / ltv * 100.0, ltv_pct: Some(ltv), lltv_pct: 75.0 }
    }

    fn mercado() -> Mercado {
        Mercado {
            id: ID,
            params: Params { prestado: USDC, colateral: NVDAB, oraculo: crate::cadena::STOCK_ORACLE, irm: Address::ZERO, lltv: U256::from(75u64) * U256::from(10u64).pow(U256::from(16u64)) },
            accion: true,
            corto: false,
            simbolo: "NVDAB".into(),
            simbolo_prestado: "USDC".into(),
            dec_colateral: 18,
            dec_prestado: 18,
        }
    }

    #[test]
    fn the_drop_to_liquidation() {
        // 60 % of 75 %: a 20 % drop liquidates it
        assert!((prestamo(60.0, 100.0).caida_liquidacion_pct().unwrap() - 20.0).abs() < 1e-9);
        assert_eq!(prestamo(80.0, 100.0).caida_liquidacion_pct(), Some(0.0));
    }

    #[test]
    fn the_summary_counts_exposure_without_addresses() {
        let ps = vec![prestamo(72.0, 1000.0), prestamo(67.5, 500.0), prestamo(45.0, 200.0), prestamo(76.0, 50.0), prestamo(70.0, 0.5)];
        let mut e = HashMap::new();
        e.insert(ID, EstadoMercado { usd_prestado: Some(1.0), usd_colateral: Some(180.0), abierta: Some(true), ..Default::default() });
        let liq = Liquidacion {
            mercado: ID,
            prestatario: Address::ZERO,
            repagado: U256::from(20u64) * U256::from(10u64).pow(U256::from(18u64)),
            incautado: U256::ZERO,
            deuda_mala: U256::ZERO,
            bloque: 9,
            indice: 0,
            tx: B256::repeat_byte(1),
            // Saturday 19 Dec 2026, 12:00 UTC: Wall Street closed
            t_s: Some(dias_desde_civil(2026, 12, 19) * 86_400 + 12 * 3600),
        };
        let j = resumen(&[mercado()], &e, &ps, &[liq]);
        // dust (0.5 USD) is not counted
        assert_eq!(j["loans"]["count"], 4);
        assert_eq!(j["loans"]["liquidatableNow"], 1);
        // 72 of 75: 4 % drop; 67.5: 10 %; 45: 40 %
        assert_eq!(j["exposure"][0], json!({ "dropPct": 5.0, "loans": 2, "debtUsd": 1050.0 }));
        assert_eq!(j["exposure"][1], json!({ "dropPct": 10.0, "loans": 3, "debtUsd": 1550.0 }));
        assert_eq!(j["exposure"][5]["loans"], 3);
        assert_eq!(j["stocks"][0]["symbol"], "NVDAB");
        assert_eq!(j["stocks"][0]["nearestDropPct"], 0.0);
        assert_eq!(j["liquidations"]["count"], 1);
        assert_eq!(j["liquidations"]["repaidUsd"], 20.0);
        assert_eq!(j["liquidations"]["offHoursPct"], 100.0);
        assert_eq!((j["liquidations"]["weekend"].as_u64(), j["liquidations"]["borrowers"].as_u64()), (Some(1), Some(1)));
        // 20 USD repaid at an 8.11 % incentive (LLTV 75 %)
        assert_eq!(j["liquidations"]["penaltyUsd"], 1.62);
        assert_eq!(j["shorts"], json!({ "loans": 0, "debtUsd": 0.0 }));
        assert_eq!(j["markets"][0]["symbol"], "NVDAB");
        assert_eq!(j["markets"][0]["lltv"], "750000000000000000");
        assert!(!j.to_string().to_lowercase().contains("fcc4343f"), "no borrower addresses in the summary");
    }

    fn res(ok: bool, datos: Vec<u8>) -> crate::bindings::IMulticall3::Result {
        crate::bindings::IMulticall3::Result { success: ok, returnData: datos.into() }
    }

    fn agregado(v: Vec<crate::bindings::IMulticall3::Result>) -> alloy::primitives::Bytes {
        crate::bindings::IMulticall3::aggregate3Call::abi_encode_returns(&v).into()
    }

    /// Scan, classify and read positions against a mocked RPC: a bStock market created and
    /// borrowed from, an account in a market that is not a bStock's, and a liquidation.
    #[tokio::test]
    async fn scans_classifies_and_reads_loans() {
        use alloy::providers::ProviderBuilder;
        use alloy::transports::mock::Asserter;
        let d = Dir::default();
        let asserter = Asserter::new();
        let p = ProviderBuilder::new().connect_mocked_client(asserter.clone());
        let e16 = U256::from(10u64).pow(U256::from(16u64));
        let e18 = U256::from(10u64).pow(U256::from(18u64));
        let mp = E::MarketParams { loanToken: USDC, collateralToken: NVDAB, oracle: d.oraculo, irm: Address::ZERO, lltv: U256::from(75u64) * e16 };
        let otro = B256::repeat_byte(0x22);
        let wbnb = address!("bb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c");
        let usdt = address!("55d398326f99059fF775485246999027B3197955");
        let quien = address!("FcC4343f766Af57a157BCe775631eaC1736a3b38");
        let liquidado = address!("00000000000000000000000000000000000000a1");
        // chunk 150-199 first (newest), then 100-149
        asserter.push_success(&vec![
            log_de(&E::CreateMarket { id: ID, marketParams: mp.clone() }, 160),
            log_de(&E::Borrow { id: ID, caller: quien, onBehalf: quien, receiver: quien, assets: e18, shares: e18 }, 170),
        ]);
        asserter.push_success(&vec![
            log_de(&E::SupplyCollateral { id: otro, caller: Address::ZERO, onBehalf: address!("00000000000000000000000000000000000000b2"), assets: e18 }, 120),
            log_de(&E::Liquidate { id: ID, caller: Address::ZERO, borrower: liquidado, repaidAssets: U256::from(20u64) * e18, repaidShares: U256::ZERO, seizedAssets: e16, badDebtAssets: U256::ZERO, badDebtShares: U256::ZERO }, 130),
        ]);
        let r = recorrer(&p, &filtro(&d), 100, 199, 50, 1, Instant::now() + std::time::Duration::from_secs(60)).await;
        assert_eq!((r.desde, r.logs.len(), r.cortado.is_none()), (100, 4, true));
        let eventos: Vec<Evento> = r.logs.iter().filter_map(decodificar).collect();
        assert_eq!(eventos.len(), 4);

        // classification: the unknown market's parameters, then each token (sorted) symbol, decimals and listing
        asserter.push_success(&agregado(vec![
            res(true, IMoolah::idToMarketParamsCall::abi_encode_returns(&IMoolah::idToMarketParamsReturn { loanToken: USDC, collateralToken: NVDAB, oracle: d.oraculo, irm: Address::ZERO, lltv: U256::from(75u64) * e16 })),
            res(true, IMoolah::idToMarketParamsCall::abi_encode_returns(&IMoolah::idToMarketParamsReturn { loanToken: usdt, collateralToken: wbnb, oracle: d.precios, irm: Address::ZERO, lltv: U256::from(80u64) * e16 })),
        ]));
        let mut fichas = Vec::new();
        for (simbolo, registrada) in [("NVDAB", true), ("USDT", false), ("USDC", false), ("WBNB", false)] {
            fichas.push(res(true, IERC20Meta::symbolCall::abi_encode_returns(&simbolo.to_string())));
            fichas.push(res(true, IERC20Meta::decimalsCall::abi_encode_returns(&18u8)));
            fichas.push(res(true, IStockSwitch::registeredCall::abi_encode_returns(&registrada)));
        }
        asserter.push_success(&agregado(fichas));
        let db = RadarDb::en_memoria().unwrap();
        let (m, c, l) = db.guardar_eventos(&p, &d, &eventos, &HashMap::new()).await.unwrap();
        // one bStock market; the borrower and the liquidated account; the WBNB market's account is not kept
        assert_eq!((m, c, l), (1, 2, 1));
        let mercados: Vec<Mercado> = db.mercados().unwrap().into_iter().filter(|m| m.accion).collect();
        assert_eq!(mercados.len(), 1);
        assert_eq!((mercados[0].simbolo.as_str(), mercados[0].simbolo_prestado.as_str()), ("NVDAB", "USDC"));
        assert_eq!(db.mercados().unwrap().len(), 2, "the other market is remembered as not a bStock's");

        // positions: the market is closed (Moolah gives no price), so the price oracle prices it
        let total = U256::from(1539u64) * e16;
        asserter.push_success(&agregado(vec![
            res(true, IMoolah::marketCall::abi_encode_returns(&IMoolah::marketReturn {
                totalSupplyAssets: 100 * 10u128.pow(18),
                totalSupplyShares: 100 * 10u128.pow(24),
                totalBorrowAssets: 1539 * 10u128.pow(16),
                totalBorrowShares: 1539 * 10u128.pow(22),
                lastUpdate: 0,
                fee: 0,
            })),
            res(false, Vec::new()),
            res(true, IStockOracle::peekCall::abi_encode_returns(&U256::from(140_60000000u64))),
            res(true, IStockOracle::peekCall::abi_encode_returns(&U256::from(1_00000000u64))),
            res(true, IStockSwitch::isEnabledCall::abi_encode_returns(&true)),
        ]));
        let mut cuentas = db.cuentas().unwrap();
        cuentas.sort();
        let mut posiciones = Vec::new();
        for (_, cuenta) in &cuentas {
            let (prest, col) = if *cuenta == quien { (1539u128 * 10u128.pow(22), 2878u128 * 10u128.pow(14)) } else { (0, 0) };
            posiciones.push(res(true, IMoolah::positionCall::abi_encode_returns(&IMoolah::positionReturn { supplyShares: U256::ZERO, borrowShares: prest, collateral: col })));
        }
        asserter.push_success(&agregado(posiciones));
        let (estados, prestamos) = leer_prestamos(&p, &d, &mercados, &cuentas).await.unwrap();
        assert_eq!(prestamos.len(), 1, "the liquidated account has nothing left");
        let x = &prestamos[0];
        assert_eq!(x.cuenta, quien);
        assert!(x.deuda >= total - U256::from(1u64) && x.deuda <= total + U256::from(1u64));
        assert!((x.ltv_pct.unwrap() - 38.03).abs() < 0.01, "{:?}", x.ltv_pct);
        assert!((x.caida_liquidacion_pct().unwrap() - 49.29).abs() < 0.01);
        let j = resumen(&mercados, &estados, &prestamos, &db.liquidaciones().unwrap());
        assert_eq!((j["loans"]["count"].as_u64(), j["liquidations"]["count"].as_u64()), (Some(1), Some(1)));
        assert_eq!(j["markets"][0]["open"], true);
        assert_eq!(j["liquidations"]["latest"][0]["repaidUsd"], 20.0);
    }

    #[test]
    fn a_loan_of_shares_is_not_a_loan_against_shares() {
        // the switch lists the collateral: a bStock loan
        assert_eq!(lado(true, true, false, "NVDAB"), (true, false));
        assert_eq!(lado(false, true, false, "NVDAB"), (true, false));
        // USDT as collateral, the bStock borrowed: a short, whichever sign gives it away
        assert_eq!(lado(true, false, true, "USDT"), (false, true));
        assert_eq!(lado(true, false, false, "USDT"), (false, true));
        // a bStock the switch does not list yet, and a market with no bStock at all
        assert_eq!(lado(true, false, false, "NEWB"), (true, false));
        assert_eq!(lado(false, false, false, "WBNB"), (false, false));

        // the summary keeps them apart: a fall never liquidates the short
        let corto = Mercado { id: B256::repeat_byte(5), accion: false, corto: true, simbolo: "USDT".into(), simbolo_prestado: "NVDAB".into(), ..mercado() };
        let ps = vec![prestamo(60.0, 100.0), Prestamo { mercado: corto.id, ..prestamo(49.0, 6786.63) }];
        let j = resumen(&[mercado(), corto], &HashMap::new(), &ps, &[]);
        assert_eq!((j["loans"]["count"].as_u64(), j["loans"]["debtUsd"].as_f64()), (Some(1), Some(100.0)));
        assert_eq!(j["shorts"], json!({ "loans": 1, "debtUsd": 6786.63 }));
        assert_eq!(j["exposure"][5]["loans"], 1);
        assert_eq!((j["stocks"].as_array().unwrap().len(), j["markets"].as_array().unwrap().len()), (1, 1));
    }

    #[test]
    fn what_is_read_comes_out_of_what_is_left() {
        let db = RadarDb::en_memoria().unwrap();
        db.guardar_hueco(100, 1_000).unwrap();
        // from the bottom, from the top, and from the middle
        db.leido(100, 199).unwrap();
        db.leido(901, 1_000).unwrap();
        assert_eq!((db.huecos().unwrap(), db.pendientes().unwrap()), (vec![(200, 900)], 701));
        db.leido(400, 500).unwrap();
        assert_eq!(db.huecos().unwrap(), vec![(501, 900), (200, 399)]);
        // more than one at once, past their ends, and blocks nobody was waiting for
        db.leido(350, 600).unwrap();
        db.leido(2_000, 3_000).unwrap();
        assert_eq!(db.huecos().unwrap(), vec![(601, 900), (200, 349)]);
        db.leido(1, 5_000).unwrap();
        assert_eq!((db.huecos().unwrap().len(), db.pendientes().unwrap()), (0, 0));
        db.guardar_hueco(9, 8).unwrap();
        assert!(db.huecos().unwrap().is_empty(), "an empty range is not stored");
    }

    #[test]
    fn a_weekend_is_a_long_closure() {
        let dia = |d: u32, h: i64| dias_desde_civil(2026, 12, d) * 86_400 + h * 3600;
        assert!(cierre_largo(dia(19, 12)), "Saturday noon");
        assert!(cierre_largo(dia(18, 22)), "Friday after the close");
        assert!(cierre_largo(dia(25, 15)), "Christmas Day, a Friday");
        assert!(!cierre_largo(dia(16, 3)), "a weeknight");
        assert!(!cierre_largo(dia(16, 16)), "a session");
    }

    #[test]
    fn the_database_keeps_markets_accounts_and_liquidations() {
        let db = RadarDb::en_memoria().unwrap();
        db.guardar_mercado(&mercado()).unwrap();
        assert_eq!(db.mercados().unwrap(), vec![mercado()]);
        let quien = address!("FcC4343f766Af57a157BCe775631eaC1736a3b38");
        assert!(db.guardar_cuenta(ID, quien).unwrap());
        assert!(!db.guardar_cuenta(ID, quien).unwrap(), "an account is stored once");
        assert_eq!(db.cuentas().unwrap(), vec![(ID, quien)]);
        assert!(db.abiertos().unwrap().is_empty());
        db.poner_abiertos(&[(ID, quien), (ID, Address::ZERO)]).unwrap();
        db.poner_abiertos(&[(ID, quien)]).unwrap();
        assert_eq!(db.abiertos().unwrap(), HashSet::from([(ID, quien)]), "those of the last reading, and no others");
        let l = Liquidacion { mercado: ID, prestatario: quien, repagado: U256::from(5u64), incautado: U256::from(1u64), deuda_mala: U256::ZERO, bloque: 7, indice: 2, tx: B256::repeat_byte(9), t_s: None };
        db.guardar_liquidacion(&l).unwrap();
        db.guardar_liquidacion(&l).unwrap();
        assert_eq!(db.liquidaciones().unwrap(), vec![l]);
        // its time, when it comes later; a known one is not changed
        assert_eq!(db.bloques_sin_hora(10).unwrap(), vec![7]);
        db.poner_hora(7, 1_781_740_800).unwrap();
        db.poner_hora(7, 1).unwrap();
        assert_eq!((db.liquidaciones().unwrap()[0].t_s, db.bloques_sin_hora(10).unwrap().len()), (Some(1_781_740_800), 0));
        db.poner("primero", "100").unwrap();
        db.poner("primero", "90").unwrap();
        assert_eq!(db.numero("primero").unwrap(), Some(90));
        db.quitar("primero").unwrap();
        assert_eq!(db.numero("primero").unwrap(), None);
        // blocks to read later, newest first; a wider range replaces a shorter one
        db.guardar_hueco(10, 20).unwrap();
        db.guardar_hueco(50, 60).unwrap();
        db.guardar_hueco(10, 25).unwrap();
        db.guardar_hueco(9, 8).unwrap();
        assert_eq!(db.huecos().unwrap(), vec![(50, 60), (10, 25)]);
        db.leido(50, 60).unwrap();
        assert_eq!(db.huecos().unwrap(), vec![(10, 25)]);
        // every bStock known: listed on the switch, or on either side of a market
        let otra = address!("5b1910eAaD6450E50f816082Aa078C41F10C292f");
        let prestada = address!("00000000000000000000000000000000000000c3");
        db.guardar_accion("TSLAB", otra).unwrap();
        db.guardar_accion("NVDAB", NVDAB).unwrap();
        db.guardar_mercado(&Mercado { id: B256::repeat_byte(5), accion: false, corto: true, simbolo: "USDT".into(), simbolo_prestado: "SPYB".into(), params: Params { prestado: prestada, colateral: USDC, ..mercado().params }, ..mercado() }).unwrap();
        let mut a = db.acciones().unwrap();
        a.sort();
        assert_eq!(a, vec![("NVDAB".to_string(), NVDAB), ("SPYB".to_string(), prestada), ("TSLAB".to_string(), otra)]);
        assert!(db.mercados().unwrap().iter().any(|m| m.corto && !m.accion && m.simbolo_prestado == "SPYB"));
    }
}
