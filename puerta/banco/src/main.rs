//! Nym's own tunnel (`nym-smolmix` 4.0.0) and the door's, through the same exit and the same mixnet.
//!
//!   banco smolmix|door [loss per link, %] [questions] [bytes of each answer]
//!
//! AT_ONCE=n asks n at the same time. SILENCE=1 leaves the tunnel alone for 90 s and asks once more.
//! CUT=1 cuts the mixnet at the end and times how long the door's tunnel takes to notice.

use std::sync::atomic::Ordering::Relaxed;
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use tokio::time::{sleep, timeout};

mod mundo;
/// What cruce.rs takes from the rest of the door.
mod tunel {
    #[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
    pub struct Estado {
        pub vuelta_ms: Option<u32>,
        pub sondas: (u64, u64),
        pub mensajes: (u64, u64),
    }
}
#[allow(dead_code)]
#[path = "../../src/cruce.rs"]
mod cruce;

enum Tunel {
    Smolmix(Box<nym_smolmix::Tunnel>),
    Puerta(Box<cruce::Cruce>),
}

async fn pedir(t: &Tunel, bytes: usize) -> Result<u64> {
    let (t0, a) = (Instant::now(), mundo::SERVIDOR.parse()?);
    let mut c = timeout(Duration::from_secs(20), async {
        match t {
            Tunel::Smolmix(t) => Ok(t.tcp_connect(a).await?),
            Tunel::Puerta(c) => c.tcp(a).await,
        }
    })
    .await
    .context("no connection in 20 s")??;
    mundo::preguntar(&mut c, bytes).await?;
    Ok(t0.elapsed().as_millis() as u64)
}

#[tokio::main]
async fn main() -> Result<()> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let num = |i: usize, d: f64| a.get(i).and_then(|x| x.parse().ok()).unwrap_or(d);
    let (modo, perdida, preguntas, bytes) = (a.first().map_or("door", |x| x), num(1, 0.5), num(2, 60.0) as usize, num(3, 4000.0) as usize);
    let hay = |v: &str| std::env::var_os(v).is_some();
    let m = mundo::mundo(perdida / 100.0);
    let salida = m.salida().await?;
    mundo::servidor().await?;
    let mut c = m.cliente().await?;
    sleep(Duration::from_millis(500)).await;
    let t = match modo {
        "smolmix" => Tunel::Smolmix(Box::new(nym_smolmix::Tunnel::from_stream(nym_sdk::ipr_wrapper::IpMixStream::connect_with(c, salida).await?).await?)),
        "door" => {
            let trato = cruce::saludar(&mut c, salida, 10, rand::random(), Duration::from_secs(8)).await?;
            let x = cruce::Cruce::nuevo(c, salida, trato);
            x.examinar().await?;
            Tunel::Puerta(Box::new(x))
        }
        x => bail!("smolmix or door, not {x}"),
    };
    let (mut bien, mut mal, mut seguidas) = (Vec::new(), 0, 0);
    let a_la_vez: usize = std::env::var("AT_ONCE").ok().and_then(|x| x.parse().ok()).unwrap_or(1);
    for i in (0..preguntas).step_by(a_la_vez) {
        for r in futures::future::join_all((0..a_la_vez).map(|_| pedir(&t, bytes))).await {
            match r {
                Ok(ms) => {
                    seguidas = 0;
                    bien.push(ms);
                }
                Err(e) => {
                    seguidas += 1;
                    mal += 1;
                    println!("  question {}: {e:#}", i + 1);
                }
            }
        }
        if seguidas >= 3 {
            println!("  three in a row: this tunnel is dead since question {}", i + 1 - 2);
            break;
        }
        sleep(Duration::from_millis(50)).await;
    }
    bien.sort_unstable();
    let p = |q: usize| bien.get(bien.len() * q / 100).copied().unwrap_or(0);
    println!("{modo}, {perdida} % lost per link: {} answers of {}; median {} ms, 95 of 100 within {} ms, worst {} ms", bien.len(), bien.len() + mal, p(50), p(95), bien.last().unwrap_or(&0));
    println!("  the mixnet has lost {} of {} packets, link by link", m.red.perdidos.load(Relaxed), m.red.enlaces.load(Relaxed));
    if hay("SILENCE") {
        sleep(Duration::from_secs(90)).await;
        println!("  after 90 s of silence: {}", pedir(&t, bytes).await.map_or_else(|e| format!("{e:#}"), |ms| format!("an answer in {ms} ms")));
    }
    if let Tunel::Puerta(x) = &t {
        let e = x.pulso.estado();
        println!("  the tunnel says: {} ms there and back; {} of {} answers from the exit lost", e.vuelta_ms.unwrap_or(0), e.mensajes.0 - e.mensajes.1, e.mensajes.0);
        if hay("CUT") {
            m.red.corta.store(true, Relaxed);
            let t0 = Instant::now();
            while x.pulso.vivo() && t0.elapsed() < Duration::from_secs(60) {
                sleep(Duration::from_millis(100)).await;
            }
            println!("  with the mixnet cut, it gives itself up after {:.1} s", t0.elapsed().as_secs_f32());
        }
    }
    std::process::exit(0)
}
