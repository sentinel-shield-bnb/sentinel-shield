//! BNB Smart Chain (56) y los contratos de Lista Lending que lee Shield.
//!
//! Las direcciones salen de los scripts de despliegue del repositorio publico
//! `lista-dao/moolah` (leido el 2026-12-15). `shield estado` las comprueba en la
//! cadena: que tengan codigo y que el oraculo de acciones apunte a este interruptor y a este
//! oraculo de precios. Hasta que esa comprobacion pase, no se dan por buenas.

use alloy::primitives::{address, Address};

pub const CHAIN_ID: u64 = 56;

/// Moolah (el Morpho Blue de Lista), proxy.
pub const MOOLAH: Address = address!("8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C");
/// Oraculo de los mercados de bStocks (StockOracle), proxy.
pub const STOCK_ORACLE: Address = address!("526D09c604A17D98cb1f260a7774A239990dbDfb");
/// Interruptor de mercado abierto o cerrado (StockOracleSwitch), proxy.
pub const STOCK_SWITCH: Address = address!("b4678C3E8B49d2b95Da48458f98805da193A8498");
/// Oraculo de precios de Lista (multiOracle, con el feed de Atlas para los bStocks).
pub const RESILIENT_ORACLE: Address = address!("f3afD82A4071f272F403dC176916141f44E6c750");
/// Multicall3 (misma direccion en casi todas las cadenas EVM).
pub const MULTICALL3: Address = address!("cA11bde05977b3631167028862bE2a173976CA11");

/// Decimales del precio en USD que da el oraculo de Lista (`peek`). `minLoanValue` de Moolah
/// esta en la misma unidad.
pub const DECIMALES_PRECIO: u32 = 8;

/// Los seis bStocks con los que Lista desplego el oraculo de acciones. Hay mas dados de alta
/// despues: los que aparezcan en los eventos del interruptor se anaden solos.
pub const BSTOCKS: [(&str, Address); 6] = [
    ("NVDAB", address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436")),
    ("TSLAB", address!("5b1910eAaD6450E50f816082Aa078C41F10C292f")),
    ("MUB", address!("cdf2f3e0fa43C47A6662a91C9E4a7C5f69762699")),
    ("SNDKB", address!("3eE4dF61bd4F867E349BEaE8bFE07bc31b4850fb")),
    ("CRCLB", address!("80f3D493EBCe97e343c53D29a137942416B4ffC0")),
    ("SPCXB", address!("be9D156892E55e7154BcD3cB0FEA677F9D3103E1")),
];

/// Contratos que usa una lectura. Por defecto, los de arriba.
#[derive(Debug, Clone, Copy)]
pub struct Dir {
    pub moolah: Address,
    pub oraculo: Address,
    pub interruptor: Address,
    pub precios: Address,
    pub multicall: Address,
}

impl Default for Dir {
    fn default() -> Self {
        Self { moolah: MOOLAH, oraculo: STOCK_ORACLE, interruptor: STOCK_SWITCH, precios: RESILIENT_ORACLE, multicall: MULTICALL3 }
    }
}
