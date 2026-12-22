//! BNB Smart Chain (56) and the Lista Lending contracts Shield reads.
//!
//! The addresses come from the deploy scripts in the public `lista-dao/moolah` repository (read on
//! 2026-12-15). `shield status` checks them on-chain: that they have code and that the stock oracle
//! points to this switch and this price oracle. Until that check passes they are not trusted.

use alloy::primitives::{address, Address};

pub const CHAIN_ID: u64 = 56;

/// Moolah (Lista's Morpho Blue), proxy.
pub const MOOLAH: Address = address!("8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C");
/// The bStock markets' oracle (StockOracle), proxy.
pub const STOCK_ORACLE: Address = address!("526D09c604A17D98cb1f260a7774A239990dbDfb");
/// The market open/closed switch (StockOracleSwitch), proxy.
pub const STOCK_SWITCH: Address = address!("b4678C3E8B49d2b95Da48458f98805da193A8498");
/// Lista's price oracle (multiOracle, with Atlas's feed for the bStocks).
pub const RESILIENT_ORACLE: Address = address!("f3afD82A4071f272F403dC176916141f44E6c750");
/// Multicall3 (same address on almost every EVM chain).
pub const MULTICALL3: Address = address!("cA11bde05977b3631167028862bE2a173976CA11");

/// Decimals of the USD price Lista's oracle returns (`peek`). Moolah's `minLoanValue` uses the
/// same unit.
pub const DECIMALES_PRECIO: u32 = 8;

/// The six bStocks Lista deployed the stock oracle with. Lista has listed many more since: the radar
/// finds them in the switch's events and in Moolah's markets, and hands them to the watcher.
pub const BSTOCKS: [(&str, Address); 6] = [
    ("NVDAB", address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436")),
    ("TSLAB", address!("5b1910eAaD6450E50f816082Aa078C41F10C292f")),
    ("MUB", address!("cdf2f3e0fa43C47A6662a91C9E4a7C5f69762699")),
    ("SNDKB", address!("3eE4dF61bd4F867E349BEaE8bFE07bc31b4850fb")),
    ("CRCLB", address!("80f3D493EBCe97e343c53D29a137942416B4ffC0")),
    ("SPCXB", address!("be9D156892E55e7154BcD3cB0FEA677F9D3103E1")),
];

/// The first six, as the lists that also hold stocks found later.
pub fn primeras_acciones() -> Vec<(String, Address)> {
    BSTOCKS.iter().map(|(s, a)| (s.to_string(), *a)).collect()
}

/// The contracts a read uses. By default, the ones above.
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
