//! Keeps tunnels that work and opens the agent's connections through them.
//!
//! The rule: everything goes through the mixnet. The one exception saves loans: while the mixnet is
//! down, or too slow for the agent to read its loans, a connection without which a loan cannot be
//! rescued (`critical` in flujos.json) may go straight to its destination, and the book says when and
//! why. `DOOR_FALLBACK=never` turns it off.

use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use tokio::sync::{Notify, RwLock};
use tokio::task::JoinSet;
use tokio::time::{sleep, sleep_until, timeout};

use crate::cuenta::{Cuenta, Via};
use crate::dns;
use crate::eco;
use crate::tunel::{directo, Caja, Estado, Tunel};

#[derive(Debug, Clone)]
pub struct Tiempos {
    /// Tunnels at a time, each with an identity, an entry and an exit of its own.
    pub tuneles: usize,
    /// To open a tunnel, and a connection with all its attempts.
    pub abrir: Duration,
    pub conectar: Duration,
    /// A connection that is not open after this long is tried again alongside, through another tunnel
    /// if there is one: the first to open is the one that counts.
    pub otra: Duration,
    /// With no tunnel at all, how long to wait for one that is being opened before opening another.
    pub apuro: Duration,
    /// With the mixnet down for this long, a critical connection stops waiting for it.
    pub gracia: Duration,
    /// How long a tunnel serves before another takes over: a new identity and another exit.
    pub vida: Duration,
    /// How long the old one goes on for the connections it still has.
    pub relevo: Duration,
    pub eco: Duration,
    pub tras_fallo: Duration,
    pub mirar: Duration,
    /// Failures in a row to open a tunnel before the process starts afresh.
    pub intentos: u32,
}

impl Default for Tiempos {
    fn default() -> Self {
        let s = Duration::from_secs;
        Self { tuneles: 1, abrir: s(90), conectar: s(25), otra: s(3), apuro: s(12), gracia: s(60), vida: s(4 * 3600), relevo: s(180), eco: s(1800), tras_fallo: s(5), mirar: s(1), intentos: 30 }
    }
}

const NOMBRES: [Ipv4Addr; 3] = [Ipv4Addr::new(1, 1, 1, 1), Ipv4Addr::new(9, 9, 9, 9), Ipv4Addr::new(8, 8, 8, 8)];
/// Attempts at a connection, not counting those of a tunnel that dies meanwhile.
const INTENTOS: usize = 3;
/// Connections with nothing for an answer, in a row, before a tunnel is given up.
const FALLOS: u32 = 3;
/// Connections that fail in a row, with all their attempts, before a host counts as out of reach.
const FALLOS_HOST: u32 = 2;
/// A host out of reach may be the exit's fault: another exit is tried, but not more often than this.
const OTRA_SALIDA: Duration = Duration::from_secs(600);
/// How long after its time an address still does, while a fresh one is asked for.
const RANCIA: Duration = Duration::from_secs(3600);

type Direcciones = Arc<Mutex<HashMap<String, (Vec<Ipv4Addr>, Instant)>>>;

struct Vivo {
    n: u32,
    tunel: Tunel,
    desde: Instant,
    vida: Duration,
    fallos: AtomicU32,
    malo: AtomicBool,
    /// It works, but another should take its place.
    cansado: AtomicBool,
    nombres: Direcciones,
    salida: Mutex<Option<String>>,
    /// What the book already has of what this tunnel says of itself.
    anotado: Mutex<Estado>,
}

pub struct Gestor {
    t: Tiempos,
    fallback: bool,
    vivos: RwLock<Vec<Arc<Vivo>>>,
    n: AtomicU32,
    cuenta: Arc<Cuenta>,
    nombres: Direcciones,
    despierta: Notify,
    /// Since when nothing gets through; `None` while the last connection worked.
    caido: Mutex<Option<Instant>>,
    por_host: Mutex<HashMap<String, u32>>,
    /// The last time a tunnel was replaced because of a host out of its reach.
    cambio: Mutex<Option<Instant>>,
}

/// A random number good enough to spread things out; nothing secret hangs from it.
pub fn azar() -> u64 {
    RandomState::new().build_hasher().finish()
}

fn cerrojo<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Vivo {
    fn sirve(&self) -> bool {
        !self.malo.load(SeqCst) && self.tunel.vivo()
    }

    fn vieja(&self) -> bool {
        self.cansado.load(SeqCst) || self.desde.elapsed() > self.vida
    }

    /// The lower, the better: how long a round trip takes, and what has just failed.
    fn nota(&self) -> u32 {
        self.tunel.estado().vuelta_ms.unwrap_or(1000) + 2000 * self.fallos.load(SeqCst)
    }

    /// The host's addresses, asked for through the tunnel and kept for as long as their owner says
    /// (between one minute and one hour). One that has just run out still does while another comes:
    /// whoever answers there has to prove its name to the agent anyway.
    async fn resolver(self: &Arc<Self>, host: &str) -> Result<Vec<Ipv4Addr>> {
        let guardada = cerrojo(&self.nombres).get(host).cloned();
        if let Some((ips, hasta)) = guardada.filter(|x| x.1 + RANCIA > Instant::now()) {
            if hasta < Instant::now() {
                let (v, host) = (self.clone(), host.to_string());
                tokio::spawn(async move { v.preguntar(&host).await });
            }
            return Ok(ips);
        }
        self.preguntar(host).await
    }

    /// Asks one name server, and if it fails or takes its time another one too, and then the third.
    async fn preguntar(self: &Arc<Self>, host: &str) -> Result<Vec<Ipv4Addr>> {
        let ahora = tokio::time::Instant::now;
        let (desde, mut i, mut proximo) = (azar() as usize % NOMBRES.len(), 0, ahora());
        let mut preguntas = JoinSet::new();
        loop {
            if i < NOMBRES.len() && ahora() >= proximo {
                let (v, host, a) = (self.clone(), host.to_string(), SocketAddr::from((NOMBRES[(desde + i) % NOMBRES.len()], 53)));
                preguntas.spawn(async move {
                    let id = azar() as u16;
                    let b = v.tunel.preguntar(a, &dns::pregunta(id, &host), Duration::from_secs(5)).await?;
                    dns::respuesta(id, &b).with_context(|| format!("{host} has no address"))
                });
                i += 1;
                proximo = ahora() + Duration::from_millis(1500);
            }
            tokio::select! {
                Some(r) = preguntas.join_next() => match r.map_err(|e| anyhow!("{e}")).and_then(|r| r) {
                    Ok((ips, ttl)) => {
                        let hasta = Instant::now() + Duration::from_secs(u64::from(ttl.clamp(60, 3600)));
                        cerrojo(&self.nombres).insert(host.into(), (ips.clone(), hasta));
                        return Ok(ips);
                    }
                    Err(e) if i == NOMBRES.len() && preguntas.is_empty() => return Err(e.context(format!("looking up {host}"))),
                    Err(_) => proximo = ahora(),
                },
                () = sleep_until(proximo), if i < NOMBRES.len() => {}
            }
        }
    }

    async fn conectar(self: &Arc<Self>, host: &str, puerto: u16) -> Result<Caja> {
        let ips = self.resolver(host).await?;
        let ip = ips[azar() as usize % ips.len()];
        self.tunel.tcp((ip, puerto).into()).await.with_context(|| format!("connecting to {host}"))
    }
}

impl Gestor {
    pub fn nuevo(t: Tiempos, fallback: bool, cuenta: Arc<Cuenta>) -> Arc<Self> {
        Arc::new(Self { t, fallback, vivos: RwLock::default(), n: AtomicU32::new(0), cuenta, nombres: Direcciones::default(), despierta: Notify::new(), caido: Mutex::new(Some(Instant::now())), por_host: Mutex::default(), cambio: Mutex::default() })
    }

    fn sin_red(&self) -> Duration {
        cerrojo(&self.caido).map(|t| t.elapsed()).unwrap_or(Duration::ZERO)
    }

    async fn hay(&self) -> bool {
        self.vivos.read().await.iter().any(|v| v.sirve())
    }

    /// The best tunnel that this connection has not tried yet; if it has tried them all, the best.
    async fn elegir(&self, probados: &[u32]) -> Option<Arc<Vivo>> {
        self.vivos.read().await.iter().filter(|v| v.sirve()).min_by_key(|v| (probados.iter().filter(|n| **n == v.n).count(), v.vieja(), v.nota())).cloned()
    }

    fn bien(&self, v: &Vivo, host: &str) {
        v.fallos.store(0, SeqCst);
        cerrojo(&self.por_host).remove(host);
        if cerrojo(&self.caido).take().is_some_and(|t| t.elapsed() > self.t.gracia) {
            eprintln!("the mixnet carries connections again");
        }
    }

    /// `v` has not brought any answer from `host`.
    fn mal(&self, v: &Vivo, host: &str) {
        cerrojo(&self.nombres).remove(host);
        v.tunel.dudar();
        if v.fallos.fetch_add(1, SeqCst) + 1 >= FALLOS && !v.malo.swap(true, SeqCst) {
            eprintln!("a tunnel has stopped working: opening another");
            self.despierta.notify_one();
        }
    }

    /// A host that none of these tunnels reaches may be within reach of another exit.
    async fn otra_salida(&self, probados: &[u32]) {
        {
            let mut c = cerrojo(&self.cambio);
            if c.is_some_and(|t| t.elapsed() < OTRA_SALIDA) {
                return;
            }
            *c = Some(Instant::now());
        }
        self.vivos.read().await.iter().filter(|v| probados.contains(&v.n)).for_each(|v| v.cansado.store(true, SeqCst));
        self.despierta.notify_one();
    }

    /// Why a critical connection may go straight now, or `None` while the mixnet has to do.
    fn permiso(&self, host: &str) -> Option<String> {
        if !self.fallback {
            return None;
        }
        let s = self.sin_red();
        if s > self.t.gracia {
            return Some(format!("the mixnet had been down for {} s", s.as_secs()));
        }
        (cerrojo(&self.por_host).get(host).copied().unwrap_or(0) >= FALLOS_HOST).then(|| format!("{host} could not be reached through the mixnet {FALLOS_HOST} times in a row"))
    }

    /// A connection to one of the agent's destinations, and the road it took. `urgente`: the agent says
    /// that several reads of its loans in a row have not come back in time.
    pub async fn conectar(&self, host: &str, puerto: u16, critica: bool, urgente: bool) -> Result<(Caja, Via, Option<String>)> {
        // a mixnet that opens connections and then takes too long is no good for a loan either. If the
        // straight road fails too, the usual one is still there
        if urgente && critica && self.fallback {
            if let Ok(Ok(c)) = timeout(Duration::from_secs(10), directo(host, puerto)).await {
                return Ok((c, Via::Directo, Some("the agent's reads were not coming back in time through the mixnet".into())));
            }
        }
        // while it is known to be down, what saves a loan does not wait for it
        let caida = critica && self.permiso(host).is_some() && !self.hay().await;
        let mut ultimo = anyhow!("the mixnet is down");
        if !caida {
            let mut probados = Vec::new();
            match self.por_la_mixnet(host, puerto, &mut probados).await {
                Ok(c) => return Ok((c, Via::Mixnet, None)),
                Err(e) => {
                    ultimo = e;
                    cerrojo(&self.caido).get_or_insert_with(Instant::now);
                    let seguidos = {
                        let mut h = cerrojo(&self.por_host);
                        let n = h.entry(host.into()).or_default();
                        *n += 1;
                        *n
                    };
                    if seguidos >= FALLOS_HOST {
                        self.otra_salida(&probados).await;
                    }
                }
            }
        }
        if critica {
            if let Some(por) = self.permiso(host) {
                let c = timeout(Duration::from_secs(10), directo(host, puerto)).await.map_err(|_| anyhow!("{host} does not answer, not even without the mixnet"))??;
                return Ok((c, Via::Directo, Some(por)));
            }
        }
        Err(ultimo)
    }

    async fn por_la_mixnet(&self, host: &str, puerto: u16, probados: &mut Vec<u32>) -> Result<Caja> {
        let ahora = tokio::time::Instant::now;
        let fin = ahora() + self.t.conectar;
        let mut ultimo = anyhow!("the mixnet is not up yet");
        let mut en_vuelo = Vec::<Arc<Vivo>>::new();
        let mut intentos = JoinSet::new();
        let mut proximo = ahora();
        loop {
            if ahora() >= proximo {
                proximo = ahora() + (self.t.otra / 10).max(Duration::from_millis(20));
                if let Some(v) = self.elegir(probados).await {
                    let vivos: Vec<u32> = self.vivos.read().await.iter().filter(|v| v.sirve()).map(|v| v.n).collect();
                    if probados.iter().filter(|n| vivos.contains(n)).count() < INTENTOS {
                        probados.push(v.n);
                        en_vuelo.push(v.clone());
                        let host = host.to_string();
                        intentos.spawn(async move {
                            let r = v.conectar(&host, puerto).await;
                            (v, r)
                        });
                        proximo = ahora() + self.t.otra;
                    } else if en_vuelo.is_empty() {
                        return Err(ultimo);
                    }
                }
            }
            tokio::select! {
                Some(r) = intentos.join_next() => {
                    let (v, r) = r.map_err(|e| anyhow!("{e}"))?;
                    if let Some(i) = en_vuelo.iter().position(|x| x.n == v.n) {
                        en_vuelo.swap_remove(i);
                    }
                    match r {
                        Ok(c) => {
                            self.bien(&v, host);
                            // whoever had longer and has not made it had better say how it is
                            en_vuelo.iter().for_each(|v| v.tunel.dudar());
                            return Ok(c);
                        }
                        Err(e) => {
                            // a refusal is an answer: the tunnel has done its part
                            if !e.chain().any(|x| x.is::<std::io::Error>()) {
                                self.mal(&v, host);
                            }
                            cerrojo(&self.nombres).remove(host);
                            ultimo = e;
                            proximo = ahora();
                        }
                    }
                }
                () = sleep_until(proximo) => {}
                () = sleep_until(fin) => {
                    en_vuelo.sort_by_key(|v| v.n);
                    en_vuelo.dedup_by_key(|v| v.n);
                    en_vuelo.iter().for_each(|v| self.mal(v, host));
                    return Err(if probados.is_empty() { ultimo } else { anyhow!("{host}: nothing in {} s", self.t.conectar.as_secs()) });
                }
            }
        }
    }

    /// Opens tunnels and replaces them, for ever. Returns only if it cannot open any.
    pub async fn mantener(self: Arc<Self>) -> Result<()> {
        let mut abriendo = JoinSet::new();
        let (mut seguidos, mut desde, mut no_antes) = (0u32, Instant::now(), Instant::now());
        loop {
            // the dead leave
            let muertos: Vec<_> = {
                let mut g = self.vivos.write().await;
                let (vivos, muertos) = g.drain(..).partition(|v: &Arc<Vivo>| v.sirve());
                *g = vivos;
                muertos
            };
            for v in muertos {
                if !v.malo.swap(true, SeqCst) {
                    eprintln!("a tunnel has gone quiet: opening another");
                }
                v.tunel.culpar();
                tokio::spawn(self.clone().retirar(v));
            }
            let (hay, vieja, ids) = {
                let g = self.vivos.read().await;
                (g.len(), g.iter().any(|v| v.vieja()), g.iter().map(|v| v.tunel.salida().to_string()).collect::<Vec<_>>())
            };
            if hay == 0 {
                cerrojo(&self.caido).get_or_insert_with(Instant::now);
            }
            let faltan = self.t.tuneles.saturating_sub(hay).max(usize::from(vieja));
            // with none at all, one that takes its time does not keep another from trying
            let quiere = if hay == 0 && !abriendo.is_empty() && desde.elapsed() > self.t.apuro { faltan.max(2) } else { faltan };
            while abriendo.len() < quiere && Instant::now() >= no_antes {
                let (evitar, abrir) = (ids.clone(), self.t.abrir);
                desde = Instant::now();
                abriendo.spawn(async move {
                    let t0 = Instant::now();
                    let t = timeout(abrir, Tunel::abrir(&evitar)).await.map_err(|_| anyhow!("no tunnel in {} s", abrir.as_secs()))??;
                    anyhow::Ok((t, t0.elapsed()))
                });
            }
            tokio::select! {
                Some(r) = abriendo.join_next() => match r.map_err(|e| anyhow!("{e}")).and_then(|r| r) {
                    Ok((tunel, tardo)) => {
                        seguidos = 0;
                        self.estrenar(tunel, tardo).await;
                    }
                    Err(e) => {
                        seguidos += 1;
                        eprintln!("a tunnel could not be opened ({seguidos}): {e:#}");
                        if seguidos >= self.t.intentos {
                            bail!("no tunnel after {seguidos} attempts: starting afresh");
                        }
                        no_antes = Instant::now() + self.t.tras_fallo * seguidos.min(12);
                    }
                },
                () = self.despierta.notified() => {}
                () = sleep(self.t.mirar) => {}
            }
        }
    }

    /// A new tunnel starts to serve. If there is one too many, the oldest leaves.
    async fn estrenar(self: &Arc<Self>, tunel: Tunel, tardo: Duration) {
        self.cuenta.tunel(tardo);
        // between 75 % and 125 % of its life, so that the change follows no clock
        let vida = self.t.vida.mul_f64(0.75 + (azar() % 1000) as f64 / 2000.0);
        let n = self.n.fetch_add(1, SeqCst);
        let nuevo = Arc::new(Vivo { n, tunel, desde: Instant::now(), vida, fallos: AtomicU32::new(0), malo: AtomicBool::new(false), cansado: AtomicBool::new(false), nombres: self.nombres.clone(), salida: Mutex::default(), anotado: Mutex::default() });
        eprintln!("tunnel up in {:.1} s", tardo.as_secs_f32());
        let sobra = {
            let mut g = self.vivos.write().await;
            g.push(nuevo.clone());
            (g.len() > self.t.tuneles).then(|| g.remove(0))
        };
        tokio::spawn(self.clone().eco(nuevo));
        if let Some(v) = sobra {
            tokio::spawn(self.clone().retirar(v));
        }
    }

    /// The tunnel that has been replaced serves what it still carries, and then its exit is no secret.
    async fn retirar(self: Arc<Self>, v: Arc<Vivo>) {
        if v.sirve() {
            sleep(self.t.relevo).await;
        }
        self.anotar(&v);
        v.tunel.cerrar().await;
        let ip = cerrojo(&v.salida).take();
        if let Some(ip) = ip {
            self.cuenta.salida_retirada(ip);
        }
    }

    /// Asks an echo service for this machine's address by both roads, as long as the tunnel serves:
    /// if they were the same, the tunnel would not be hiding anything.
    async fn eco(self: Arc<Self>, v: Arc<Vivo>) {
        loop {
            for host in eco::SERVICIOS {
                let por_nym = match timeout(self.t.conectar, v.conectar(host, 80)).await.map_err(|_| anyhow!("{host}: nothing")).and_then(|r| r) {
                    Ok(c) => {
                        self.bien(&v, host);
                        eco::ip(c, host).await
                    }
                    Err(e) => Err(e),
                };
                let Ok(por_nym) = por_nym else { continue };
                let directa = async { eco::ip(directo(host, 80).await?, host).await };
                let Ok(Ok(directa)) = timeout(Duration::from_secs(15), directa).await else { continue };
                self.cuenta.eco(host, por_nym != directa);
                if por_nym == directa {
                    eprintln!("WARNING: {host} sees the same address by both roads: this tunnel hides nothing, opening another");
                    v.malo.store(true, SeqCst);
                    self.despierta.notify_one();
                } else {
                    *cerrojo(&v.salida) = Some(por_nym.to_string());
                }
                break;
            }
            sleep(self.t.eco).await;
            if !v.sirve() || v.vieja() {
                return;
            }
        }
    }

    /// Adds to the book what a tunnel has seen since the last time.
    fn anotar(&self, v: &Vivo) {
        let e = v.tunel.estado();
        let antes = std::mem::replace(&mut *cerrojo(&v.anotado), e);
        self.cuenta.pulso(&antes, &e);
    }

    pub async fn anotar_estado(&self, cada: Duration) {
        let vivos = self.vivos.read().await.clone();
        vivos.iter().for_each(|v| self.anotar(v));
        let arriba = vivos.iter().any(|v| v.sirve());
        self.cuenta.estado(arriba, if arriba { Duration::ZERO } else { cada });
    }

    pub async fn cerrar(&self) {
        for v in self.vivos.write().await.drain(..) {
            v.tunel.cerrar().await;
        }
    }
}
