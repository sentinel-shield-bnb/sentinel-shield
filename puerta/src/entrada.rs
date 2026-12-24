//! The other way round, for the enclave: what arrives at the machine's port is handed to the agent's
//! socket as it comes. The agent has no port of its own because it has no network. What matters in
//! there (the attestation, the owner's channel) proves itself, so the door is not trusted with it.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tokio::io::AsyncWriteExt;
use tokio::net::{TcpListener, UnixStream};
use tokio::sync::Semaphore;

use crate::cable::unir;

pub async fn servir(escucha: TcpListener, socket: PathBuf) {
    let sitio = Arc::new(Semaphore::new(256));
    loop {
        let permiso = sitio.clone().acquire_owned().await;
        let Ok((mut c, _)) = escucha.accept().await else {
            tokio::time::sleep(Duration::from_millis(200)).await;
            continue;
        };
        let socket = socket.clone();
        tokio::spawn(async move {
            match UnixStream::connect(&socket).await {
                Ok(s) => drop(unir(c, s, Duration::from_secs(300)).await),
                Err(_) => {
                    let t = "{\"error\":\"the agent is starting\"}";
                    let _ = c.write_all(format!("HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: {}\r\nRetry-After: 5\r\nConnection: close\r\n\r\n{t}", t.len()).as_bytes()).await;
                    let _ = c.shutdown().await;
                }
            }
            drop(permiso);
        });
    }
}
