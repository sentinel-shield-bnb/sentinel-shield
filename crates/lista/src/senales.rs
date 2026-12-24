//! 24/7 price signals for bStocks: Hyperliquid's HIP-3 stock perpetuals (trade[XYZ]'s `xyz` dex),
//! which trade around the clock on an order book while Wall Street is closed.
//!
//! Shield uses them only to defend earlier. Off-hours, if the perpetual trades below Lista's
//! oracle, the forecast starts from the perpetual's price; if it trades above, nothing changes. A
//! wrong or manipulated print can therefore only make Shield repay part of the owner's own debt
//! early, never hold a defense back. Gaps beyond `TOPE_PCT` are capped.

use alloy::transports::http::reqwest;
use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::time::Duration;

/// Hyperliquid's public info endpoint (no key).
pub const HYPERLIQUID_INFO: &str = "https://api.hyperliquid.xyz/info";
/// trade[XYZ]'s HIP-3 dex: single stocks, indices and commodities.
pub const DEX_POR_DEFECTO: &str = "xyz";
/// A 24/7 market counts only if it traded this much in the last 24 hours (USD notional).
pub const VOLUMEN_MINIMO_USD: f64 = 100_000.0;
/// A signal older than this is ignored.
pub const FRESCA_MS: i64 = 5 * 60_000;
/// Gaps smaller than this are noise: the forecast keeps Lista's price.
pub const MINIMO_PCT: f64 = 0.5;
/// Gaps beyond this are capped (a bad print cannot move the forecast further).
pub const TOPE_PCT: f64 = 25.0;

/// A perpetual's state: mark price (what Hyperliquid itself uses for margin and liquidations),
/// oracle price and 24-hour notional volume, all in USD.
#[derive(Debug, Clone, PartialEq)]
pub struct Precio24 {
    pub mercado: String,
    pub marca: f64,
    pub oraculo: Option<f64>,
    pub volumen_usd: f64,
}

/// The stock's ticker from a bStock's symbol: NVDAB -> NVDA, MUB -> MU.
pub fn ticker(simbolo: &str) -> Option<&str> {
    let s = simbolo.strip_suffix('B')?;
    (!s.is_empty() && s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '.')).then_some(s)
}

fn numero(v: &Value) -> Option<f64> {
    match v {
        Value::String(s) => s.parse().ok(),
        Value::Number(n) => n.as_f64(),
        _ => None,
    }
    .filter(|x: &f64| x.is_finite())
}

/// Reads a `metaAndAssetCtxs` answer: `[meta, contexts]`, one context per universe entry.
pub fn leer(json: &str) -> Result<Vec<Precio24>> {
    let v: Value = serde_json::from_str(json).context("Hyperliquid's answer is not JSON")?;
    let (Some(universo), Some(ctxs)) = (v[0]["universe"].as_array(), v[1].as_array()) else {
        bail!("Hyperliquid's answer has no universe or contexts");
    };
    Ok(universo
        .iter()
        .zip(ctxs)
        .filter(|(u, _)| u["isDelisted"].as_bool() != Some(true))
        .filter_map(|(u, c)| {
            Some(Precio24 {
                mercado: u["name"].as_str()?.to_string(),
                marca: numero(&c["markPx"]).filter(|x| *x > 0.0)?,
                oraculo: numero(&c["oraclePx"]).filter(|x| *x > 0.0),
                volumen_usd: numero(&c["dayNtlVlm"]).unwrap_or(0.0),
            })
        })
        .collect())
}

/// The perpetual of a bStock on a dex (`xyz:NVDA` for NVDAB), if it trades enough.
pub fn buscar<'a>(precios: &'a [Precio24], simbolo: &str, dex: &str) -> Option<&'a Precio24> {
    let t = ticker(simbolo)?;
    let nombre = if dex.is_empty() { t.to_string() } else { format!("{dex}:{t}") };
    precios.iter().find(|p| p.mercado.eq_ignore_ascii_case(&nombre) && p.volumen_usd >= VOLUMEN_MINIMO_USD)
}

/// Asks Hyperliquid for a dex's perpetuals: one request, 10 s at most, or 30 behind the door
/// (`SHIELD_PUERTA`), where a first connection through the mixnet takes several.
pub async fn pedir(dex: &str) -> Result<Vec<Precio24>> {
    let cuerpo = if dex.is_empty() { r#"{"type":"metaAndAssetCtxs"}"#.to_string() } else { format!(r#"{{"type":"metaAndAssetCtxs","dex":"{dex}"}}"#) };
    let r = reqwest::Client::new()
        .post(HYPERLIQUID_INFO)
        .header("content-type", "application/json")
        .body(cuerpo)
        .timeout(Duration::from_secs(if std::env::var_os("SHIELD_PUERTA").is_some() { 30 } else { 10 }))
        .send()
        .await
        .context("Hyperliquid does not answer")?;
    if !r.status().is_success() {
        bail!("Hyperliquid answers HTTP {}", r.status().as_u16());
    }
    leer(&r.text().await?)
}

/// The 24/7 price against Lista's, in %: -3.2 means the perpetual trades 3.2 % lower.
pub fn diferencia_pct(lista_usd: f64, senal_usd: f64) -> f64 {
    (senal_usd / lista_usd - 1.0) * 100.0
}

/// What the forecast price is multiplied by: below 1 only if the 24/7 market trades at least
/// `MINIMO_PCT` lower, and never below 1 - `TOPE_PCT` %.
pub fn factor(lista_usd: f64, senal_usd: f64) -> Option<f64> {
    if !(lista_usd > 0.0 && senal_usd > 0.0) {
        return None;
    }
    let d = diferencia_pct(lista_usd, senal_usd);
    (d <= -MINIMO_PCT).then(|| 1.0 - d.abs().min(TOPE_PCT) / 100.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const RESPUESTA: &str = r#"[
      {"universe":[
        {"szDecimals":3,"name":"xyz:NVDA","maxLeverage":20,"marginTableId":20,"onlyIsolated":true},
        {"szDecimals":2,"name":"xyz:TSLA","maxLeverage":20},
        {"szDecimals":2,"name":"xyz:MU","maxLeverage":10},
        {"szDecimals":2,"name":"xyz:OLD","maxLeverage":10,"isDelisted":true}
      ],"marginTables":[],"collateralToken":0},
      [
        {"funding":"0.0000125","openInterest":"1234.5","prevDayPx":"181.1","dayNtlVlm":"98765432.1","premium":null,"oraclePx":"180.95","markPx":"180.9","midPx":"180.91","impactPxs":null,"dayBaseVlm":"545000.0"},
        {"funding":"0","openInterest":"10","prevDayPx":"420.0","dayNtlVlm":"2500000","premium":"0.0001","oraclePx":"419.5","markPx":"418.2","midPx":null,"impactPxs":["418.1","418.3"]},
        {"funding":"0","openInterest":"1","prevDayPx":"95.0","dayNtlVlm":"1200.5","oraclePx":"95.1","markPx":"95.2","midPx":"95.2"},
        {"funding":"0","openInterest":"0","prevDayPx":"1","dayNtlVlm":"999999999","oraclePx":"1","markPx":"1","midPx":"1"}
      ]
    ]"#;

    #[test]
    fn tickers_from_bstock_symbols() {
        assert_eq!(ticker("NVDAB"), Some("NVDA"));
        assert_eq!(ticker("MUB"), Some("MU"));
        assert_eq!(ticker("B"), None);
        assert_eq!(ticker("USDT"), None);
        assert_eq!(ticker("nvdab"), None);
    }

    #[test]
    fn reads_hyperliquid_and_finds_liquid_markets() {
        let v = leer(RESPUESTA).unwrap();
        assert_eq!(v.len(), 3, "the delisted market is dropped");
        assert_eq!(v[0], Precio24 { mercado: "xyz:NVDA".into(), marca: 180.9, oraculo: Some(180.95), volumen_usd: 98_765_432.1 });
        assert_eq!(buscar(&v, "NVDAB", "xyz").map(|p| p.marca), Some(180.9));
        assert_eq!(buscar(&v, "TSLAB", "xyz").map(|p| p.marca), Some(418.2));
        // MU trades too little to count; SNDK is not listed
        assert!(buscar(&v, "MUB", "xyz").is_none());
        assert!(buscar(&v, "SNDKB", "xyz").is_none());
        assert!(leer("{}").is_err());
        assert!(leer("not json").is_err());
    }

    #[test]
    fn the_signal_only_lowers_the_forecast_and_is_capped() {
        // 3 % lower: the forecast starts 3 % lower
        assert!((factor(100.0, 97.0).unwrap() - 0.97).abs() < 1e-12);
        // higher, or within noise: no change
        assert_eq!(factor(100.0, 104.0), None);
        assert_eq!(factor(100.0, 99.7), None);
        // a 40 % print is capped at 25 %
        assert!((factor(100.0, 60.0).unwrap() - 0.75).abs() < 1e-12);
        assert_eq!(factor(0.0, 50.0), None);
        assert!((diferencia_pct(200.0, 190.0) + 5.0).abs() < 1e-12);
    }
}
