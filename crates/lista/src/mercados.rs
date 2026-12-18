//! Busca en Moolah los mercados que tienen un bStock como colateral, sin depender de la API de
//! Lista: prueba las combinaciones posibles de parametros (token prestado, oraculo, IRM y LLTV
//! habilitado), calcula su id como Moolah (keccak256 de los parametros) y se queda con las que
//! existen. Despues lee de cada una el broker, la lista blanca de liquidadores y los totales.

use alloy::primitives::{address, keccak256, Address, B256, U256};
use alloy::providers::Provider;
use alloy::sol_types::SolValue;
use anyhow::Result;

use crate::bindings::IMoolah;
use crate::cadena::Dir;
use crate::lectura::{dec, enc, multicall};

/// Monedas que Lista presta contra bStocks (y alguna mas, por si acaso).
pub const PRESTAMOS: [(&str, Address); 6] = [
    ("USDT", address!("55d398326f99059fF775485246999027B3197955")),
    ("USD1", address!("8d0D000Ee44948FC98c9B98A4FA4921476f08B0d")),
    ("U", address!("cE24439F2D9C6a2289F741120FE202248B666666")),
    ("USDC", address!("8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d")),
    ("lisUSD", address!("0782b6d8c4551B9760e74c0545a9bCD90bdc41E5")),
    ("WBNB", address!("bb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c")),
];

/// IRM e IRM «alpha» de la configuracion publica de Lista (config/params.toml de lista-dao/moolah).
pub const IRMS: [Address; 2] = [address!("Fe7dAe87Ebb11a7BEB9F534BB23267992d9cDe7c"), address!("5F9f9173B405C6CEAfa7f98d09e4B8447e9797E6")];

/// Mercados conocidos de los que se leen mas IRM (uno de plazo fijo entre ellos).
pub const SEMILLAS: [B256; 3] = [
    alloy::primitives::b256!("6350ccd3fe864c1c750f2b5d99b81d1fd712250a650808d2f6e17651b1047e37"),
    alloy::primitives::b256!("86e6bfa9e590d003ce03e34a79a4986120c4ced545ab62db484e43acb049c6a1"),
    alloy::primitives::b256!("9ed14e92e2db39099d2e5bb23f55a64caf03ea63b39af1364387bd7d5832a668"),
];

/// LLTV candidatos: del 30 % al 97 % de medio en medio punto (incluye 33, 62,5, 86,5, 91,5...).
pub fn lltvs_candidatos() -> Vec<U256> {
    (60u64..=194).map(|i| U256::from(i * 5) * U256::from(10u64).pow(U256::from(15u64))).collect()
}

/// El id de un mercado, como Moolah: keccak256(abi.encode(MarketParams)).
pub fn id_de(m: &IMoolah::MarketParams) -> B256 {
    keccak256(m.abi_encode())
}

#[derive(Debug, Clone)]
pub struct MercadoAccion {
    pub id: B256,
    pub colateral: (&'static str, Address),
    pub prestado: (&'static str, Address),
    pub oraculo: Address,
    pub irm: Address,
    pub lltv: U256,
    pub suministrado: U256,
    pub prestado_total: U256,
    pub broker: Option<Address>,
    pub liquidadores: Option<usize>,
}

pub struct Busqueda {
    pub mercados: Vec<MercadoAccion>,
    pub candidatos: usize,
    pub irms: Vec<Address>,
    pub lltvs: Vec<U256>,
}

pub async fn buscar<P: Provider>(p: &P, d: &Dir, colaterales: &[(&'static str, Address)]) -> Result<Busqueda> {
    // IRM: los publicos y los de los mercados semilla
    let r = multicall(p, d.multicall, &SEMILLAS.map(|id| (d.moolah, enc(IMoolah::idToMarketParamsCall { id })))).await?;
    let mut irms = IRMS.to_vec();
    for x in &r {
        if let Some(mp) = dec::<IMoolah::idToMarketParamsCall>(x) {
            if !mp.irm.is_zero() && !irms.contains(&mp.irm) {
                irms.push(mp.irm);
            }
        }
    }
    // LLTV habilitados en Moolah
    let cands = lltvs_candidatos();
    let r = multicall(p, d.multicall, &cands.iter().map(|l| (d.moolah, enc(IMoolah::isLltvEnabledCall { lltv: *l }))).collect::<Vec<_>>()).await?;
    let lltvs: Vec<U256> = cands.iter().zip(&r).filter(|(_, x)| dec::<IMoolah::isLltvEnabledCall>(x) == Some(true)).map(|(l, _)| *l).collect();

    let mut params = Vec::new();
    for col in colaterales {
        for pres in PRESTAMOS {
            for oraculo in [d.oraculo, d.precios] {
                for irm in &irms {
                    for lltv in &lltvs {
                        params.push((*col, pres, IMoolah::MarketParams { loanToken: pres.1, collateralToken: col.1, oracle: oraculo, irm: *irm, lltv: *lltv }));
                    }
                }
            }
        }
    }
    let ids: Vec<B256> = params.iter().map(|(_, _, m)| id_de(m)).collect();
    let r = multicall(p, d.multicall, &ids.iter().map(|id| (d.moolah, enc(IMoolah::idToMarketParamsCall { id: *id }))).collect::<Vec<_>>()).await?;
    let existentes: Vec<usize> = (0..ids.len())
        .filter(|&i| dec::<IMoolah::idToMarketParamsCall>(&r[i]).is_some_and(|mp| mp.collateralToken == params[i].2.collateralToken))
        .collect();

    let mut llamadas = Vec::new();
    for &i in &existentes {
        let id = ids[i];
        llamadas.push((d.moolah, enc(IMoolah::marketCall { id })));
        llamadas.push((d.moolah, enc(IMoolah::brokersCall { id })));
        llamadas.push((d.moolah, enc(IMoolah::getLiquidationWhitelistCall { id })));
    }
    let r = multicall(p, d.multicall, &llamadas).await?;
    let mercados = existentes
        .iter()
        .enumerate()
        .map(|(k, &i)| {
            let (col, pres, m) = &params[i];
            let tot = dec::<IMoolah::marketCall>(&r[3 * k]);
            MercadoAccion {
                id: ids[i],
                colateral: *col,
                prestado: *pres,
                oraculo: m.oracle,
                irm: m.irm,
                lltv: m.lltv,
                suministrado: tot.as_ref().map(|t| U256::from(t.totalSupplyAssets)).unwrap_or_default(),
                prestado_total: tot.as_ref().map(|t| U256::from(t.totalBorrowAssets)).unwrap_or_default(),
                broker: dec::<IMoolah::brokersCall>(&r[3 * k + 1]).filter(|a| !a.is_zero()),
                liquidadores: dec::<IMoolah::getLiquidationWhitelistCall>(&r[3 * k + 2]).map(|v| v.len()),
            }
        })
        .collect();
    Ok(Busqueda { mercados, candidatos: ids.len(), irms, lltvs })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_id_es_el_de_moolah() {
        // abi.encode de cinco palabras de 32 bytes, como MarketParamsLib.id de Moolah
        let m = IMoolah::MarketParams {
            loanToken: PRESTAMOS[0].1,
            collateralToken: address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436"),
            oracle: address!("526D09c604A17D98cb1f260a7774A239990dbDfb"),
            irm: IRMS[0],
            lltv: U256::from(625u64) * U256::from(10u64).pow(U256::from(15u64)),
        };
        let mut b = Vec::new();
        for a in [m.loanToken, m.collateralToken, m.oracle, m.irm] {
            b.extend_from_slice(&[0u8; 12]);
            b.extend_from_slice(a.as_slice());
        }
        b.extend_from_slice(&m.lltv.to_be_bytes::<32>());
        assert_eq!(b.len(), 160);
        assert_eq!(id_de(&m), keccak256(&b));
    }

    #[test]
    fn los_lltv_candidatos_cubren_los_de_lista() {
        let c = lltvs_candidatos();
        let e15 = U256::from(10u64).pow(U256::from(15u64));
        for x in [330u64, 500, 600, 625, 700, 750, 800, 850, 860, 865, 900, 915, 945, 965] {
            assert!(c.contains(&(U256::from(x) * e15)), "{x}");
        }
        assert_eq!(c.len(), 135);
    }
}
