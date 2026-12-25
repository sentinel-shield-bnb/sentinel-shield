//! The agent's side of the door: a Unix socket that understands one thing, `CONNECT host:443`. The
//! programs that use it need no change (it is what `HTTPS_PROXY` speaks), and their TLS goes through
//! it end to end. A second socket, the same but for hurries, is the one the agent uses while its reads
//! of a loan do not come back in time: which destinations it is good for, the door decides.

use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::UnixListener;
use tokio::sync::Semaphore;
use tokio::time::timeout;

use crate::cable::unir;
use crate::cuenta::{Cuenta, Via};
use crate::flujos::Flujos;
use crate::gestor::Gestor;

const CABEZA_MAX: usize = 8192;
const A_LA_VEZ: usize = 128;
const OCIO: Duration = Duration::from_secs(300);

pub struct Puerta {
    pub flujos: Arc<Flujos>,
    pub gestor: Arc<Gestor>,
    pub cuenta: Arc<Cuenta>,
    /// Behind the socket for hurries, where what saves a loan does not wait for the mixnet.
    pub urgente: bool,
}

pub async fn servir(escucha: UnixListener, p: Arc<Puerta>) {
    let sitio = Arc::new(Semaphore::new(A_LA_VEZ));
    loop {
        let permiso = sitio.clone().acquire_owned().await;
        match escucha.accept().await {
            Ok((c, _)) => {
                let p = p.clone();
                tokio::spawn(async move {
                    p.atender(c).await;
                    drop(permiso);
                });
            }
            Err(e) => {
                eprintln!("accept: {e}");
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    }
}

/// Reads up to the end of the request's head. Returns it and whatever came after.
async fn cabeza<C: AsyncRead + Unpin>(c: &mut C) -> Result<(String, Vec<u8>)> {
    let mut b = Vec::with_capacity(512);
    loop {
        if let Some(i) = b.windows(4).position(|x| x == b"\r\n\r\n") {
            let resto = b.split_off(i + 4);
            return Ok((String::from_utf8(b).context("not text")?, resto));
        }
        if b.len() >= CABEZA_MAX {
            bail!("too long");
        }
        if c.read_buf(&mut b).await? == 0 {
            bail!("closed before asking");
        }
    }
}

/// `CONNECT host:443 HTTP/1.1` → the host. Nothing else is understood.
fn destino(cabeza: &str) -> Result<&str, (u16, String)> {
    let linea = cabeza.lines().next().unwrap_or("");
    let mut p = linea.split(' ');
    let (metodo, a, version) = (p.next().unwrap_or(""), p.next().unwrap_or(""), p.next().unwrap_or(""));
    if p.next().is_some() || !version.starts_with("HTTP/1.") {
        return Err((400, "not a request".into()));
    }
    if metodo != "CONNECT" {
        return Err((405, "only TLS leaves by this door: CONNECT host:443".into()));
    }
    match a.rsplit_once(':') {
        Some((host, "443")) => Ok(host),
        _ => Err((403, format!("only port 443 leaves by this door, not {a}"))),
    }
}

async fn decir<C: AsyncWrite + Unpin>(c: &mut C, codigo: u16, que: &str) {
    let nombre = match codigo {
        400 => "Bad Request",
        403 => "Forbidden",
        405 => "Method Not Allowed",
        _ => "Bad Gateway",
    };
    let t = format!("{que}\n");
    let _ = c.write_all(format!("HTTP/1.1 {codigo} {nombre}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{t}", t.len()).as_bytes()).await;
    let _ = c.shutdown().await;
}

impl Puerta {
    async fn atender<C: AsyncRead + AsyncWrite + Unpin>(&self, mut c: C) {
        let Ok(Ok((texto, resto))) = timeout(Duration::from_secs(10), cabeza(&mut c)).await else {
            return decir(&mut c, 400, "not a request").await;
        };
        let host = match destino(&texto) {
            Ok(h) => h.to_ascii_lowercase(),
            Err((codigo, que)) => return decir(&mut c, codigo, &que).await,
        };
        let Some(flujo) = self.flujos.de(&host) else {
            self.cuenta.rechazada();
            // the name may come from anywhere: only what a name can hold is written down
            let nombre: String = host.chars().filter(|x| x.is_ascii_alphanumeric() || ".-".contains(*x)).take(100).collect();
            eprintln!("refused: {nombre} is not one of the agent's destinations");
            return decir(&mut c, 403, "that is not one of the agent's destinations (puerta/flujos.json)").await;
        };
        let t0 = Instant::now();
        let mut fuera = match self.gestor.conectar(&host, 443, flujo.critical, self.urgente).await {
            Ok((s, via, por)) => {
                self.cuenta.abierta(&flujo.id, via, t0.elapsed());
                if via == Via::Directo {
                    let por = por.unwrap_or_default();
                    eprintln!("{}: straight to {host}, because {por}", flujo.id);
                    self.cuenta.directa(&flujo.id, &por);
                }
                s
            }
            Err(e) => {
                self.cuenta.fallida(&flujo.id);
                return decir(&mut c, 502, &format!("{host} could not be reached through the mixnet: {e:#}")).await;
            }
        };
        if c.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n").await.is_err() || (!resto.is_empty() && fuera.write_all(&resto).await.is_err()) {
            return;
        }
        let (subida, bajada) = unir(c, fuera, OCIO).await;
        self.cuenta.movido(&flujo.id, subida + resto.len() as u64, bajada);
    }
}

#[cfg(test)]
mod tests {
    use super::destino;

    #[test]
    fn solo_connect() {
        assert_eq!(destino("CONNECT api.agentsonintents.com:443 HTTP/1.1\r\nHost: x\r\n\r\n"), Ok("api.agentsonintents.com"));
        for (t, codigo) in [
            ("GET http://api.agentsonintents.com/ HTTP/1.1\r\n\r\n", 405),
            ("CONNECT api.agentsonintents.com:80 HTTP/1.1\r\n\r\n", 403),
            ("CONNECT api.agentsonintents.com HTTP/1.1\r\n\r\n", 403),
            ("CONNECT a:443 b HTTP/1.1\r\n\r\n", 400),
            ("CONNECT a:443\r\n\r\n", 400),
            ("\r\n\r\n", 400),
        ] {
            assert_eq!(destino(t).unwrap_err().0, codigo, "{t}");
        }
    }
}
