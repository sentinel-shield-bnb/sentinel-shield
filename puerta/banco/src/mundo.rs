//! A mixnet small enough to fit in this process, a real exit behind it, and what the exit reaches.
//!
//! Nine mix nodes in three layers, an entry gateway and an exit gateway. Every Sphinx packet is opened
//! layer by layer with Nym's own code, waits what its sender asked for and crosses links that take
//! between 8 and 30 ms and lose the share of packets they are told to. The clients and the exit
//! (`nym-ip-packet-router`, with its TUN interface) are Nym's; the only thing they lack is a socket.
#![allow(dead_code)]

use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{anyhow, Context, Result};
use futures::StreamExt;
use nym_client_core::client::base_client::non_wasm_helpers::setup_fs_gateways_storage;
use nym_client_core::client::base_client::storage::{gateways_storage::GatewaysDetailsStore, MixnetClientStorage};
use nym_client_core::client::key_manager::persistence::{KeyStore, OnDiskKeys};
use nym_client_core_gateways_storage::{GatewayDetails, GatewayRegistration};
use nym_crypto::asymmetric::{ed25519, x25519};
use nym_gateway_client::GatewayPacketRouter;
use nym_ip_packet_router::{Config, IpPacketRouter};
use nym_mixnet_client::forwarder::{mix_forwarding_channels, MixForwardingSender};
use nym_sdk::mixnet::{Ephemeral, MixnetClient, MixnetClientBuilder, Recipient};
use nym_sdk::{LocalGateway, PacketRouter};
use nym_sphinx::addressing::nodes::NymNodeRoutingAddress;
use nym_sphinx::forwarding::packet::MixPacket;
use nym_sphinx::framing::packet::FramedNymPacket;
use nym_sphinx::framing::processing::{process_framed_packet, MixProcessingResultData};
use nym_sphinx::DestinationAddressBytes;
use nym_task::{ShutdownToken, ShutdownTracker};
use nym_topology::provider_trait::HardcodedTopologyProvider;
use nym_topology::{CachedEpochRewardedSet, EntryDetails, NymTopology, NymTopologyMetadata, RoutingNode, SupportedRoles};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, UdpSocket};
use tokio::time::{sleep, timeout};

/// The links between nodes, and who is at the end of each road.
pub struct Red {
    tx: MixForwardingSender,
    nodos: HashMap<SocketAddr, x25519::PrivateKey>,
    buzones: Mutex<HashMap<DestinationAddressBytes, PacketRouter>>,
    perdida: f64,
    /// Nothing crosses any more; or nothing reaches these clients.
    pub corta: AtomicBool,
    pub cortados: Mutex<HashSet<DestinationAddressBytes>>,
    pub enlaces: AtomicU64,
    pub perdidos: AtomicU64,
}

impl Red {
    async fn viajar(self: Arc<Self>, mut p: MixPacket) {
        loop {
            sleep(Duration::from_secs_f64(0.008 + 0.022 * rand::random::<f64>())).await;
            self.enlaces.fetch_add(1, Relaxed);
            if self.corta.load(Relaxed) || rand::random::<f64>() < self.perdida {
                self.perdidos.fetch_add(1, Relaxed);
                return;
            }
            let NymNodeRoutingAddress::Node(a) = p.next_hop() else { return };
            let Some(clave) = self.nodos.get(&a) else { return };
            let abierto = match process_framed_packet(FramedNymPacket::from_mix_packet(p, false), clave.inner()) {
                Ok(r) => r.processing_data,
                Err(e) => return eprintln!("a packet that does not open: {e}"),
            };
            match abierto {
                MixProcessingResultData::ForwardHop { packet, delay } => {
                    if let Some(d) = delay {
                        sleep(d.to_duration()).await;
                    }
                    p = packet;
                }
                MixProcessingResultData::FinalHop { final_hop_data: f } => {
                    // the acknowledgement leaves whether or not the client is there, as in a gateway
                    if let Some(ack) = f.forward_ack {
                        let _ = self.tx.forward_client_packet_without_delay(ack);
                    }
                    if !self.cortados.lock().unwrap().contains(&f.destination) {
                        if let Some(b) = self.buzones.lock().unwrap().get(&f.destination) {
                            let _ = b.route_received(vec![f.message]);
                        }
                    }
                    return;
                }
            }
        }
    }
}

pub struct Mundo {
    pub red: Arc<Red>,
    topologia: NymTopology,
    entrada: ed25519::PublicKey,
    pub salida: ed25519::PublicKey,
}

/// `perdida`: the share of packets that each link loses. A packet crosses four or five.
pub fn mundo(perdida: f64) -> Mundo {
    // before anything asks Nym for its network: the clients here have no directory to ask
    std::env::set_var("NYM_BENCH", "1");
    nym_network_defaults::setup_env(None::<&str>);
    let mut rng = rand::rng();
    let (mut nodos, mut claves, mut set) = (Vec::new(), HashMap::new(), CachedEpochRewardedSet::default());
    for id in 1..=11u32 {
        let (e, x) = (ed25519::KeyPair::new(&mut rng), x25519::KeyPair::new(&mut rng));
        let a: SocketAddr = format!("192.0.2.{id}:1789").parse().unwrap();
        let pasarela = id >= 10;
        nodos.push(RoutingNode {
            node_id: id,
            mix_host: a,
            identity_key: *e.public_key(),
            sphinx_key: *x.public_key(),
            entry: pasarela.then(|| EntryDetails { ip_addresses: vec![a.ip()], clients_ws_port: 9000, hostname: None, clients_wss_port: None }),
            supported_roles: SupportedRoles { mixnode: !pasarela, mixnet_entry: pasarela, mixnet_exit: pasarela },
        });
        claves.insert(a, x25519::PrivateKey::from_bytes(&x.private_key().to_bytes()).unwrap());
        match id {
            1..=3 => &mut set.layer1,
            4..=6 => &mut set.layer2,
            7..=9 => &mut set.layer3,
            10 => &mut set.entry_gateways,
            _ => &mut set.exit_gateways,
        }
        .insert(id);
    }
    let (entrada, salida) = (nodos[9].identity_key, nodos[10].identity_key);
    let (tx, mut rx) = mix_forwarding_channels();
    let red = Arc::new(Red { tx, nodos: claves, buzones: Mutex::default(), perdida, corta: AtomicBool::new(false), cortados: Mutex::default(), enlaces: AtomicU64::new(0), perdidos: AtomicU64::new(0) });
    let r = red.clone();
    tokio::spawn(async move {
        while let Some(p) = rx.next().await {
            tokio::spawn(r.clone().viajar(p.packet));
        }
    });
    let topologia = NymTopology::new(NymTopologyMetadata::new(0, 0, time::OffsetDateTime::now_utc()), set, nodos);
    Mundo { red, topologia, entrada, salida }
}

/// Keys of its own and a gateway in this process: what a node does for the exit it carries.
async fn registrar<K: KeyStore, G: GatewaysDetailsStore>(claves: &K, pasarelas: &G, id: ed25519::PublicKey) -> Result<DestinationAddressBytes>
where
    K::StorageError: std::fmt::Display,
{
    let reg: GatewayRegistration = GatewayDetails::new_custom(id, None).into();
    pasarelas.store_gateway_details(&reg).await?;
    pasarelas.set_active_gateway(&id.to_base58_string()).await?;
    let c = claves.load_keys().await.map_err(|e| anyhow!("{e}"))?;
    Ok(c.identity_keypair().public_key().derive_destination_address())
}

impl Mundo {
    fn pasarela(&self, id: ed25519::PublicKey, quien: DestinationAddressBytes) -> LocalGateway {
        let (tx, rx) = futures::channel::oneshot::channel();
        let red = self.red.clone();
        tokio::spawn(async move {
            if let Ok(r) = rx.await {
                red.buzones.lock().unwrap().insert(quien, r);
            }
        });
        LocalGateway::new(id, self.red.tx.clone(), tx)
    }

    fn mapa(&self) -> Box<HardcodedTopologyProvider> {
        Box::new(HardcodedTopologyProvider::new(self.topologia.clone()))
    }

    /// A client of the mixnet as the SDK makes them by default.
    pub async fn cliente(&self) -> Result<MixnetClient> {
        let s = Ephemeral::default();
        let yo = registrar(s.key_store(), s.gateway_details_store(), self.entrada).await?;
        let c = MixnetClientBuilder::new_with_storage(s).custom_gateway_transceiver(Box::new(self.pasarela(self.entrada, yo))).custom_topology_provider(self.mapa()).build()?;
        Ok(c.connect_to_mixnet().await?)
    }

    /// Nym's exit, set up as inside a node, but free to reach the addresses of this bench.
    pub async fn salida(&self) -> Result<Recipient> {
        let dir = std::env::temp_dir().join(format!("nym-exit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir)?;
        let mut cfg = Config::new("bench").with_data_directory(&dir);
        cfg.ip_packet_router.open_proxy = true;
        cfg.ip_packet_router.allow_local_ips = true;
        cfg.base.set_no_poisson_process();
        cfg.base.debug.cover_traffic.disable_loop_cover_traffic_stream = true;
        let p = &cfg.storage_paths.common_paths;
        let claves = OnDiskKeys::new(p.keys.clone());
        nym_client_core::init::generate_new_client_keys(&mut nym_crypto::rng::os_rng(), &claves).await?;
        let yo = registrar(&claves, &setup_fs_gateways_storage(&p.gateway_registrations, None).await?, self.salida).await?;
        let (tx, rx) = futures::channel::oneshot::channel();
        let ipr = IpPacketRouter::new(cfg, ShutdownTracker::new_from_external_shutdown_token(ShutdownToken::new())).with_custom_topology_provider(self.mapa()).with_on_start(tx);
        let g = Box::new(self.pasarela(self.salida, yo));
        tokio::spawn(async move {
            if let Err(e) = ipr.run_bench(g).await {
                eprintln!("the exit has stopped: {e}");
            }
        });
        Ok(timeout(Duration::from_secs(20), rx).await.context("the exit does not start")?.context("the exit does not start")?.address)
    }
}

pub const SERVIDOR: &str = "203.0.113.7:443";

/// What the exit reaches (the addresses are this network namespace's own, see en-red.sh): a server
/// that answers with the sizes of a TLS one, name servers, and an echo service that sees one address
/// through the mixnet and another without it.
pub async fn servidor() -> Result<()> {
    let l = TcpListener::bind(SERVIDOR).await?;
    tokio::spawn(async move {
        while let Ok((mut c, _)) = l.accept().await {
            tokio::spawn(async move {
                let _ = c.set_nodelay(true);
                // a hello, and the certificates back
                if c.read_exact(&mut [0u8; 517]).await.is_err() || c.write_all(&[1u8; 3500]).await.is_err() {
                    return;
                }
                let mut b = [0u8; 400];
                while c.read_exact(&mut b).await.is_ok() {
                    let n = u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize;
                    if c.write_all(&vec![2u8; n]).await.is_err() {
                        return;
                    }
                }
            });
        }
    });
    for ns in ["1.1.1.1:53", "8.8.8.8:53", "9.9.9.9:53"] {
        let u = UdpSocket::bind(ns).await?;
        tokio::spawn(async move {
            let mut b = [0u8; 1500];
            while let Ok((n, a)) = u.recv_from(&mut b).await {
                let mut r = b[..n].to_vec();
                if n > 12 {
                    (r[2], r[3], r[7]) = (0x81, 0x80, 1);
                    r.extend_from_slice(&[0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 203, 0, 113, 7]);
                }
                let _ = u.send_to(&r, a).await;
            }
        });
    }
    for (a, ip) in [("203.0.113.7:80", "198.51.100.24"), ("203.0.113.8:80", "192.0.2.77")] {
        let l = TcpListener::bind(a).await?;
        tokio::spawn(async move {
            while let Ok((mut c, _)) = l.accept().await {
                let _ = c.read(&mut [0u8; 600]).await;
                let _ = c.write_all(format!("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{ip}\n").as_bytes()).await;
            }
        });
    }
    Ok(())
}

/// What the agent does each time it asks for something, without the encryption: a hello, the
/// certificates, a question and its answer.
pub async fn preguntar<C: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin>(c: &mut C, bytes: usize) -> Result<()> {
    timeout(Duration::from_secs(45), async {
        c.write_all(&[7u8; 517]).await?;
        c.read_exact(&mut vec![0u8; 3500]).await?;
        let mut q = [0u8; 400];
        q[..4].copy_from_slice(&(bytes as u32).to_be_bytes());
        c.write_all(&q).await?;
        c.read_exact(&mut vec![0u8; bytes]).await?;
        anyhow::Ok(())
    })
    .await
    .context("connected, and then nothing in 45 s")?
}
