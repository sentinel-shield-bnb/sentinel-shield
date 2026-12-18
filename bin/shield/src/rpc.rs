//! HTTP provider that retries on rate limits (HTTP 429), with a growing wait.

use alloy::providers::{Provider, ProviderBuilder};
use alloy::rpc::client::ClientBuilder;
use alloy::transports::layers::RetryBackoffLayer;
use anyhow::Result;

/// Compute units per second that alloy uses to work out the wait between retries.
/// Chainstack's free plan allows 25 requests per second.
pub const CUPS: u64 = 300;

pub fn http_provider(url: &str, cu_per_second: u64) -> Result<impl Provider + Clone> {
    let client = ClientBuilder::default().layer(RetryBackoffLayer::new(20, 500, cu_per_second)).http(url.parse()?);
    Ok(ProviderBuilder::new().connect_client(client))
}
