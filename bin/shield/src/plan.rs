//! A loan's defense plan: how much to repay and whether to do it now.
//!
//! The watcher computes it from the position read on Moolah, and the NEAR Intents agent reads it as
//! JSON (`shield position --json`). It is a pure function: tested without a chain.
//!
//! With `caida_pct` (the drop), LTV and repayment are computed at a forecast reopening price
//! (today's price minus that drop). That way Shield defends while the stock is closed, before the
//! price reaches the oracle and the position can be liquidated.
//!
//! With `senal_usd` (a 24/7 market's price for the stock, such as Hyperliquid's perpetual), the
//! forecast starts from that price off-hours if it is lower than Lista's: the 24/7 market moves
//! first, Lista's oracle follows. A higher 24/7 price changes nothing, so the signal can only make
//! Shield defend earlier.

use alloy::primitives::{Address, B256, U256};
use serde_json::{json, Value};
use shield_lista::defensa::{self, a_f64, Defensa, WAD};
use shield_lista::lectura::Posicion;
use shield_lista::senales::{self, Precio24};

/// Points (in %) below the LLTV for the trigger and the target, and the forecast price drop.
#[derive(Debug, Clone, Copy)]
pub struct Parametros {
    pub disparo_puntos: f64,
    pub objetivo_puntos: f64,
    pub caida_pct: f64,
    /// Apply the drop only off-hours: while the stock is switched off, or while the New York market
    /// is closed and bStocks trade on thin markets. During the session the price is the real one.
    pub solo_cerrada: bool,
    /// The New York market is closed now (nights, weekends, holidays).
    pub fuera_de_horario: bool,
    /// The stock's price on a 24/7 market (USD), if one was read.
    pub senal_usd: Option<f64>,
}

impl Parametros {
    /// The drop that applies to this position.
    pub fn caida_para(&self, x: &Posicion) -> f64 {
        if self.solo_cerrada && x.abierta != Some(false) && !self.fuera_de_horario { 0.0 } else { self.caida_pct }
    }

    /// What the forecast price is multiplied by because of the 24/7 market: only off-hours (New
    /// York closed or the stock switched off) and only if that market trades lower than Lista.
    pub fn factor_senal(&self, x: &Posicion) -> Option<f64> {
        if !(self.fuera_de_horario || x.abierta == Some(false)) {
            return None;
        }
        senales::factor(a_f64(x.precio_usd?, shield_lista::cadena::DECIMALES_PRECIO), self.senal_usd?)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    /// Repay `repago` now: the forecast LTV is above the trigger.
    Defender,
    /// Below the trigger: nothing to do.
    Vigilar,
    SinDeuda,
    /// The LTV cannot be computed (no price, or the collateral is worth nothing).
    SinPrecio,
    /// A market with a broker: only the broker can repay, so a vault cannot help.
    ConBroker,
}

impl Decision {
    /// The key in the agent's JSON (kept as is: the agent and the website read it).
    pub fn clave(&self) -> &'static str {
        match self {
            Decision::Defender => "defender",
            Decision::Vigilar => "vigilar",
            Decision::SinDeuda => "sin_deuda",
            Decision::SinPrecio => "sin_precio",
            Decision::ConBroker => "con_broker",
        }
    }

    /// The name shown to people.
    pub fn en(&self) -> &'static str {
        match self {
            Decision::Defender => "defend",
            Decision::Vigilar => "watch",
            Decision::SinDeuda => "no debt",
            Decision::SinPrecio => "no price",
            Decision::ConBroker => "market has a broker",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Plan {
    pub disparo: U256,
    pub objetivo: U256,
    pub ltv: Option<U256>,
    /// Forecast price (1e36 scale, in the loan token) and the LTV at that price.
    pub precio_previsto: Option<U256>,
    pub ltv_previsto: Option<U256>,
    pub defensa: Option<Defensa>,
    pub decision: Decision,
    /// The 24/7 market's factor applied to the forecast, if it was applied.
    pub factor_senal: Option<f64>,
}

/// Percentage points in WAD: 5.0 -> 0.05e18. Rounded, as in web/abi.js: 8.2 x 1e6 is 8199999.99… as
/// a float, and cutting it would move the target by a millionth of a point.
pub fn puntos(n: f64) -> U256 {
    WAD * U256::from((n.max(0.0) * 1e6).round() as u64) / U256::from(100_000_000u64)
}

/// Price minus a drop in %, with 4 decimals of precision in the drop.
pub fn con_caida(precio: U256, caida_pct: f64) -> U256 {
    let bps = (caida_pct.clamp(0.0, 100.0) * 100.0).round() as u64;
    precio * U256::from(10_000 - bps) / U256::from(10_000u64)
}

/// Price times a factor between 0 and 1, with 6 decimals of precision.
pub fn escalar(precio: U256, factor: f64) -> U256 {
    let ppm = (factor.clamp(0.0, 1.0) * 1e6).round() as u64;
    precio * U256::from(ppm) / U256::from(1_000_000u64)
}

pub fn calcular(x: &Posicion, k: Parametros) -> Plan {
    let disparo = x.lltv.saturating_sub(puntos(k.disparo_puntos));
    let objetivo = x.lltv.saturating_sub(puntos(k.objetivo_puntos));
    let mut plan = Plan { disparo, objetivo, ltv: None, precio_previsto: None, ltv_previsto: None, defensa: None, decision: Decision::SinPrecio, factor_senal: None };
    if x.deuda.is_zero() {
        plan.decision = Decision::SinDeuda;
        return plan;
    }
    let Some(precio) = x.precio else { return plan };
    plan.ltv = defensa::ltv(x.deuda, defensa::valor_colateral(x.colateral, precio));
    plan.factor_senal = k.factor_senal(x);
    let base = plan.factor_senal.map_or(precio, |f| escalar(precio, f));
    let previsto = con_caida(base, k.caida_para(x));
    let valor = defensa::valor_colateral(x.colateral, previsto);
    plan.precio_previsto = Some(previsto);
    let Some(ltv_previsto) = defensa::ltv(x.deuda, valor) else { return plan };
    plan.ltv_previsto = Some(ltv_previsto);
    let def = defensa::repago(x.deuda, valor, objetivo, x.prestamo_minimo.unwrap_or(U256::ZERO));
    plan.defensa = Some(def);
    plan.decision = if x.broker.is_some() {
        Decision::ConBroker
    } else if ltv_previsto >= disparo && !def.repago.is_zero() {
        Decision::Defender
    } else {
        Decision::Vigilar
    };
    plan
}

fn dec(x: U256, d: u8) -> String {
    // exact decimal string, without going through f64
    let s = x.to_string();
    let d = d as usize;
    if d == 0 {
        return s;
    }
    let s = format!("{s:0>width$}", width = d + 1);
    let (e, f) = s.split_at(s.len() - d);
    let f = f.trim_end_matches('0');
    if f.is_empty() { e.to_string() } else { format!("{e}.{f}") }
}

fn pct(x: U256) -> f64 {
    (a_f64(x, 18) * 1e6).round() / 1e4
}

/// Moolah's 1e36-scale price -> whole loan-token units per whole collateral unit.
fn precio_legible(p: U256, dec_colateral: u8, dec_prestado: u8) -> f64 {
    a_f64(p, 36 + dec_prestado as u32 - dec_colateral as u32)
}

pub fn json(x: &Posicion, mercado: B256, prestatario: Address, k: Parametros, p: &Plan, bloque: u64, senal: Option<&Precio24>) -> Value {
    let lista_usd = x.precio_usd.map(|u| a_f64(u, shield_lista::cadena::DECIMALES_PRECIO));
    let def = p.defensa.unwrap_or(Defensa { repago: U256::ZERO, total: false, resto: x.deuda });
    json!({
        "formato": 1,
        "bloque": bloque,
        "mercado": mercado.to_string(),
        "prestatario": prestatario.to_checksum(None),
        "colateral": { "token": x.colateral_token.to_checksum(None), "simbolo": x.colateral_simbolo, "decimales": x.dec_colateral, "cantidad": dec(x.colateral, x.dec_colateral), "cantidad_raw": x.colateral.to_string() },
        "prestado": { "token": x.prestado.to_checksum(None), "simbolo": x.prestado_simbolo, "decimales": x.dec_prestado },
        "accion_abierta": x.abierta,
        "fuera_de_horario": k.fuera_de_horario,
        "mercado_de_acciones": x.es_mercado_de_acciones,
        "deuda": dec(x.deuda, x.dec_prestado),
        "deuda_raw": x.deuda.to_string(),
        "precio": x.precio.map(|v| precio_legible(v, x.dec_colateral, x.dec_prestado)),
        // the exact readings: with them anyone can recompute this plan (the published decision does)
        "precio_raw": x.precio.map(|v| v.to_string()),
        "precio_de": x.precio_de,
        "caida_pct": k.caida_para(x),
        "caida_pedida_pct": k.caida_pct,
        "precio_previsto": p.precio_previsto.map(|v| precio_legible(v, x.dec_colateral, x.dec_prestado)),
        "lltv_pct": pct(x.lltv),
        "lltv_raw": x.lltv.to_string(),
        "disparo_pct": pct(p.disparo),
        "objetivo_pct": pct(p.objetivo),
        "ltv_pct": p.ltv.map(pct),
        "ltv_previsto_pct": p.ltv_previsto.map(pct),
        "repago": dec(def.repago, x.dec_prestado),
        "repago_raw": def.repago.to_string(),
        "repago_total": def.total,
        "deuda_despues": dec(def.resto, x.dec_prestado),
        "prestamo_minimo_raw": x.prestamo_minimo.map(|m| m.to_string()),
        "incentivo_pct": (a_f64(defensa::factor_incentivo(x.lltv), 18) - 1.0) * 100.0,
        "broker": x.broker.map(|b| b.to_checksum(None)),
        "liquidadores_en_lista_blanca": x.liquidadores,
        "decision": p.decision.clave(),
        "senal": senal.map(|s| json!({
            "mercado": s.mercado,
            "precio_usd": s.marca,
            "lista_usd": lista_usd,
            "diferencia_pct": lista_usd.map(|l| (senales::diferencia_pct(l, s.marca) * 100.0).round() / 100.0),
            "volumen_24h_usd": s.volumen_usd.round(),
            "usada": p.factor_senal.is_some(),
            "factor": p.factor_senal,
        })),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloy::primitives::address;

    const E18: u128 = 1_000_000_000_000_000_000;

    fn pos(deuda_usdt: u128, precio_usd: u128) -> Posicion {
        Posicion {
            colateral_token: address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436"),
            prestado: address!("55d398326f99059fF775485246999027B3197955"),
            colateral_simbolo: "NVDAB".into(),
            prestado_simbolo: "USDT".into(),
            dec_colateral: 18,
            dec_prestado: 18,
            colateral: U256::from(1000 * E18),
            deuda: U256::from(deuda_usdt * E18),
            lltv: U256::from(625u64) * WAD / U256::from(1000u64),
            // 1e36 scale with the same decimals: price * 1e36
            precio: Some(U256::from(precio_usd) * U256::from(10u64).pow(U256::from(36u64))),
            precio_de: "Moolah",
            precio_usd: Some(U256::from(precio_usd) * U256::from(100_000_000u64)),
            abierta: Some(false),
            oraculo: Address::ZERO,
            es_mercado_de_acciones: true,
            prestamo_minimo: Some(U256::from(15 * E18)),
            broker: None,
            liquidadores: Some(0),
        }
    }

    const K: Parametros = Parametros { disparo_puntos: 5.0, objetivo_puntos: 10.0, caida_pct: 0.0, solo_cerrada: false, fuera_de_horario: false, senal_usd: None };

    #[test]
    fn spec_example_at_todays_price() {
        // 85,000 of debt, 1,000 shares at 145: LTV 58.6 %, above the trigger (57.5 %)
        let p = calcular(&pos(85_000, 145), K);
        assert_eq!(p.decision, Decision::Defender);
        assert_eq!(p.defensa.unwrap().repago, U256::from(8_875 * E18));
        let j = json(&pos(85_000, 145), B256::ZERO, Address::ZERO, K, &p, 1, None);
        assert_eq!(j["repago"], "8875");
        assert_eq!(j["decision"], "defender");
        assert_eq!(j["ltv_previsto_pct"], 58.6207);
    }

    #[test]
    fn the_forecast_drop_defends_earlier() {
        // 75,000 at 145: 51.7 %, below the trigger; with a 17.24 % drop (to 120) 12,000 must be repaid
        let sin = calcular(&pos(75_000, 145), K);
        assert_eq!(sin.decision, Decision::Vigilar);
        let caida = (145.0 - 120.0) / 145.0 * 100.0;
        let con = calcular(&pos(75_000, 145), Parametros { caida_pct: caida, ..K });
        assert_eq!(con.decision, Decision::Defender);
        let r = con.defensa.unwrap().repago;
        // the drop is rounded to hundredths of a point: 120.0 +- 0.01
        let esperado = 75_000.0 - 0.525 * 1000.0 * 120.0;
        assert!((a_f64(r, 18) - esperado).abs() < 12.0, "{}", a_f64(r, 18));
    }

    #[test]
    fn the_drop_applies_only_off_hours() {
        let k = Parametros { caida_pct: 20.0, solo_cerrada: true, ..K };
        let mut x = pos(75_000, 145);
        x.abierta = Some(true);
        let p = calcular(&x, k);
        assert_eq!(p.precio_previsto, x.precio);
        assert_eq!(p.decision, Decision::Vigilar);
        x.abierta = Some(false);
        assert_eq!(calcular(&x, k).decision, Decision::Defender);
        let j = json(&x, B256::ZERO, Address::ZERO, k, &calcular(&x, k), 1, None);
        assert_eq!(j["caida_pct"], 20.0);
        x.abierta = Some(true);
        assert_eq!(json(&x, B256::ZERO, Address::ZERO, k, &calcular(&x, k), 1, None)["caida_pct"], 0.0);
        // with the stock open on Lista but Wall Street closed, the drop applies too
        let k = Parametros { fuera_de_horario: true, ..k };
        assert_eq!(calcular(&x, k).decision, Decision::Defender);
        let j = json(&x, B256::ZERO, Address::ZERO, k, &calcular(&x, k), 1, None);
        assert_eq!((j["caida_pct"].as_f64(), j["fuera_de_horario"].as_bool()), (Some(20.0), Some(true)));
    }

    #[test]
    fn a_lower_24_7_price_defends_earlier_off_hours_only() {
        // 75,000 at 145 (51.7 %) is below the 57.5 % trigger. Off-hours, the perpetual trades at
        // 129.05 (11 % lower): the forecast starts there (58.1 %) and a defense is due.
        let x = pos(75_000, 145);
        let senal = Precio24 { mercado: "xyz:NVDA".into(), marca: 129.05, oraculo: None, volumen_usd: 5e6 };
        let k = Parametros { fuera_de_horario: true, senal_usd: Some(129.05), ..K };
        let p = calcular(&x, k);
        assert!((p.factor_senal.unwrap() - 0.89).abs() < 1e-9);
        assert_eq!(p.decision, Decision::Defender);
        let j = json(&x, B256::ZERO, Address::ZERO, k, &p, 1, Some(&senal));
        assert_eq!((j["senal"]["usada"].as_bool(), j["senal"]["diferencia_pct"].as_f64()), (Some(true), Some(-11.0)));
        assert!((j["precio_previsto"].as_f64().unwrap() - 129.05).abs() < 1e-6);
        // during the New York session (and with the stock open on Lista) it is ignored
        let mut abierta = pos(75_000, 145);
        abierta.abierta = Some(true);
        let k_sesion = Parametros { fuera_de_horario: false, ..k };
        assert_eq!(calcular(&abierta, k_sesion).factor_senal, None);
        assert_eq!(calcular(&abierta, k_sesion).decision, Decision::Vigilar);
        // a higher 24/7 price changes nothing
        let alto = Parametros { senal_usd: Some(160.0), ..k };
        assert_eq!(calcular(&x, alto).factor_senal, None);
        assert_eq!(calcular(&x, alto).precio_previsto, x.precio);
        // with the drop, both apply: 130.5 minus 10 %
        let ambos = calcular(&x, Parametros { caida_pct: 10.0, ..k });
        assert_eq!(ambos.precio_previsto, Some(con_caida(escalar(x.precio.unwrap(), 0.89), 10.0)));
    }

    /// The browser recomputes a rescue's decision with its own copy of this math (web/abi.js). Both are
    /// checked against the same file of plans, so they cannot drift apart: see agente/test/decision.test.mjs.
    #[test]
    fn the_browser_and_the_watcher_compute_the_same_plans() {
        let ruta = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/planes.json");
        let casos: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(ruta).unwrap()).unwrap();
        assert!(casos.len() >= 200, "{} plans", casos.len());
        let u = |v: &Value| v.as_str().unwrap().parse::<U256>().unwrap();
        let mut defiende = 0;
        for (i, c) in casos.iter().enumerate() {
            let e = &c["entrada"];
            let mut x = pos(1, 1);
            x.colateral = u(&e["colateral"]);
            x.deuda = u(&e["deuda"]);
            x.precio = Some(u(&e["precio"]));
            x.lltv = u(&e["lltv"]);
            x.prestamo_minimo = Some(u(&e["minimo"]));
            // the 24/7 price that gives this factor, on a stock at 1,000 USD (its price in dollars does
            // not enter the plan by any other way)
            x.precio_usd = Some(U256::from(1000u64) * U256::from(100_000_000u64));
            let factor = e["factor"].as_f64();
            let k = Parametros {
                disparo_puntos: e["disparoPuntos"].as_f64().unwrap(),
                objetivo_puntos: e["objetivoPuntos"].as_f64().unwrap(),
                caida_pct: e["caidaPct"].as_f64().unwrap(),
                solo_cerrada: false,
                fuera_de_horario: true,
                senal_usd: factor.map(|f| 1000.0 * f),
            };
            let p = calcular(&x, k);
            assert_eq!(p.factor_senal.is_some(), factor.is_some(), "plan {i}: the 24/7 price is used in both");
            let s = &c["plan"];
            assert_eq!(p.decision.clave(), s["decision"].as_str().unwrap(), "plan {i}");
            assert_eq!(p.ltv.unwrap(), u(&s["ltv"]), "plan {i}: LTV");
            assert_eq!(p.ltv_previsto.unwrap(), u(&s["ltvPrevisto"]), "plan {i}: forecast LTV");
            assert_eq!(p.defensa.unwrap().repago, u(&s["repago"]), "plan {i}: repayment");
            assert_eq!(p.defensa.unwrap().total, s["total"].as_bool().unwrap(), "plan {i}: whole debt");
            defiende += (p.decision == Decision::Defender) as usize;
        }
        assert!(defiende > 50 && defiende < casos.len() - 50, "{defiende} of {} defend", casos.len());
    }

    #[test]
    fn no_debt_no_price_and_broker() {
        assert_eq!(calcular(&pos(0, 145), K).decision, Decision::SinDeuda);
        let mut x = pos(85_000, 145);
        x.precio = None;
        assert_eq!(calcular(&x, K).decision, Decision::SinPrecio);
        let mut x = pos(85_000, 145);
        x.broker = Some(address!("00000000000000000000000000000000000000b0"));
        assert_eq!(calcular(&x, K).decision, Decision::ConBroker);
    }

    #[test]
    fn exact_decimals() {
        assert_eq!(dec(U256::from(8_875 * E18), 18), "8875");
        assert_eq!(dec(U256::from(1u64), 18), "0.000000000000000001");
        assert_eq!(dec(U256::from(1_500_000u64), 6), "1.5");
        assert_eq!(dec(U256::ZERO, 18), "0");
        assert_eq!(con_caida(U256::from(10_000u64), 12.5), U256::from(8_750u64));
    }
}
