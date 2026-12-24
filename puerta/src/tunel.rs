//! One tunnel through the Nym mixnet: a TCP/IP stack of its own whose packets leave through an exit
//! gateway (cruce.rs). In the tests and the rehearsals, a stand-in takes its place (feature
//! `standin`), and a published build does not have it.

use std::net::SocketAddr;
use std::time::Duration;

use anyhow::Result;
use tokio::io::{AsyncRead, AsyncWrite};

pub trait Cable: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Cable for T {}
/// An open connection, whichever road it took.
pub type Caja = Box<dyn Cable>;

/// What a tunnel says of itself, counted since it opened.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Estado {
    /// The median round trip (ms).
    pub vuelta_ms: Option<u32>,
    /// Probes sent, and answered.
    pub sondas: (u64, u64),
    /// Messages the exit has sent, and those that have come.
    pub mensajes: (u64, u64),
}

pub enum Tunel {
    // with the stand-in, nobody opens one of these
    #[cfg(feature = "nym")]
    #[cfg_attr(any(test, feature = "standin"), allow(dead_code))]
    Nym(Box<crate::cruce::Cruce>, String),
    #[cfg(any(test, feature = "standin"))]
    Falso(falso::Falso),
}

impl Tunel {
    /// A new client of the mixnet, with a new identity, through an exit that has passed a test and is
    /// not one of `evitar`.
    pub async fn abrir(evitar: &[String]) -> Result<Self> {
        let _ = evitar;
        #[cfg(any(test, feature = "standin"))]
        return Ok(Self::Falso(falso::Falso::abrir().await?));
        #[cfg(all(feature = "nym", not(any(test, feature = "standin"))))]
        return crate::nodos::abrir(evitar).await.map(|(c, id)| Self::Nym(Box::new(c), id));
        #[cfg(not(any(feature = "nym", test, feature = "standin")))]
        anyhow::bail!("built without the mixnet");
    }

    /// The identity of its exit.
    pub fn salida(&self) -> &str {
        match self {
            #[cfg(feature = "nym")]
            Self::Nym(_, id) => id,
            #[cfg(any(test, feature = "standin"))]
            Self::Falso(_) => "stand-in",
        }
    }

    /// Whether the exit is still there.
    pub fn vivo(&self) -> bool {
        match self {
            #[cfg(feature = "nym")]
            Self::Nym(c, _) => c.pulso.vivo(),
            #[cfg(any(test, feature = "standin"))]
            Self::Falso(t) => t.vivo(),
        }
    }

    pub fn estado(&self) -> Estado {
        match self {
            #[cfg(feature = "nym")]
            Self::Nym(c, _) => c.pulso.estado(),
            #[cfg(any(test, feature = "standin"))]
            Self::Falso(_) => Estado::default(),
        }
    }

    /// Something has failed through it: it had better see now whether the exit is still there.
    pub fn dudar(&self) {
        #[cfg(feature = "nym")]
        #[allow(irrefutable_let_patterns)]
        if let Self::Nym(c, _) = self {
            c.pulso.dudar();
        }
    }

    /// It has died: its exit is not used again for some hours.
    pub fn culpar(&self) {
        #[cfg(all(feature = "nym", not(any(test, feature = "standin"))))]
        crate::nodos::mala(self.salida());
    }

    pub async fn tcp(&self, a: SocketAddr) -> Result<Caja> {
        match self {
            #[cfg(feature = "nym")]
            Self::Nym(c, _) => Ok(Box::new(c.tcp(a).await?)),
            #[cfg(any(test, feature = "standin"))]
            Self::Falso(t) => t.tcp(a).await,
        }
    }

    /// Sends one UDP packet and waits for what comes back.
    pub async fn preguntar(&self, a: SocketAddr, que: &[u8], cuanto: Duration) -> Result<Vec<u8>> {
        let _ = (&a, &que, &cuanto);
        match self {
            #[cfg(feature = "nym")]
            Self::Nym(c, _) => c.preguntar(a, que, cuanto).await,
            #[cfg(any(test, feature = "standin"))]
            Self::Falso(t) => tokio::time::timeout(cuanto, t.preguntar(que)).await.map_err(|_| anyhow::anyhow!("no answer from the name server"))?,
        }
    }

    pub async fn cerrar(&self) {
        #[cfg(feature = "nym")]
        #[allow(irrefutable_let_patterns)]
        if let Self::Nym(c, _) = self {
            c.cerrar().await;
        }
    }
}

/// The other road, without the mixnet: for the echo check, and for a rescue while Nym is down.
pub async fn directo(host: &str, puerto: u16) -> Result<Caja> {
    #[cfg(any(test, feature = "standin"))]
    return falso::directo(host, puerto).await;
    #[cfg(not(any(test, feature = "standin")))]
    return Ok(Box::new(tokio::net::TcpStream::connect((host, puerto)).await?));
}

#[cfg(any(test, feature = "standin"))]
pub mod falso {
    //! A «mixnet» that is a wait and a local server: every address it is asked for is that server.
    //! The direct road leads to another, so that a test can tell which one a connection took.
    use super::Caja;
    use anyhow::{bail, Context, Result};
    use std::net::SocketAddr;
    use std::sync::Mutex;
    use std::time::Duration;
    use tokio::net::TcpStream;

    #[derive(Debug, Clone, Default)]
    pub struct Ensayo {
        /// What plays the Internet behind the mixnet, and what plays it without.
        pub mixnet: Option<SocketAddr>,
        pub directo: Option<SocketAddr>,
        pub espera: Duration,
        pub caida: bool,
        /// Tunnels, by the order they were opened in: those that have gone quiet, and those whose
        /// connections never open.
        pub mudos: Vec<u32>,
        pub cuelga: Vec<u32>,
        pub abiertos: u32,
    }

    pub static ENSAYO: Mutex<Option<Ensayo>> = Mutex::new(None);

    /// The tests set it; a rehearsal gives it by environment.
    fn ensayo() -> Ensayo {
        let mut g = ENSAYO.lock().unwrap_or_else(|e| e.into_inner());
        let e = g.get_or_insert_with(|| {
            let a = |n: &str| std::env::var(n).ok().and_then(|x| x.parse().ok());
            Ensayo { mixnet: a("DOOR_STANDIN"), directo: a("DOOR_STANDIN_DIRECT"), espera: Duration::from_millis(std::env::var("DOOR_STANDIN_MS").ok().and_then(|x| x.parse().ok()).unwrap_or(0)), ..Default::default() }
        });
        let mut e = e.clone();
        e.caida |= std::env::var("DOOR_STANDIN_DOWN_FILE").is_ok_and(|f| std::path::Path::new(&f).exists());
        e
    }

    pub async fn directo(host: &str, puerto: u16) -> Result<Caja> {
        let a = ensayo().directo.with_context(|| format!("no direct road to {host}:{puerto} in this rehearsal"))?;
        Ok(Box::new(TcpStream::connect(a).await?))
    }

    pub struct Falso(u32);

    impl Falso {
        pub fn vivo(&self) -> bool {
            !ensayo().mudos.contains(&self.0)
        }

        pub async fn abrir() -> Result<Self> {
            let e = ensayo();
            tokio::time::sleep(e.espera).await;
            if e.caida {
                bail!("the stand-in is down");
            }
            let mut g = ENSAYO.lock().unwrap_or_else(|e| e.into_inner());
            let x = g.get_or_insert_with(Ensayo::default);
            x.abiertos += 1;
            Ok(Self(x.abiertos))
        }

        pub async fn tcp(&self, _a: SocketAddr) -> Result<Caja> {
            let e = ensayo();
            tokio::time::sleep(e.espera).await;
            if e.caida {
                bail!("the stand-in is down");
            }
            if e.cuelga.contains(&self.0) {
                std::future::pending::<()>().await;
            }
            Ok(Box::new(TcpStream::connect(e.mixnet.context("DOOR_STANDIN")?).await?))
        }

        /// Every name is 203.0.113.7, for a minute.
        pub async fn preguntar(&self, q: &[u8]) -> Result<Vec<u8>> {
            let e = ensayo();
            tokio::time::sleep(e.espera).await;
            if e.caida {
                bail!("the stand-in is down");
            }
            let mut b = q.to_vec();
            b[2] = 0x81;
            b[3] = 0x80;
            b[7] = 1;
            b.extend_from_slice(&[0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 203, 0, 113, 7]);
            Ok(b)
        }
    }
}
