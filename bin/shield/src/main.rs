//! Shield: defensa de prestamos con acciones tokenizadas en Lista Lending (BNB Smart Chain)
//! antes de la liquidacion, pagada desde una reserva confidencial.
//!
//! v0.1.0: solo lectura. Mide el interruptor de mercado de los bStocks y sus precios, y
//! calcula la salud de un prestamo y el repago que lo devuelve al objetivo. No firma ni envia.

mod comandos;
mod plan;
mod config;
mod rpc;
mod secretos;
mod web;

use std::path::PathBuf;

use clap::Parser;

#[derive(Parser)]
#[command(name = "shield", version, about = "Shield: vigia de Lista Lending en BNB Smart Chain (solo lectura)")]
struct Cli {
    /// Fichero con BSC_RPC_URL (y, si se quiere, BSC_LOGS_RPC_URL)
    #[arg(long, global = true, default_value = "/srv/shield/config/shield.env")]
    env: PathBuf,
    #[command(subcommand)]
    cmd: comandos::Cmd,
}

/// Escritor de registros que tapa las claves de los RPC linea a linea.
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
            let _ = std::io::Write::write_all(&mut std::io::stdout().lock(), secretos::limpiar(&t).as_bytes());
        }
    }
}

#[tokio::main]
async fn main() -> std::process::ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .with_target(false)
        .with_ansi(std::io::IsTerminal::is_terminal(&std::io::stdout()))
        .with_writer(Tapado)
        .init();
    // un panico tampoco puede sacar la clave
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
