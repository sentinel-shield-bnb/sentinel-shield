//! Lista Lending (Moolah) on BNB Smart Chain, read-only: the market switch of tokenized stocks
//! (bStocks), their prices and a position's health.
//!
//! It holds no keys and no signing code: it receives a ready-made provider and only does
//! `eth_call` and `eth_getLogs`, plus one public HTTP read of Hyperliquid's 24/7 stock prices.

pub mod bindings;
pub mod cadena;
pub mod defensa;
pub mod horario;
pub mod lectura;
pub mod mercados;
pub mod radar;
pub mod registro;
pub mod senales;
pub mod vigia;
