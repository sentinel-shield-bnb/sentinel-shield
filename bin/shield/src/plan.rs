//! Plan de defensa de un prestamo: cuanto repagar y si toca hacerlo ya.
//!
//! Lo calcula el vigia a partir de la posicion leida en Moolah, y el agente de NEAR Intents lo lee
//! en JSON (`shield posicion --json`). Es una funcion pura: se prueba sin cadena.
//!
//! Con `caida_pct`, el LTV y el repago se calculan a un precio de reapertura previsto
//! (precio actual menos esa caida). Asi se defiende con la accion cerrada, antes de que el
//! precio llegue al oraculo y la posicion se pueda liquidar.

use alloy::primitives::{Address, B256, U256};
use serde_json::{json, Value};
use shield_lista::defensa::{self, a_f64, Defensa, WAD};
use shield_lista::lectura::Posicion;

/// Puntos (en %) por debajo del LLTV para el disparo y el objetivo, y caida de precio prevista.
#[derive(Debug, Clone, Copy)]
pub struct Parametros {
    pub disparo_puntos: f64,
    pub objetivo_puntos: f64,
    pub caida_pct: f64,
    /// Aplicar la caida solo si la accion esta cerrada (con el mercado abierto, el precio es el real).
    pub solo_cerrada: bool,
}

impl Parametros {
    /// La caida que vale para esta posicion.
    pub fn caida_para(&self, x: &Posicion) -> f64 {
        if self.solo_cerrada && x.abierta != Some(false) { 0.0 } else { self.caida_pct }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    /// Repagar `repago` ya: el LTV previsto pasa del disparo.
    Defender,
    /// Por debajo del disparo: nada que hacer.
    Vigilar,
    SinDeuda,
    /// No se puede calcular el LTV (sin precio, o el colateral no vale nada).
    SinPrecio,
    /// Mercado con broker: solo el broker puede repagar, una vault no sirve.
    ConBroker,
}

impl Decision {
    pub fn clave(&self) -> &'static str {
        match self {
            Decision::Defender => "defender",
            Decision::Vigilar => "vigilar",
            Decision::SinDeuda => "sin_deuda",
            Decision::SinPrecio => "sin_precio",
            Decision::ConBroker => "con_broker",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Plan {
    pub disparo: U256,
    pub objetivo: U256,
    pub ltv: Option<U256>,
    /// Precio previsto (escala 1e36, en el token prestado) y LTV a ese precio.
    pub precio_previsto: Option<U256>,
    pub ltv_previsto: Option<U256>,
    pub defensa: Option<Defensa>,
    pub decision: Decision,
}

/// Puntos porcentuales en WAD: 5.0 -> 0,05e18.
pub fn puntos(n: f64) -> U256 {
    WAD * U256::from((n.max(0.0) * 1e6) as u64) / U256::from(100_000_000u64)
}

/// Precio menos una caida en %, con 4 decimales de precision en la caida.
pub fn con_caida(precio: U256, caida_pct: f64) -> U256 {
    let bps = (caida_pct.clamp(0.0, 100.0) * 100.0).round() as u64;
    precio * U256::from(10_000 - bps) / U256::from(10_000u64)
}

pub fn calcular(x: &Posicion, k: Parametros) -> Plan {
    let disparo = x.lltv.saturating_sub(puntos(k.disparo_puntos));
    let objetivo = x.lltv.saturating_sub(puntos(k.objetivo_puntos));
    let mut plan = Plan { disparo, objetivo, ltv: None, precio_previsto: None, ltv_previsto: None, defensa: None, decision: Decision::SinPrecio };
    if x.deuda.is_zero() {
        plan.decision = Decision::SinDeuda;
        return plan;
    }
    let Some(precio) = x.precio else { return plan };
    plan.ltv = defensa::ltv(x.deuda, defensa::valor_colateral(x.colateral, precio));
    let previsto = con_caida(precio, k.caida_para(x));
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
    // cadena decimal exacta, sin pasar por f64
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

/// Precio en escala 1e36 de Moolah -> unidades enteras del token prestado por unidad entera del colateral.
fn precio_legible(p: U256, dec_colateral: u8, dec_prestado: u8) -> f64 {
    a_f64(p, 36 + dec_prestado as u32 - dec_colateral as u32)
}

pub fn json(x: &Posicion, mercado: B256, prestatario: Address, k: Parametros, p: &Plan, bloque: u64) -> Value {
    let def = p.defensa.unwrap_or(Defensa { repago: U256::ZERO, total: false, resto: x.deuda });
    json!({
        "formato": 1,
        "bloque": bloque,
        "mercado": mercado.to_string(),
        "prestatario": prestatario.to_checksum(None),
        "colateral": { "token": x.colateral_token.to_checksum(None), "simbolo": x.colateral_simbolo, "decimales": x.dec_colateral, "cantidad": dec(x.colateral, x.dec_colateral) },
        "prestado": { "token": x.prestado.to_checksum(None), "simbolo": x.prestado_simbolo, "decimales": x.dec_prestado },
        "accion_abierta": x.abierta,
        "mercado_de_acciones": x.es_mercado_de_acciones,
        "deuda": dec(x.deuda, x.dec_prestado),
        "deuda_raw": x.deuda.to_string(),
        "precio": x.precio.map(|v| precio_legible(v, x.dec_colateral, x.dec_prestado)),
        "precio_de": x.precio_de,
        "caida_pct": k.caida_para(x),
        "caida_pedida_pct": k.caida_pct,
        "precio_previsto": p.precio_previsto.map(|v| precio_legible(v, x.dec_colateral, x.dec_prestado)),
        "lltv_pct": pct(x.lltv),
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
            // escala 1e36 con los mismos decimales: precio * 1e36
            precio: Some(U256::from(precio_usd) * U256::from(10u64).pow(U256::from(36u64))),
            precio_de: "Moolah",
            abierta: Some(false),
            oraculo: Address::ZERO,
            es_mercado_de_acciones: true,
            prestamo_minimo: Some(U256::from(15 * E18)),
            broker: None,
            liquidadores: Some(0),
        }
    }

    const K: Parametros = Parametros { disparo_puntos: 5.0, objetivo_puntos: 10.0, caida_pct: 0.0, solo_cerrada: false };

    #[test]
    fn ejemplo_de_la_spec_al_precio_actual() {
        // 85.000 de deuda, 1.000 acciones a 145: LTV 58,6 %, por encima del disparo (57,5 %)
        let p = calcular(&pos(85_000, 145), K);
        assert_eq!(p.decision, Decision::Defender);
        assert_eq!(p.defensa.unwrap().repago, U256::from(8_875 * E18));
        let j = json(&pos(85_000, 145), B256::ZERO, Address::ZERO, K, &p, 1);
        assert_eq!(j["repago"], "8875");
        assert_eq!(j["decision"], "defender");
        assert_eq!(j["ltv_previsto_pct"], 58.6207);
    }

    #[test]
    fn con_la_caida_prevista_defiende_antes() {
        // 75.000 a 145: 51,7 %, por debajo del disparo; con una caida del 17,24 % (a 120) toca repagar 12.000
        let sin = calcular(&pos(75_000, 145), K);
        assert_eq!(sin.decision, Decision::Vigilar);
        let caida = (145.0 - 120.0) / 145.0 * 100.0;
        let con = calcular(&pos(75_000, 145), Parametros { caida_pct: caida, ..K });
        assert_eq!(con.decision, Decision::Defender);
        let r = con.defensa.unwrap().repago;
        // la caida se redondea a centesimas de punto: 120,0 +- 0,01
        let esperado = 75_000.0 - 0.525 * 1000.0 * 120.0;
        assert!((a_f64(r, 18) - esperado).abs() < 12.0, "{}", a_f64(r, 18));
    }

    #[test]
    fn la_caida_solo_con_la_accion_cerrada() {
        let k = Parametros { caida_pct: 20.0, solo_cerrada: true, ..K };
        let mut x = pos(75_000, 145);
        x.abierta = Some(true);
        let p = calcular(&x, k);
        assert_eq!(p.precio_previsto, x.precio);
        assert_eq!(p.decision, Decision::Vigilar);
        x.abierta = Some(false);
        assert_eq!(calcular(&x, k).decision, Decision::Defender);
        let j = json(&x, B256::ZERO, Address::ZERO, k, &calcular(&x, k), 1);
        assert_eq!(j["caida_pct"], 20.0);
        x.abierta = Some(true);
        assert_eq!(json(&x, B256::ZERO, Address::ZERO, k, &calcular(&x, k), 1)["caida_pct"], 0.0);
    }

    #[test]
    fn sin_deuda_sin_precio_y_con_broker() {
        assert_eq!(calcular(&pos(0, 145), K).decision, Decision::SinDeuda);
        let mut x = pos(85_000, 145);
        x.precio = None;
        assert_eq!(calcular(&x, K).decision, Decision::SinPrecio);
        let mut x = pos(85_000, 145);
        x.broker = Some(address!("00000000000000000000000000000000000000b0"));
        assert_eq!(calcular(&x, K).decision, Decision::ConBroker);
    }

    #[test]
    fn decimales_exactos() {
        assert_eq!(dec(U256::from(8_875 * E18), 18), "8875");
        assert_eq!(dec(U256::from(1u64), 18), "0.000000000000000001");
        assert_eq!(dec(U256::from(1_500_000u64), 6), "1.5");
        assert_eq!(dec(U256::ZERO, 18), "0");
        assert_eq!(con_caida(U256::from(10_000u64), 12.5), U256::from(8_750u64));
    }
}
