//! Which address the Internet sees. Plain HTTP on purpose: the question carries nothing, and the
//! door has no need of a TLS stack of its own.

use std::net::IpAddr;
use std::time::Duration;

use anyhow::{Context, Result};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::time::timeout;

use crate::tunel::Caja;

pub const SERVICIOS: [&str; 3] = ["checkip.amazonaws.com", "icanhazip.com", "api.ipify.org"];

pub async fn ip(mut c: Caja, host: &str) -> Result<IpAddr> {
    let q = format!("GET / HTTP/1.1\r\nHost: {host}\r\nUser-Agent: curl/8.5.0\r\nAccept: */*\r\nConnection: close\r\n\r\n");
    c.write_all(q.as_bytes()).await?;
    let mut b = Vec::new();
    timeout(Duration::from_secs(30), c.take(8192).read_to_end(&mut b)).await.context("the echo service does not answer")??;
    leer(&b).context("the echo service gives no address")
}

/// The first thing in the body that is an address (the body may come in chunks).
fn leer(b: &[u8]) -> Option<IpAddr> {
    let t = std::str::from_utf8(b).ok()?;
    let (cabeza, cuerpo) = t.split_once("\r\n\r\n")?;
    cabeza.split(' ').nth(1).filter(|c| *c == "200")?;
    cuerpo.split_whitespace().find_map(|x| x.parse().ok())
}

#[cfg(test)]
mod tests {
    use super::leer;

    #[test]
    fn respuestas() {
        assert_eq!(leer(b"HTTP/1.1 200 OK\r\nContent-Length: 12\r\n\r\n203.0.113.7\n").unwrap().to_string(), "203.0.113.7");
        assert_eq!(leer(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nc\r\n203.0.113.7\n\r\n0\r\n\r\n").unwrap().to_string(), "203.0.113.7");
        assert_eq!(leer(b"HTTP/1.1 200 OK\r\n\r\n2001:db8::1").unwrap().to_string(), "2001:db8::1");
        assert!(leer(b"HTTP/1.1 503 No\r\n\r\n203.0.113.7").is_none());
        assert!(leer(b"HTTP/1.1 200 OK\r\n\r\n<html>").is_none());
    }
}
