//! The whole door (its list, its manager, its tunnels) through a real exit, with a mixnet that loses
//! packets and, with CUT=1, a tunnel that goes dead when a third of the time has gone by.
//!
//!   entera [tunnels] [loss per link, %] [seconds]

use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use anyhow::{ensure, Result};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{UnixListener, UnixStream};
use tokio::time::sleep;

#[path = "../mundo.rs"]
mod mundo;
#[allow(dead_code)]
#[path = "../../../src/cable.rs"]
mod cable;
#[allow(dead_code)]
#[path = "../../../src/cruce.rs"]
mod cruce;
#[allow(dead_code)]
#[path = "../../../src/cuenta.rs"]
mod cuenta;
#[allow(dead_code)]
#[path = "../../../src/dns.rs"]
mod dns;
#[allow(dead_code)]
#[path = "../../../src/eco.rs"]
mod eco;
#[allow(dead_code)]
#[path = "../../../src/flujos.rs"]
mod flujos;
#[allow(dead_code)]
#[path = "../../../src/gestor.rs"]
mod gestor;
#[allow(dead_code)]
#[path = "../../../src/proxy.rs"]
mod proxy;
#[allow(dead_code)]
#[path = "../../../src/tunel.rs"]
mod tunel;

struct Banco {
    m: mundo::Mundo,
    salida: nym_sdk::mixnet::Recipient,
    clientes: Mutex<Vec<nym_sphinx::DestinationAddressBytes>>,
}
static BANCO: OnceLock<Banco> = OnceLock::new();

/// In place of the door's nodos.rs, which asks Nym's directory: here there is one exit.
mod nodos {
    use super::*;
    static N: AtomicUsize = AtomicUsize::new(1);

    pub fn mala(_: &str) {}

    pub async fn abrir(_: &[String]) -> Result<(cruce::Cruce, String)> {
        let b = BANCO.get().unwrap();
        let mut c = b.m.cliente().await?;
        b.clientes.lock().unwrap().push(c.nym_address().identity().derive_destination_address());
        let t = cruce::saludar(&mut c, b.salida, 10, rand::random(), Duration::from_secs(8)).await?;
        let x = cruce::Cruce::nuevo(c, b.salida, t);
        x.examinar().await?;
        Ok((x, format!("exit {}", N.fetch_add(1, SeqCst))))
    }
}

async fn pedir(socket: &Path, host: &str) -> Result<u64> {
    let t0 = Instant::now();
    let mut c = UnixStream::connect(socket).await?;
    c.write_all(format!("CONNECT {host}:443 HTTP/1.1\r\n\r\n").as_bytes()).await?;
    let mut b = vec![0u8; 600];
    let n = c.read(&mut b).await?;
    let r = String::from_utf8_lossy(&b[..n]).into_owned();
    ensure!(r.starts_with("HTTP/1.1 200"), "{}", r.lines().last().unwrap_or(""));
    mundo::preguntar(&mut c, 4000).await?;
    Ok(t0.elapsed().as_millis() as u64)
}

#[tokio::main]
async fn main() -> Result<()> {
    let a: Vec<f64> = std::env::args().skip(1).filter_map(|x| x.parse().ok()).collect();
    let (tuneles, perdida, segundos) = (a.first().map_or(1, |x| *x as usize), a.get(1).copied().unwrap_or(1.0), a.get(2).copied().unwrap_or(120.0));
    let m = mundo::mundo(perdida / 100.0);
    let salida = m.salida().await?;
    mundo::servidor().await?;
    let _ = BANCO.set(Banco { m, salida, clientes: Mutex::default() });
    let dir = std::env::temp_dir().join(format!("door-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir)?;
    let socket = dir.join("out.sock");
    let flujos = flujos::Flujos::leer(None)?;
    let ids: Vec<String> = flujos.ids().map(String::from).collect();
    let cuenta = Arc::new(cuenta::Cuenta::abrir(None, &ids, true));
    let g = gestor::Gestor::nuevo(gestor::Tiempos { tuneles, ..Default::default() }, true, cuenta.clone());
    tokio::spawn(proxy::servir(UnixListener::bind(&socket)?, Arc::new(proxy::Puerta { flujos, gestor: g.clone(), cuenta: cuenta.clone() })));
    tokio::spawn(g.clone().mantener());

    let (t0, mut entero) = (Instant::now(), std::env::var_os("CUT").is_some());
    let (mut bien, mut mal) = (Vec::new(), 0);
    let hosts = ["bsc-rpc.publicnode.com", "api.agentsonintents.com", "api.hyperliquid.xyz"];
    for host in hosts.iter().cycle() {
        let ya = t0.elapsed().as_secs_f64();
        if ya > segundos {
            break;
        }
        if entero && ya > segundos / 3.0 {
            entero = false;
            let b = BANCO.get().unwrap();
            let quien = b.clientes.lock().unwrap()[0];
            b.m.red.cortados.lock().unwrap().insert(quien);
            println!("  {ya:5.1} s: the first tunnel is cut");
        }
        match pedir(&socket, host).await {
            Ok(ms) => bien.push(ms),
            Err(e) => {
                mal += 1;
                println!("  {ya:5.1} s: {host}: {e:#}");
            }
        }
        sleep(Duration::from_millis(300)).await;
    }
    g.anotar_estado(Duration::ZERO).await;
    bien.sort_unstable();
    let p = |q: usize| bien.get(bien.len() * q / 100).copied().unwrap_or(0);
    println!("{tuneles} tunnel(s), {perdida} % lost per link: {} answers of {}; median {} ms, 95 of 100 within {} ms, worst {} ms", bien.len(), bien.len() + mal, p(50), p(95), bien.last().unwrap_or(&0));
    let _ = std::fs::remove_dir_all(&dir);
    std::process::exit(0)
}
