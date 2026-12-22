//! Shield: defends tokenized-stock loans on Lista Lending (BNB Smart Chain) before liquidation,
//! paid from a confidential reserve.
//!
//! This binary is the watcher, and it is read-only: it measures the bStocks' market switch and
//! prices, and computes a loan's health and the repayment that brings it back to target. It never
//! signs or sends anything.

mod comandos;
mod plan;
mod radar;
mod config;
mod rpc;
mod secretos;
mod web;

use std::path::PathBuf;

use clap::Parser;

#[derive(Parser)]
#[command(name = "shield", version, about = "Shield: watcher of Lista Lending on BNB Smart Chain (read-only)")]
struct Cli {
    /// File with BSC_RPC_URL (and, optionally, BSC_LOGS_RPC_URL)
    #[arg(long, global = true, value_name = "FILE", default_value = "/srv/shield/config/shield.env")]
    env: PathBuf,
    #[command(subcommand)]
    cmd: comandos::Cmd,
}

/// A log writer that masks the RPC keys line by line. It writes to stderr: stdout carries only what a
/// command answers, which the agent reads as JSON.
struct Tapado;

struct LineaTapada(Vec<u8>);

impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for Tapado {
    type Writer = LineaTapada;
    fn make_writer(&'a self) -> LineaTapada {
        LineaTapada(Vec::with_capacity(256))
    }
}

impl std::io::Write for LineaTapada {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl Drop for LineaTapada {
    fn drop(&mut self) {
        if !self.0.is_empty() {
            let t = String::from_utf8_lossy(&self.0);
            let _ = std::io::Write::write_all(&mut std::io::stderr().lock(), secretos::limpiar(&t).as_bytes());
        }
    }
}

#[tokio::main]
async fn main() -> std::process::ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .with_target(false)
        .with_ansi(std::io::IsTerminal::is_terminal(&std::io::stderr()))
        .with_writer(Tapado)
        .init();
    // a panic cannot print the key either
    std::panic::set_hook(Box::new(|info| eprintln!("{}", secretos::limpiar(&info.to_string()))));
    let cli = Cli::parse();
    match comandos::ejecutar(&cli.env, cli.cmd).await {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("Error: {}", secretos::limpiar(&format!("{e:?}")));
            std::process::ExitCode::FAILURE
        }
    }
}
