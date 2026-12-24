//! Opens a tunnel: a new client of the mixnet, with a new identity and an entry gateway picked at
//! random, and an exit picked at random among those that announce that they work well. Announcing it
//! is not enough (Nym's own code says that the directory does not predict whether an exit is usable),
//! so each has to pass a test, and one that fails is left alone for some hours.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context, Result};
use nym_ip_packet_requests::best_supported_version;
use nym_sdk::ip_packet_client::discovery::{retrieve_exit_nodes_with_performance, IprWithPerformance};
use nym_sdk::mixnet::{MixnetClient, MixnetClientBuilder};
use nym_sdk::{DebugConfig, NymNetworkDetails, UserAgent};
use tokio::time::timeout;

use crate::cruce::{saludar, Cruce};
use crate::gestor::azar;

const LISTA: Duration = Duration::from_secs(3600);
const CASTIGO: Duration = Duration::from_secs(6 * 3600);
const SALUDAR: Duration = Duration::from_secs(8);
/// Exits to try with one client. If they all fail, it may be its entry gateway that does not work.
const POR_CLIENTE: usize = 3;
/// What a node has to announce to be in our routes: the share of test packets that it does not lose
/// (Nym's default is 50). The way back depends on it, because the exit sends nothing twice.
const MEZCLA: u8 = 90;
const PASARELA: u8 = 80;

static SALIDAS: tokio::sync::Mutex<Option<(Instant, Vec<IprWithPerformance>)>> = tokio::sync::Mutex::const_new(None);
static MALAS: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);

/// Tells whoever looks into a problem what is going on. Not in the book, nor by default in the log:
/// the exit in use is nobody's business.
fn contar(que: impl FnOnce() -> String) {
    if std::env::var_os("DOOR_TRACE").is_some() {
        eprintln!("{}", que());
    }
}

/// An exit that has failed is not tried again for some hours.
pub fn mala(id: &str) {
    let mut m = MALAS.lock().unwrap_or_else(|e| e.into_inner());
    let m = m.get_or_insert_with(HashMap::new);
    m.retain(|_, t| t.elapsed() < CASTIGO);
    m.insert(id.into(), Instant::now());
}

fn castigada(id: &str) -> bool {
    let m = MALAS.lock().unwrap_or_else(|e| e.into_inner());
    m.as_ref().and_then(|m| m.get(id)).is_some_and(|t| t.elapsed() < CASTIGO)
}

/// Nym's list of exits, asked for once an hour. If it cannot be had, the last one does.
async fn salidas() -> Result<Vec<IprWithPerformance>> {
    let mut g = SALIDAS.lock().await;
    if let Some((t, l)) = &*g {
        if t.elapsed() < LISTA {
            return Ok(l.clone());
        }
    }
    let nueva = async {
        // the same name that every program built on Nym's library gives
        let yo = UserAgent { application: "nym-sdk".into(), version: "4.0.0".into(), platform: "unknown".into(), git_commit: "unknown".into() };
        let c = nym_http_api_client::ClientBuilder::new_with_fronted_urls(NymNetworkDetails::new_mainnet().nym_api_urls())?.with_user_agent(yo).build()?;
        timeout(Duration::from_secs(30), retrieve_exit_nodes_with_performance(c)).await.context("Nym's directory does not answer")?.context("Nym's directory")
    }
    .await;
    match (nueva, &*g) {
        (Ok(l), _) if !l.is_empty() => {
            contar(|| {
                let n = |min: u8| l.iter().filter(|x| x.performance >= min).count();
                format!("{} exits in the directory: {} announce 99 % or more, {} at least 90 %, {} at least 80 %", l.len(), n(99), n(90), n(80))
            });
            *g = Some((Instant::now(), l.clone()));
            Ok(l)
        }
        (_, Some((_, vieja))) => Ok(vieja.clone()),
        (Ok(_), None) => Err(anyhow!("Nym's directory has no exits")),
        (Err(e), None) => Err(e),
    }
}

/// One of them at random, the better the likelier, as Nym does.
fn elegir<'a>(lista: &'a [IprWithPerformance], evitar: &[String]) -> Option<&'a IprWithPerformance> {
    let id = |x: &IprWithPerformance| x.identity.to_base58_string();
    let libres: Vec<_> = lista.iter().filter(|x| x.performance > 0 && !evitar.contains(&id(x))).collect();
    let buenas: Vec<_> = libres.iter().copied().filter(|x| x.performance >= PASARELA && !castigada(&id(x))).collect();
    let de = if buenas.is_empty() { libres } else { buenas };
    let mut tirada = azar() % de.iter().map(|x| u64::from(x.performance)).sum::<u64>().max(1);
    de.into_iter().find(|x| {
        let p = u64::from(x.performance);
        let esta = tirada < p;
        tirada = tirada.saturating_sub(p);
        esta
    })
}

async fn cliente() -> Result<MixnetClient> {
    let mut d = DebugConfig::default();
    d.topology.minimum_mixnode_performance = MEZCLA;
    d.topology.minimum_gateway_performance = PASARELA;
    let conectar = |d: DebugConfig| async move {
        let c = MixnetClientBuilder::new_ephemeral().debug_config(d).build()?;
        timeout(Duration::from_secs(30), c.connect_to_mixnet()).await.context("the entry gateway does not answer")?.context("entering the mixnet")
    };
    match conectar(d).await {
        Ok(c) => Ok(c),
        // on a bad day for the whole network, there may not be enough nodes like that
        Err(e) => {
            contar(|| format!("no entry: {e:#}"));
            conectar(DebugConfig::default()).await
        }
    }
}

/// A tunnel that works, and the identity of its exit.
pub async fn abrir(evitar: &[String]) -> Result<(Cruce, String)> {
    let (lista, mut c) = tokio::try_join!(salidas(), cliente())?;
    let mut evitar = evitar.to_vec();
    let mut ultimo = anyhow!("no exit to try");
    for _ in 0..POR_CLIENTE {
        let Some(s) = elegir(&lista, &evitar) else { break };
        let (id, entrada, t0) = (s.identity.to_base58_string(), c.nym_address().gateway().to_base58_string(), Instant::now());
        evitar.push(id.clone());
        let nota = |que: String| contar(|| format!("entry {entrada:.8}, exit {id:.8} ({} %, {}): {que}", s.performance, s.version));
        let v = best_supported_version(&s.version).unwrap_or(0);
        match saludar(&mut c, s.address, v, azar(), SALUDAR).await {
            Err(e) => {
                nota(format!("{e:#}"));
                ultimo = e;
            }
            Ok(t) => {
                let tardo = t0.elapsed().as_millis();
                let x = Cruce::nuevo(c, s.address, t);
                match x.examinar().await {
                    Ok(e) => {
                        nota(format!("agreed in {tardo} ms, largest packet {:?}; {} of {} probes, {} ms there and back", t.mtu, e.sondas.1, e.sondas.0, e.vuelta_ms.unwrap_or(0)));
                        return Ok((x, id));
                    }
                    Err(e) => {
                        nota(format!("agreed in {tardo} ms, but {e:#}"));
                        ultimo = e;
                        match x.dejar().await {
                            Some(y) => c = y,
                            None => return Err(ultimo),
                        }
                    }
                }
            }
        }
        mala(&id);
    }
    c.disconnect().await;
    Err(ultimo.context("the last exit tried"))
}
