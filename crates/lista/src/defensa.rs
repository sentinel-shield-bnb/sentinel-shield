//! Matematica de una defensa: cuanto hay que repagar para devolver un prestamo de Moolah a un
//! LTV objetivo. Aritmetica entera, con los mismos redondeos que el contrato donde importa.
//!
//! Repagar no vende colateral ni paga incentivo, asi que el repago que deja el LTV en el
//! objetivo T, con deuda D y colateral de valor V, es R = D - T x V.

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

/// Participaciones de deuda a activos, redondeando hacia arriba (`toAssetsUp` de Moolah).
pub fn deuda_de(participaciones: U256, total_activos: U256, total_participaciones: U256) -> U256 {
    mul_div_arriba(
        participaciones,
        total_activos + U256::from(ACTIVOS_VIRTUALES),
        total_participaciones + U256::from(ACCIONES_VIRTUALES),
    )
}

/// Precio del colateral en unidades del token prestado, escalado a 1e36 como en Moolah:
/// 10^(36 + decimales del prestado - decimales del colateral) x precio colateral / precio prestado.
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

/// Valor del colateral en unidades del token prestado.
pub fn valor_colateral(colateral: U256, precio: U256) -> U256 {
    mul_div_abajo(colateral, precio, escala_precio())
}

/// LTV en WAD (redondeado hacia arriba). `None` si el colateral no vale nada.
pub fn ltv(deuda: U256, valor: U256) -> Option<U256> {
    (!valor.is_zero()).then(|| mul_div_arriba(deuda, WAD, valor))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Defensa {
    /// Lo que hay que repagar, en unidades del token prestado (0 si ya esta por debajo del objetivo).
    pub repago: U256,
    /// true si se repaga toda la deuda (porque el resto quedaria por debajo del prestamo minimo).
    pub total: bool,
    /// Deuda que queda tras el repago.
    pub resto: U256,
}

/// Repago que deja el LTV en `objetivo` (WAD) o por debajo. Moolah no admite que la deuda
/// restante quede por debajo de `prestamo_minimo`: en ese caso se repaga entera.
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

/// Factor de incentivo de liquidacion de Moolah (igual que en Morpho), en WAD:
/// min(1,15; 1 / (1 - 0,3 x (1 - LLTV))).
pub fn factor_incentivo(lltv: U256) -> U256 {
    let cursor = WAD * U256::from(3u64) / U256::from(10u64);
    let maximo = WAD * U256::from(115u64) / U256::from(100u64);
    let den = WAD - mul_div_abajo(cursor, WAD - lltv.min(WAD), WAD);
    mul_div_abajo(WAD, WAD, den).min(maximo)
}

/// Un entero con decimales como numero de coma flotante, para mostrarlo.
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
        WAD * U256::from(x) / U256::from(1000u64) // decimas de punto: 525 = 52,5 %
    }

    #[test]
    fn precio_como_en_moolah() {
        // NVDAB a 145 USD y USDT a 1 USD, los dos con 18 decimales y precios con 8: 145e36
        let p = precio_mercado(U256::from(145_00000000u64), U256::from(1_00000000u64), 18, 18).unwrap();
        assert_eq!(p, U256::from(145u64) * escala_precio());
        // colateral con 18 decimales y prestado con 6: 145e24
        let p6 = precio_mercado(U256::from(145_00000000u64), U256::from(1_00000000u64), 18, 6).unwrap();
        assert_eq!(p6, U256::from(145u64) * U256::from(10u64).pow(U256::from(24u64)));
        assert_eq!(valor_colateral(e18(1000), p6), U256::from(145_000_000_000u64)); // 145.000 con 6 decimales
        assert!(precio_mercado(U256::from(1u64), U256::ZERO, 18, 18).is_none());
    }

    #[test]
    fn el_ejemplo_de_la_spec() {
        // 1.000 NVDAB a 145, deuda de 85.000 y objetivo del 52,5 %: repago de 8.875
        let precio = U256::from(145u64) * escala_precio();
        let valor = valor_colateral(e18(1000), precio);
        assert_eq!(valor, e18(145_000));
        let l = ltv(e18(85_000), valor).unwrap();
        assert!(l > pct(586) && l < pct(587)); // 58,6 %
        let d = repago(e18(85_000), valor, pct(525), e18(15));
        assert_eq!(d.repago, e18(8_875));
        assert!(!d.total);
        assert_eq!(d.resto, e18(76_125));
        // tras repagar queda justo en el objetivo
        assert_eq!(ltv(d.resto, valor).unwrap(), pct(525));
    }

    #[test]
    fn sin_repago_por_debajo_del_objetivo_y_total_bajo_el_minimo() {
        let valor = e18(1000);
        // LTV del 40 % con objetivo del 52,5 %: nada que repagar
        assert_eq!(repago(e18(400), valor, pct(525), e18(15)), Defensa { repago: U256::ZERO, total: false, resto: e18(400) });
        // colateral de 20 y deuda de 14: el resto (10,5) quedaria bajo el minimo de 15, se repaga todo
        let d = repago(e18(14), e18(20), pct(525), e18(15));
        assert!(d.total);
        assert_eq!(d.repago, e18(14));
        assert_eq!(d.resto, U256::ZERO);
        assert!(ltv(e18(1), U256::ZERO).is_none());
    }

    #[test]
    fn deuda_redondea_hacia_arriba_e_incentivo_como_morpho() {
        // 1e6 participaciones por activo con el mercado recien creado: las participaciones virtuales
        assert_eq!(deuda_de(U256::from(1_000_000u64), U256::ZERO, U256::ZERO), U256::from(1u64));
        // 3 participaciones de 7 sobre 10 activos: (3 x 11) / (7 + 1e6), hacia arriba = 1
        assert_eq!(deuda_de(U256::from(3u64), U256::from(10u64), U256::from(7u64)), U256::from(1u64));
        // LLTV 62,5 %: 1 / (1 - 0,3 x 0,375) = 1,12676...; LLTV 77 %: 1,0741...; LLTV bajo: tope 1,15
        let f = a_f64(factor_incentivo(pct(625)), 18);
        assert!((f - 1.126_76).abs() < 1e-5, "{f}");
        let f = a_f64(factor_incentivo(pct(770)), 18);
        assert!((f - 1.074_11).abs() < 1e-5, "{f}");
        assert_eq!(a_f64(factor_incentivo(pct(300)), 18), 1.15);
        assert_eq!(a_f64(U256::from(145_50000000u64), 8), 145.5);
    }
}
