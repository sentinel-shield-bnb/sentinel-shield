//! A tunnel to an exit gateway of the Nym mixnet: IP packets there and back, and nothing that waits for
//! the ones that get lost.
//!
//! The mixnet client and the TCP/IP stack are Nym's. What joins them is ours, because Nym's own
//! (nym-smolmix 4.0.0) stops for good at the first lost packet: it takes the exit's answers out of an
//! ordered stream, the exit sends each answer once, and the stream waits for the missing one for ever.
//! Besides, an exit forgets a client that has been silent for a minute, and does not tell it. In ten
//! hours against the real network that was 122 dead tunnels, and one connection in seven failed.
//!
//! IP does not need the order: TCP, above, puts its segments in place and asks again for what is
//! missing. So here:
//!
//! - each packet goes up as it comes, and the numbers the exit gives them only serve to count losses;
//! - a probe goes out every few seconds, a question for a name server beyond the exit: the exit does
//!   not forget us, and if nothing comes back in ten seconds the tunnel says that it is dead, before a
//!   rescue finds out;
//! - the exit always has enough reply blocks (what it needs to answer without knowing who we are), and
//!   recent ones: it spends the oldest first, and an old one goes through nodes that may have left;
//! - an exit has to pass a test before it carries anything.

use std::collections::VecDeque;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use bytes::{BufMut, BytesMut};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::StreamExt;
use nym_ip_packet_requests::response_helpers::{self, MixnetMessageOutcome};
use nym_ip_packet_requests::{v10, v9};
use nym_lp_data::packet::frame::{LpFrame, LpFrameHeader, LpFrameKind, SphinxStreamFrameAttributes, SphinxStreamMsgType};
use nym_sdk::mixnet::{InputMessage, MixnetClient, MixnetClientSender, MixnetMessageSender, Recipient, TransmissionLane};
use nym_smol_core::{ChannelDevice, Stack, StackConfig, TcpStream};
use tokio::sync::{oneshot, Notify};
use tokio::task::JoinHandle;
use tokio::time::{sleep, timeout};

use crate::tunel::Estado;

/// Who answers the probes: beyond the exit, so that they also say whether it reaches the Internet.
const SONDAS: [Ipv4Addr; 3] = [Ipv4Addr::new(1, 1, 1, 1), Ipv4Addr::new(9, 9, 9, 9), Ipv4Addr::new(8, 8, 8, 8)];
/// An exit forgets whoever is silent for 60 s; and a dead tunnel has to be noticed soon.
const LATIDO: Duration = Duration::from_secs(10);
/// A probe with no answer after this long is sent again, and again.
const TARDE: Duration = Duration::from_secs(3);
const INSISTIR: Duration = Duration::from_millis(1500);
/// Nothing at all from the exit, for this long after asking: the tunnel is dead.
const MUERTO: Duration = Duration::from_secs(10);

/// Bytes of a message that fit in one Sphinx packet, what a reply block takes, and what every
/// message carries besides: as Nym's code (4.0.0) cuts them up.
const CABE: usize = 1603;
const SOBRE: usize = 460;
const RESTO: usize = 22;
/// Reply blocks the exit should have in store. It keeps the last ten to ask for more.
const RESERVA: u64 = 60;
/// IP packets that travel together, at most: with this they fit in one Sphinx packet.
const BULTO: usize = 1500;

fn cerrojo<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// What the exit and this tunnel call their conversation, and the version of the protocol it is in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Hilo {
    id: u64,
    version: u8,
}

impl Hilo {
    fn sobre(self, n: u32, datos: Vec<u8>) -> Vec<u8> {
        LpFrame::new_stream(SphinxStreamFrameAttributes { stream_id: self.id, msg_type: SphinxStreamMsgType::Data, sequence_num: n }, datos).to_bytes()
    }

    /// The number and the content of a message of this conversation. The number is what makes Nym's
    /// stream wait; here it only counts.
    fn abrir(self, m: &[u8]) -> Option<(u32, &[u8])> {
        let c = LpFrameHeader::parse(m).ok().filter(|c| c.kind == LpFrameKind::SphinxStream)?;
        let a = SphinxStreamFrameAttributes::parse(&c.frame_attributes).ok()?;
        let datos = &m[LpFrameHeader::SIZE..];
        (a.stream_id == self.id && a.msg_type == SphinxStreamMsgType::Data && datos.first() == Some(&self.version)).then_some((a.sequence_num, datos))
    }

    /// IP packets, each after its length, as the exit takes them.
    fn paquetes(self, bulto: BytesMut) -> Option<Vec<u8>> {
        let p = if self.version == v10::VERSION { v10::new_data_request(bulto.freeze()) } else { v9::new_data_request(bulto.freeze()) };
        p.to_bytes().ok()
    }
}

/// What the exit agreed to: the address this tunnel has behind it, and the largest packet it takes.
#[derive(Debug, Clone, Copy)]
pub struct Trato {
    pub hilo: Hilo,
    pub ip: Ipv4Addr,
    pub mtu: Option<u16>,
}

/// Asks an exit for an address. `cuanto` is for each version of the protocol: a node may announce one
/// that it does not speak yet.
pub async fn saludar(c: &mut MixnetClient, salida: Recipient, version: u8, id: u64, cuanto: Duration) -> Result<Trato> {
    let mut ultimo = anyhow!("version {version} of its protocol is not one we know");
    for v in [v10::VERSION, v9::VERSION] {
        if v > version {
            continue;
        }
        let hilo = Hilo { id: id ^ u64::from(v), version: v };
        match timeout(cuanto, saludar_en(c, salida, hilo)).await {
            Ok(Ok(t)) => return Ok(t),
            Ok(Err(e)) => return Err(e),
            Err(_) => ultimo = anyhow!("the exit does not answer"),
        }
    }
    Err(ultimo)
}

async fn saludar_en(c: &mut MixnetClient, salida: Recipient, hilo: Hilo) -> Result<Trato> {
    let (p, id) = if hilo.version == v10::VERSION { v10::new_connect_request(None) } else { v9::new_connect_request(None) };
    let m = hilo.sobre(1, p.to_bytes()?);
    c.split_sender().send(InputMessage::new_anonymous(salida, m, SALUDO, TransmissionLane::General, None)).await?;
    while let Some(ms) = c.wait_for_messages().await {
        for m in ms {
            let Some((_, d)) = hilo.abrir(&m.message) else { continue };
            if hilo.version == v10::VERSION {
                let Ok(r) = v10::response::IpPacketResponse::from_bytes(d) else { continue };
                if r.id() == Some(id) {
                    let r = response_helpers::parse_connect_response_v10(r)?;
                    return Ok(Trato { hilo, ip: r.ips.ipv4, mtu: Some(r.mtu) });
                }
            } else {
                let Ok(r) = v9::response::IpPacketResponse::from_bytes(d) else { continue };
                if r.id() == Some(id) {
                    return Ok(Trato { hilo, ip: response_helpers::parse_connect_response(r)?.ipv4, mtu: None });
                }
            }
        }
    }
    bail!("the mixnet client has stopped")
}

/// Reply blocks that go with the greeting: the ten that an exit never spends, and some to answer with.
const SALUDO: u32 = 20;

/// A question for a name server, whole, with its IP and UDP headers: the root's address, which it
/// answers by itself and in few bytes. `n` is the question's number.
fn sonda(de: Ipv4Addr, a: Ipv4Addr, puerto: u16, n: u16) -> Vec<u8> {
    const DNS: usize = 17;
    let udp = (8 + DNS) as u8;
    let mut b = Vec::with_capacity(28 + DNS);
    b.extend_from_slice(&[0x45, 0, 0, 20 + udp, 0, 0, 0x40, 0, 64, 17, 0, 0]);
    b.extend_from_slice(&de.octets());
    b.extend_from_slice(&a.octets());
    let s = suma(&b).to_be_bytes();
    b[10..12].copy_from_slice(&s);
    b.extend_from_slice(&puerto.to_be_bytes());
    b.extend_from_slice(&[0, 53, 0, udp, 0, 0]);
    b.extend_from_slice(&n.to_be_bytes());
    b.extend_from_slice(&[1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1]);
    // the UDP sum also covers both addresses, the protocol and the length
    let falsa = [&b[12..20], &[0, 17, 0, udp], &b[20..]].concat();
    b[26..28].copy_from_slice(&suma(&falsa).max(1).to_be_bytes());
    b
}

/// The number of the probe that this packet answers, if it does.
fn vuelta(b: &[u8], mia: Ipv4Addr, puerto: u16) -> Option<u16> {
    let c = usize::from(b.first()? & 0x0f) * 4;
    let u = b.get(c..c + 11)?;
    let es = b[0] >> 4 == 4 && b[9] == 17 && b[16..20] == mia.octets() && u[..2] == [0, 53] && u[2..4] == puerto.to_be_bytes() && u[10] & 0x80 != 0;
    es.then(|| u16::from_be_bytes([u[8], u[9]]))
}

fn suma(b: &[u8]) -> u16 {
    let mut s: u32 = b.chunks(2).map(|x| u32::from(x[0]) << 8 | u32::from(*x.get(1).unwrap_or(&0))).sum();
    while s > 0xffff {
        s = (s & 0xffff) + (s >> 16);
    }
    !(s as u16)
}

/// How the tunnel is: what it hears from the exit, how long a probe takes, what gets lost.
pub struct Pulso {
    puerto: u16,
    mia: Ipv4Addr,
    vivo: AtomicBool,
    d: Mutex<Dentro>,
    prisa: Notify,
}

struct Dentro {
    /// The last thing heard from the exit, whatever it was.
    oido: Instant,
    n: u16,
    ultimo: Option<Instant>,
    /// Probes with no answer yet, and the last round trips (ms).
    vuelo: VecDeque<(u16, Instant)>,
    vueltas: VecDeque<u32>,
    pedidos: u64,
    vueltos: u64,
    /// Messages with packets that came from the exit, and the highest number it gave one.
    llegados: u64,
    mayor: u32,
    /// Reply blocks sent, and spent by the exit.
    mandados: u64,
    gastados: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Toca {
    Ya,
    En(Duration),
    Muerto,
}

impl Pulso {
    fn nuevo(puerto: u16, mia: Ipv4Addr) -> Self {
        let d = Dentro { oido: Instant::now(), n: 0, ultimo: None, vuelo: VecDeque::new(), vueltas: VecDeque::new(), pedidos: 0, vueltos: 0, llegados: 0, mayor: 0, mandados: u64::from(SALUDO), gastados: 1 };
        Self { puerto, mia, vivo: AtomicBool::new(true), d: Mutex::new(d), prisa: Notify::new() }
    }

    pub fn vivo(&self) -> bool {
        self.vivo.load(SeqCst)
    }

    pub fn estado(&self) -> Estado {
        let d = cerrojo(&self.d);
        let mut v: Vec<u32> = d.vueltas.iter().copied().collect();
        v.sort_unstable();
        Estado { vuelta_ms: v.get(v.len() / 2).copied(), sondas: (d.pedidos, d.vueltos), mensajes: (u64::from(d.mayor).max(d.llegados), d.llegados) }
    }

    /// Something that went through here has failed: a probe, now.
    pub fn dudar(&self) {
        let mut d = cerrojo(&self.d);
        if d.ultimo.is_some_and(|u| u.elapsed() > INSISTIR) {
            d.ultimo = None;
            self.prisa.notify_one();
        }
    }

    fn sonda(&self) -> Vec<u8> {
        let mut d = cerrojo(&self.d);
        let ahora = Instant::now();
        d.n = d.n.wrapping_add(1);
        d.pedidos += 1;
        d.ultimo = Some(ahora);
        let n = d.n;
        d.vuelo.push_back((n, ahora));
        while d.vuelo.len() > 32 {
            d.vuelo.pop_front();
        }
        sonda(self.mia, SONDAS[usize::from(n) % SONDAS.len()], self.puerto, n)
    }

    /// Whether it is time for a probe, or to give the exit up.
    fn toca(&self, ahora: Instant) -> Toca {
        let d = cerrojo(&self.d);
        let Some(ultimo) = d.ultimo else { return Toca::Ya };
        let mut callados = d.vuelo.iter().filter(|(_, t)| *t > d.oido).map(|(_, t)| *t);
        let cuando = match callados.next() {
            None => ultimo + LATIDO,
            // since the first probe with nothing heard after it
            Some(t) if ahora.saturating_duration_since(t) > MUERTO && callados.count() >= 3 => return Toca::Muerto,
            Some(t) => (ultimo + INSISTIR).max(t + TARDE),
        };
        match cuando.checked_duration_since(ahora) {
            Some(x) if !x.is_zero() => Toca::En(x),
            _ => Toca::Ya,
        }
    }

    /// The next probe, when its time comes; `None` if the tunnel is dead. Nothing changes until it
    /// returns, so it can be dropped halfway.
    async fn latir(&self) -> Option<Vec<u8>> {
        loop {
            match self.toca(Instant::now()) {
                Toca::Ya => return Some(self.sonda()),
                Toca::Muerto => return None,
                Toca::En(x) => tokio::select! {
                    () = sleep(x) => {}
                    () = self.prisa.notified() => {}
                },
            }
        }
    }

    fn oir(&self, n: u32) {
        let mut d = cerrojo(&self.d);
        d.oido = Instant::now();
        if n == 0 {
            // its answer to a request, not packets
            d.gastados += 1;
            return;
        }
        d.llegados += 1;
        // what got lost on the way was spent as well
        d.gastados += u64::from(n.saturating_sub(d.mayor));
        d.mayor = d.mayor.max(n);
    }

    fn volver(&self, n: u16) {
        let mut d = cerrojo(&self.d);
        if let Some(i) = d.vuelo.iter().position(|x| x.0 == n) {
            if let Some((_, t)) = d.vuelo.remove(i) {
                d.vueltos += 1;
                d.vueltas.push_back(t.elapsed().as_millis().min(60_000) as u32);
                if d.vueltas.len() > 30 {
                    d.vueltas.pop_front();
                }
            }
        }
    }

    /// How many reply blocks to send with a message of `largo` bytes. Every Sphinx packet waits its
    /// turn, so with enough of them in store only those that travel for nothing go.
    fn sobres(&self, largo: usize) -> u32 {
        let mut d = cerrojo(&self.d);
        let hay = d.mandados.saturating_sub(d.gastados);
        let caben = |paquetes: usize| ((paquetes * CABE).saturating_sub(RESTO + largo) / SOBRE) as u32;
        let justos = (RESTO + largo + SOBRE).div_ceil(CABE);
        let n = match hay {
            _ if hay < RESERVA => caben(justos + 1),
            _ if hay < 2 * RESERVA => caben(justos),
            _ => 1,
        }
        .clamp(1, 10);
        d.mandados += u64::from(n);
        n
    }
}

/// A tunnel that is up.
pub struct Cruce {
    pila: Stack,
    pub pulso: Arc<Pulso>,
    red: UnboundedSender<Vec<u8>>,
    parar: Mutex<Option<oneshot::Sender<bool>>>,
    tarea: tokio::sync::Mutex<Option<JoinHandle<Option<MixnetClient>>>>,
}

impl Cruce {
    /// Puts packets through a client that already has an exit's word.
    pub fn nuevo(c: MixnetClient, salida: Recipient, t: Trato) -> Self {
        let (de_la_red, dentro) = unbounded();
        let (red, fuera) = unbounded();
        // above the ports that the stack gives its own sockets
        let pulso = Arc::new(Pulso::nuevo(61_000 + (t.hilo.id >> 16) as u16 % 4000, t.ip));
        let pila = Stack::new(ChannelDevice::new(dentro, red.clone(), t.mtu.map(usize::from)), StackConfig::new(t.ip));
        let (parar, para) = oneshot::channel();
        let tarea = tokio::spawn(llevar(c, salida, t.hilo, fuera, de_la_red, pulso.clone(), para));
        Self { pila, pulso, red, parar: Mutex::new(Some(parar)), tarea: tokio::sync::Mutex::new(Some(tarea)) }
    }

    pub async fn tcp(&self, a: SocketAddr) -> Result<TcpStream> {
        Ok(self.pila.tcp_connect(a).await?)
    }

    /// Sends one UDP packet and waits for what comes back.
    pub async fn preguntar(&self, a: SocketAddr, que: &[u8], cuanto: Duration) -> Result<Vec<u8>> {
        let u = self.pila.udp_socket().await?;
        u.send_to(que, a).await?;
        let mut b = vec![0u8; 1500];
        let (n, _) = timeout(cuanto, u.recv_from(&mut b)).await.context("no answer from the name server")??;
        b.truncate(n);
        Ok(b)
    }

    /// Eight probes in a row. An exit that loses more than two, or takes seconds, is not good for a
    /// rescue; better to know before it carries one.
    pub async fn examinar(&self) -> Result<Estado> {
        const TANDA: u64 = 8;
        for _ in 0..TANDA {
            let _ = self.red.unbounded_send(self.pulso.sonda());
            sleep(Duration::from_millis(80)).await;
        }
        let (mut e, mut nueva) = (self.pulso.estado(), Instant::now());
        // five seconds for the first, and one more after each for the ones that may be missing
        while e.sondas.1 < TANDA && self.pulso.vivo() && nueva.elapsed() < Duration::from_secs(if e.sondas.1 < TANDA - 2 { 5 } else { 1 }) {
            sleep(Duration::from_millis(50)).await;
            let otra = self.pulso.estado();
            if otra.sondas.1 > e.sondas.1 {
                nueva = Instant::now();
            }
            e = otra;
        }
        let ms = e.vuelta_ms.unwrap_or(u32::MAX);
        if e.sondas.1 < TANDA - 2 {
            bail!("only {} of {TANDA} probes came back", e.sondas.1);
        }
        if ms > 2500 {
            bail!("{ms} ms there and back");
        }
        Ok(e)
    }

    /// Stops and gives the client back, to try another exit with it.
    pub async fn dejar(self) -> Option<MixnetClient> {
        self.parar(true).await
    }

    pub async fn cerrar(&self) {
        self.parar(false).await;
    }

    async fn parar(&self, devuelve: bool) -> Option<MixnetClient> {
        if let Some(p) = cerrojo(&self.parar).take() {
            let _ = p.send(devuelve);
        }
        let t = self.tarea.lock().await.take()?;
        timeout(Duration::from_secs(10), t).await.ok()?.ok()?
    }
}

/// Everything that crosses, until the exit goes quiet or somebody says stop.
async fn llevar(mut c: MixnetClient, salida: Recipient, hilo: Hilo, fuera: UnboundedReceiver<Vec<u8>>, dentro: UnboundedSender<Vec<u8>>, pulso: Arc<Pulso>, para: oneshot::Receiver<bool>) -> Option<MixnetClient> {
    let manda = c.split_sender();
    let devuelve = tokio::select! {
        () = mandar(manda, salida, hilo, fuera, &pulso) => false,
        () = recibir(&mut c, hilo, dentro, &pulso) => false,
        r = para => r.unwrap_or(false),
    };
    pulso.vivo.store(false, SeqCst);
    if devuelve {
        return Some(c);
    }
    c.disconnect().await;
    None
}

async fn mandar(c: MixnetClientSender, salida: Recipient, hilo: Hilo, mut fuera: UnboundedReceiver<Vec<u8>>, pulso: &Pulso) {
    let (mut n, mut queda) = (1u32, None::<Vec<u8>>);
    loop {
        let primero = match queda.take() {
            Some(p) => Some(p),
            None => tokio::select! {
                p = fuera.next() => p,
                e = pulso.latir() => e,
            },
        };
        let Some(primero) = primero else { return };
        let mut bulto = BytesMut::with_capacity(BULTO);
        let mete = |b: &mut BytesMut, p: &[u8]| {
            b.put_u16(p.len() as u16);
            b.put_slice(p);
        };
        mete(&mut bulto, &primero);
        // whatever is already waiting goes with it
        while let Ok(p) = fuera.try_recv() {
            if bulto.len() + 2 + p.len() > BULTO {
                queda = Some(p);
                break;
            }
            mete(&mut bulto, &p);
        }
        let Some(p) = hilo.paquetes(bulto) else { continue };
        n = n.wrapping_add(1);
        let m = hilo.sobre(n, p);
        let sobres = pulso.sobres(m.len());
        if c.send(InputMessage::new_anonymous(salida, m, sobres, TransmissionLane::General, None)).await.is_err() {
            return;
        }
    }
}

async fn recibir(c: &mut MixnetClient, hilo: Hilo, dentro: UnboundedSender<Vec<u8>>, pulso: &Pulso) {
    while let Some(ms) = c.wait_for_messages().await {
        for m in ms {
            let Some((n, d)) = hilo.abrir(&m.message) else { continue };
            pulso.oir(n);
            match response_helpers::handle_ipr_response(d) {
                Some(MixnetMessageOutcome::IpPackets(ps)) => {
                    for p in ps {
                        match vuelta(&p, pulso.mia, pulso.puerto) {
                            Some(n) => pulso.volver(n),
                            None if dentro.unbounded_send(p.to_vec()).is_err() => return,
                            None => {}
                        }
                    }
                }
                Some(MixnetMessageOutcome::Disconnect) => return,
                None => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const YO: Ipv4Addr = Ipv4Addr::new(10, 0, 7, 9);

    #[test]
    fn una_sonda_y_su_vuelta() {
        let q = sonda(YO, SONDAS[0], 61_234, 0xbeef);
        assert_eq!((q.len(), usize::from(q[3]), suma(&q[..20])), (45, 45, 0), "the header adds up");
        assert_eq!(suma(&[&q[12..20], &[0, 17, 0, 25], &q[20..]].concat()), 0, "and so does the rest");
        assert_eq!(vuelta(&q, YO, 61_234), None, "a question is not an answer");
        let mut r = q.clone();
        r[12..16].copy_from_slice(&SONDAS[0].octets());
        r[16..20].copy_from_slice(&YO.octets());
        r[20..24].copy_from_slice(&[0, 53, 0xef, 0x32]);
        r[30] |= 0x80;
        assert_eq!(vuelta(&r, YO, 61_234), Some(0xbeef));
        assert_eq!(vuelta(&r, YO, 61_235), None, "the answer to something else");
        assert_eq!(vuelta(&r, SONDAS[1], 61_234), None, "to another address");
        for i in 0..r.len() {
            vuelta(&r[..i], YO, 61_234); // never panics
        }
    }

    #[test]
    fn la_conversacion_es_la_nuestra() {
        let h = Hilo { id: 0x0102_0304_0506_0708, version: v10::VERSION };
        let m = h.sobre(9, vec![v10::VERSION, 1, 2]);
        assert_eq!(h.abrir(&m), Some((9, &[v10::VERSION, 1, 2][..])));
        assert_eq!(Hilo { id: 5, ..h }.abrir(&m), None);
        assert_eq!(Hilo { version: v9::VERSION, ..h }.abrir(&m), None);
        for i in 0..m.len() {
            h.abrir(&m[..i]);
        }
    }

    fn de(p: &Pulso, hace: Duration) {
        let mut d = cerrojo(&p.d);
        let atras = |t: &mut Instant| *t -= hace;
        atras(&mut d.oido);
        d.ultimo.as_mut().map(atras);
        d.vuelo.iter_mut().for_each(|x| atras(&mut x.1));
    }

    #[test]
    fn un_tunel_callado_se_da_por_muerto() {
        let p = Pulso::nuevo(1, YO);
        let s = Duration::from_secs;
        assert_eq!(p.toca(Instant::now()), Toca::Ya, "the first, at once");
        p.sonda();
        p.oir(1);
        p.volver(1);
        assert!(matches!(p.toca(Instant::now()), Toca::En(x) if x > s(9)), "answered: the next in ten seconds");
        de(&p, s(11));
        assert_eq!(p.toca(Instant::now()), Toca::Ya);
        p.sonda();
        assert!(matches!(p.toca(Instant::now()), Toca::En(x) if x > s(2) && x <= s(3)), "three seconds for it to come back");
        for _ in 0..5 {
            de(&p, Duration::from_millis(3100));
            assert_eq!(p.toca(Instant::now()), if p.estado().sondas.0 < 5 { Toca::Ya } else { Toca::Muerto });
            if p.toca(Instant::now()) == Toca::Ya {
                p.sonda();
            }
        }
        assert_eq!(p.toca(Instant::now()), Toca::Muerto);
        // anything from the exit, even if it is not an answer, and it is alive
        p.oir(0);
        assert!(matches!(p.toca(Instant::now()), Toca::En(_)));
        // a machine that was asleep has not asked enough times to say that nobody answers
        let q = Pulso::nuevo(1, YO);
        q.sonda();
        de(&q, s(3600));
        assert_eq!(q.toca(Instant::now()), Toca::Ya);
    }

    #[test]
    fn cuenta_lo_que_se_pierde() {
        let p = Pulso::nuevo(1, YO);
        for n in [1, 2, 5, 4, 0] {
            p.oir(n);
        }
        assert_eq!(p.estado().mensajes, (5, 4), "the third is missing, the fourth only came late");
        // one for the greeting, five numbered and the answer without a number
        assert_eq!(cerrojo(&p.d).gastados, 7);
    }

    #[test]
    fn el_nodo_siempre_tiene_con_que_contestar() {
        let p = Pulso::nuevo(1, YO);
        let hay = || {
            let d = cerrojo(&p.d);
            d.mandados - d.gastados
        };
        // little in store: what fits in one packet more than needed
        assert_eq!((p.sobres(90), p.sobres(1500)), (6, 7));
        while hay() < RESERVA {
            p.sobres(90);
        }
        assert_eq!((p.sobres(90), p.sobres(1100), p.sobres(1500)), (3, 1, 3), "enough: only what travels for nothing");
        while hay() < 2 * RESERVA {
            p.sobres(90);
        }
        assert_eq!(p.sobres(90), 1, "more than enough");
    }
}
