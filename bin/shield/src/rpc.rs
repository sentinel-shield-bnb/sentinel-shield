//! Proveedor HTTP con reintentos ante limites de velocidad (HTTP 429), con espera progresiva.

use alloy::providers::{Provider, ProviderBuilder};
use alloy::rpc::client::ClientBuilder;
use alloy::transports::layers::RetryBackoffLayer;
use anyhow::Result;

/// Presupuesto de unidades de computo por segundo con el que alloy calcula la espera entre
/// reintentos. El plan gratuito de Chainstack admite 25 peticiones por segundo.
pub const CUPS: u64 = 300;

pub fn http_provider(url: &str, cu_per_second: u64) -> Result<impl Provider + Clone> {
    let client = ClientBuilder::default().layer(RetryBackoffLayer::new(20, 500, cu_per_second)).http(url.parse()?);
    Ok(ProviderBuilder::new().connect_client(client))
}
