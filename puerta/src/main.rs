//! shield-door: the only way out of Shield's agent.
//!
//! The agent runs with no network at all. What it can reach is this process, through a Unix socket,
//! and this process opens connections to the destinations in `flujos.json` and to no other, through
//! the Nym mixnet: whoever answers sees an exit gateway's address, and whoever watches this machine
//! sees a steady stream to a Nym gateway, the same when the agent pays as when it sleeps.
//!
//!   DOOR_DIR           folder with the sockets and the book (default /run/shield-door):
//!                      out.sock (the agent's way out), in.sock (the agent's own server), door.json
//!   DOOR_FRONT         address and port whose connections go to in.sock (the enclave: 0.0.0.0:8080)
//!   DOOR_FALLBACK      rescue (default): with the mixnet down, what saves a loan goes straight, and
//!                      the book says so; never: it does not
//!   DOOR_NODE_HOST     host name of the owner's own BNB Chain node, if there is one
//!   DOOR_ROTATE_HOURS  a new identity and another exit about this often (default 4)
//!   DOOR_TUNNELS       tunnels at a time, 1 to 4 (default 1): with two, a connection that takes its
//!                      time through one is tried through the other as well
//!   DOOR_TRACE         says which entries and exits it tries and how they do, to look into a problem
//!   DOOR_LOG           what Nym's client says, for the same (`info`, `nym_sdk=debug`...)

mod cable;
#[cfg(feature = "nym")]
#[cfg_attr(any(test, feature = "standin"), allow(dead_code))]
mod cruce;
mod cuenta;
mod dns;
mod eco;
mod entrada;
mod flujos;
mod gestor;
#[cfg(all(feature = "nym", not(any(test, feature = "standin"))))]
mod nodos;
#[cfg(test)]
mod pruebas;
mod proxy;
mod tunel;

use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use tokio::net::{TcpListener, UnixListener};
use tokio::signal::unix::{signal, SignalKind};

fn var(n: &str) -> Option<String> {
    std::env::var(n).ok().map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
}

#[tokio::main]
async fn main() -> Result<()> {
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("shield-door {}{}", env!("CARGO_PKG_VERSION"), if cfg!(feature = "standin") { " (stand-in: not the mixnet)" } else { "" });
        return Ok(());
    }
    #[cfg(feature = "nym")]
    if let Some(f) = var("DOOR_LOG") {
        tracing_subscriber::fmt().with_env_filter(f).with_writer(std::io::stderr).with_ansi(false).init();
    }
    let dir = PathBuf::from(var("DOOR_DIR").unwrap_or_else(|| "/run/shield-door".into()));
    let fallback = match var("DOOR_FALLBACK").as_deref() {
        None | Some("rescue") => true,
        Some("never") => false,
        Some(x) => bail!("DOOR_FALLBACK is rescue or never, not {x}"),
    };
    let horas: f64 = var("DOOR_ROTATE_HOURS").map(|x| x.parse()).transpose().context("DOOR_ROTATE_HOURS")?.unwrap_or(4.0);
    if !(0.1..=168.0).contains(&horas) {
        bail!("DOOR_ROTATE_HOURS goes from 0.1 to 168");
    }
    let tuneles: usize = var("DOOR_TUNNELS").map(|x| x.parse()).transpose().context("DOOR_TUNNELS")?.unwrap_or(1);
    if !(1..=4).contains(&tuneles) {
        bail!("DOOR_TUNNELS goes from 1 to 4");
    }
    let flujos = flujos::Flujos::leer(var("DOOR_NODE_HOST").as_deref())?;
    let ids: Vec<String> = flujos.ids().map(String::from).collect();
    let cuenta = Arc::new(cuenta::Cuenta::abrir(Some(&dir.join("door.json")), &ids, fallback));
    let t = gestor::Tiempos { tuneles, vida: Duration::from_secs_f64(horas * 3600.0), ..Default::default() };
    let gestor = gestor::Gestor::nuevo(t, fallback, cuenta.clone());

    let sockets = [("out.sock", false), ("urgent.sock", true)].map(|(n, urgente)| (dir.join(n), urgente));
    let mut escuchas = Vec::new();
    for (ruta, urgente) in &sockets {
        let _ = std::fs::remove_file(ruta);
        let l = UnixListener::bind(ruta).with_context(|| format!("{}", ruta.display()))?;
        std::fs::set_permissions(ruta, PermissionsExt::from_mode(0o660))?;
        escuchas.push((l, *urgente));
    }
    if let Some(a) = var("DOOR_FRONT") {
        let l = TcpListener::bind(&a).await.with_context(|| format!("DOOR_FRONT {a}"))?;
        tokio::spawn(entrada::servir(l, dir.join("in.sock")));
    }
    eprintln!("shield-door {}{}: {} destinations, through the Nym mixnet{}", env!("CARGO_PKG_VERSION"), if cfg!(feature = "standin") { " (STAND-IN, not the mixnet)" } else { "" }, ids.len(), if fallback { "; with it down, only what saves a loan goes straight" } else { " or not at all" });

    let flujos = Arc::new(flujos);
    for (l, urgente) in escuchas {
        tokio::spawn(proxy::servir(l, Arc::new(proxy::Puerta { flujos: flujos.clone(), gestor: gestor.clone(), cuenta: cuenta.clone(), urgente })));
    }
    let (g, c) = (gestor.clone(), cuenta.clone());
    tokio::spawn(async move {
        const CADA: Duration = Duration::from_secs(10);
        loop {
            tokio::time::sleep(CADA).await;
            g.anotar_estado(CADA).await;
            if let Err(e) = c.guardar() {
                eprintln!("the book could not be written: {e}");
            }
        }
    });
    let (mut term, mut int) = (signal(SignalKind::terminate())?, signal(SignalKind::interrupt())?);
    let r = tokio::select! {
        r = gestor.clone().mantener() => r,
        _ = term.recv() => Ok(()),
        _ = int.recv() => Ok(()),
    };
    let _ = cuenta.guardar();
    for (ruta, _) in &sockets {
        let _ = std::fs::remove_file(ruta);
    }
    gestor.cerrar().await;
    r
}
