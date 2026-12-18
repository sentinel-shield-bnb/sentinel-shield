//! A defense's math: how much to repay to bring a Moolah loan back to a target LTV. Integer
//! arithmetic, with the contract's own rounding where it matters.
//!
//! Repaying sells no collateral and pays no incentive, so the repayment that leaves the LTV at
//! target T, with debt D and collateral worth V, is R = D - T x V.

use alloy::primitives::U256;

pub const WAD: U256 = U256::from_limbs([1_000_000_000_000_000_000, 0, 0, 0]);
const ACCIONES_VIRTUALES: u64 = 1_000_000;
const ACTIVOS_VIRTUALES: u64 = 1;

fn escala_precio() -> U256 {
    U256::from(10u64).pow(U256::from(36u64))
}

fn mul_div_abajo(x: U256, y: U256, d: U256) -> U256 {
    x * y / d
}

fn mul_div_arriba(x: U256, y: U256, d: U256) -> U256 {
    (x * y + (d - U256::from(1u64))) / d
}

/// Debt shares to assets, rounding up (Moolah's `toAssetsUp`).
pub fn deuda_de(participaciones: U256, total_activos: U256, total_participaciones: U256) -> U256 {
    mul_div_arriba(
        participaciones,
        total_activos + U256::from(ACTIVOS_VIRTUALES),
        total_participaciones + U256::from(ACCIONES_VIRTUALES),
    )
}

/// Collateral price in loan-token units, scaled to 1e36 as in Moolah:
/// 10^(36 + loan decimals - collateral decimals) x collateral price / loan price.
pub fn precio_mercado(precio_colateral: U256, precio_prestado: U256, dec_colateral: u8, dec_prestado: u8) -> Option<U256> {
    if precio_prestado.is_zero() {
        return None;
    }
    let exp = 36i32 + dec_prestado as i32 - dec_colateral as i32;
    if !(0..=72).contains(&exp) {
        return None;
    }
    Some(mul_div_abajo(U256::from(10u64).pow(U256::from(exp as u64)), precio_colateral, precio_prestado))
}

/// Collateral value in loan-token units.
pub fn valor_colateral(colateral: U256, precio: U256) -> U256 {
    mul_div_abajo(colateral, precio, escala_precio())
}

/// LTV in WAD (rounded up). `None` if the collateral is worth nothing.
pub fn ltv(deuda: U256, valor: U256) -> Option<U256> {
    (!valor.is_zero()).then(|| mul_div_arriba(deuda, WAD, valor))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Defensa {
    /// What must be repaid, in loan-token units (0 if already below the target).
    pub repago: U256,
    /// true if the whole debt is repaid (because the rest would be below the minimum loan).
    pub total: bool,
    /// Debt left after the repayment.
    pub resto: U256,
}

/// The repayment that leaves the LTV at `objetivo` (target, WAD) or below. Moolah does not allow the
/// remaining debt below `prestamo_minimo` (the minimum loan): then the whole debt is repaid.
pub fn repago(deuda: U256, valor: U256, objetivo: U256, prestamo_minimo: U256) -> Defensa {
    let deuda_objetivo = mul_div_abajo(valor, objetivo, WAD);
    if deuda <= deuda_objetivo {
        return Defensa { repago: U256::ZERO, total: false, resto: deuda };
    }
    let resto = deuda_objetivo;
    if resto < prestamo_minimo {
        return Defensa { repago: deuda, total: true, resto: U256::ZERO };
    }
    Defensa { repago: deuda - resto, total: false, resto }
}

/// Moolah's liquidation incentive factor (as in Morpho), in WAD:
/// min(1.15; 1 / (1 - 0.3 x (1 - LLTV))).
pub fn factor_incentivo(lltv: U256) -> U256 {
    let cursor = WAD * U256::from(3u64) / U256::from(10u64);
    let maximo = WAD * U256::from(115u64) / U256::from(100u64);
    let den = WAD - mul_div_abajo(cursor, WAD - lltv.min(WAD), WAD);
    mul_div_abajo(WAD, WAD, den).min(maximo)
}

/// An integer with decimals as a floating-point number, for display.
pub fn a_f64(x: U256, decimales: u32) -> f64 {
    x.to_string().parse::<f64>().unwrap_or(f64::NAN) / 10f64.powi(decimales as i32)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn e18(x: u64) -> U256 {
        U256::from(x) * WAD
    }

    fn pct(x: u64) -> U256 {
        WAD * U256::from(x) / U256::from(1000u64) // tenths of a point: 525 = 52.5 %
    }

    #[test]
    fn price_as_in_moolah() {
        // NVDAB at 145 USD and USDT at 1 USD, both with 18 decimals and prices with 8: 145e36
        let p = precio_mercado(U256::from(145_00000000u64), U256::from(1_00000000u64), 18, 18).unwrap();
        assert_eq!(p, U256::from(145u64) * escala_precio());
        // collateral with 18 decimals and loan token with 6: 145e24
        let p6 = precio_mercado(U256::from(145_00000000u64), U256::from(1_00000000u64), 18, 6).unwrap();
        assert_eq!(p6, U256::from(145u64) * U256::from(10u64).pow(U256::from(24u64)));
        assert_eq!(valor_colateral(e18(1000), p6), U256::from(145_000_000_000u64)); // 145,000 with 6 decimals
        assert!(precio_mercado(U256::from(1u64), U256::ZERO, 18, 18).is_none());
    }

    #[test]
    fn the_spec_example() {
        // 1,000 NVDAB at 145, debt of 85,000 and a 52.5 % target: repayment of 8,875
        let precio = U256::from(145u64) * escala_precio();
        let valor = valor_colateral(e18(1000), precio);
        assert_eq!(valor, e18(145_000));
        let l = ltv(e18(85_000), valor).unwrap();
        assert!(l > pct(586) && l < pct(587)); // 58.6 %
        let d = repago(e18(85_000), valor, pct(525), e18(15));
        assert_eq!(d.repago, e18(8_875));
        assert!(!d.total);
        assert_eq!(d.resto, e18(76_125));
        // after repaying it sits right at the target
        assert_eq!(ltv(d.resto, valor).unwrap(), pct(525));
    }

    #[test]
    fn no_repayment_below_target_and_all_below_minimum() {
        let valor = e18(1000);
        // 40 % LTV with a 52.5 % target: nothing to repay
        assert_eq!(repago(e18(400), valor, pct(525), e18(15)), Defensa { repago: U256::ZERO, total: false, resto: e18(400) });
        // collateral of 20 and debt of 14: the rest (10.5) would be below the minimum of 15, so all is repaid
        let d = repago(e18(14), e18(20), pct(525), e18(15));
        assert!(d.total);
        assert_eq!(d.repago, e18(14));
        assert_eq!(d.resto, U256::ZERO);
        assert!(ltv(e18(1), U256::ZERO).is_none());
    }

    #[test]
    fn debt_rounds_up_and_incentive_as_morpho() {
        // 1e6 shares per asset in a brand-new market: the virtual shares
        assert_eq!(deuda_de(U256::from(1_000_000u64), U256::ZERO, U256::ZERO), U256::from(1u64));
        // 3 shares of 7 over 10 assets: (3 x 11) / (7 + 1e6), rounded up = 1
        assert_eq!(deuda_de(U256::from(3u64), U256::from(10u64), U256::from(7u64)), U256::from(1u64));
        // LLTV 62.5 %: 1 / (1 - 0.3 x 0.375) = 1.12676...; LLTV 77 %: 1.0741...; low LLTV: capped at 1.15
        let f = a_f64(factor_incentivo(pct(625)), 18);
        assert!((f - 1.126_76).abs() < 1e-5, "{f}");
        let f = a_f64(factor_incentivo(pct(770)), 18);
        assert!((f - 1.074_11).abs() < 1e-5, "{f}");
        assert_eq!(a_f64(factor_incentivo(pct(300)), 18), 1.15);
        assert_eq!(a_f64(U256::from(145_50000000u64), 8), 145.5);
    }
}
