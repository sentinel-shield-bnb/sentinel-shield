//! The door from end to end, with a stand-in for the mixnet: two local servers play the Internet, one
//! behind the mixnet and one without it, and each says which it is.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, UnixListener, UnixStream};
use tokio::sync::{Mutex, MutexGuard};
use tokio::time::{sleep, timeout};

use crate::cuenta::Cuenta;
use crate::flujos::Flujos;
use crate::gestor::{Gestor, Tiempos};
use crate::proxy::{servir, Puerta};
use crate::tunel::falso::{Ensayo, ENSAYO};

// the stand-in is one for the whole program: one test at a time
static TURNO: Mutex<()> = Mutex::const_new(());

struct Banco {
    _turno: MutexGuard<'static, ()>,
    dir: PathBuf,
    cuenta: Arc<Cuenta>,
    tareas: Vec<tokio::task::JoinHandle<()>>,
}

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

/// Answers an HTTP question with its address, and echoes anything else after its name.
async fn internet(nombre: &'static str, ip: &'static str) -> std::net::SocketAddr {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let a = l.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((mut c, _)) = l.accept().await {
            tokio::spawn(async move {
                let mut b = vec![0; 4096];
                while let Ok(n) = c.read(&mut b).await {
                    if n == 0 {
                        break;
                    }
                    if b.starts_with(b"GET / ") {
                        let _ = c.write_all(format!("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{ip}\n").as_bytes()).await;
                        break;
                    }
                    let _ = c.write_all(format!("{nombre}:{}", String::from_utf8_lossy(&b[..n])).as_bytes()).await;
                }
            });
        }
    });
    a
}

async fn banco(t: Tiempos, fallback: bool, caida: bool, misma_ip: bool) -> Banco {
    let turno = TURNO.lock().await;
    let (a, b) = (internet("mixnet", "198.51.100.24").await, internet("directo", if misma_ip { "198.51.100.24" } else { "203.0.113.9" }).await);
    *ENSAYO.lock().unwrap() = Some(Ensayo { mixnet: Some(a), directo: Some(b), espera: ms(5), caida, ..Default::default() });
    let dir = std::env::temp_dir().join(format!("shield-door-{}-{:?}", std::process::id(), std::thread::current().id()).replace(['(', ')'], ""));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let cuenta = Arc::new(Cuenta::abrir(None, &["bnb".into()], fallback));
    let gestor = Gestor::nuevo(t, fallback, cuenta.clone());
    let flujos = Arc::new(Flujos::leer(None).unwrap());
    let mut tareas = Vec::new();
    for (n, urgente) in [("out.sock", false), ("urgent.sock", true)] {
        let l = UnixListener::bind(dir.join(n)).unwrap();
        tareas.push(tokio::spawn(servir(l, Arc::new(Puerta { flujos: flujos.clone(), gestor: gestor.clone(), cuenta: cuenta.clone(), urgente }))));
    }
    tareas.push(tokio::spawn(async move {
        let _ = gestor.mantener().await;
    }));
    Banco { _turno: turno, dir, cuenta, tareas }
}

impl Drop for Banco {
    fn drop(&mut self) {
        self.tareas.iter().for_each(|t| t.abort());
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl Banco {
    /// Asks the door for something and returns its first line, and what comes back through the cable.
    async fn pedir(&self, linea: &str) -> (String, String) {
        self.pedir_en("out.sock", linea).await
    }

    async fn pedir_en(&self, socket: &str, linea: &str) -> (String, String) {
        let mut c = UnixStream::connect(self.dir.join(socket)).await.unwrap();
        c.write_all(format!("{linea}\r\nHost: x\r\n\r\n").as_bytes()).await.unwrap();
        let mut b = vec![0; 4096];
        let n = timeout(Duration::from_secs(20), c.read(&mut b)).await.expect("the door answers").unwrap();
        let t = String::from_utf8_lossy(&b[..n]).into_owned();
        let primera = t.lines().next().unwrap_or("").to_string();
        if !primera.contains(" 200 ") {
            return (primera, t);
        }
        c.write_all(b"hola").await.unwrap();
        let n = timeout(Duration::from_secs(5), c.read(&mut b)).await.expect("the other end answers").unwrap();
        (primera, String::from_utf8_lossy(&b[..n]).into_owned())
    }

    fn hoy(&self) -> crate::cuenta::Dia {
        self.cuenta.copia().days.values().next_back().unwrap().clone()
    }
}

fn cambiar(f: impl FnOnce(&mut Ensayo)) {
    f(ENSAYO.lock().unwrap().as_mut().unwrap());
}

fn caer(si: bool) {
    cambiar(|e| e.caida = si);
}

fn abiertos() -> u32 {
    ENSAYO.lock().unwrap().as_ref().unwrap().abiertos
}

fn rapidos() -> Tiempos {
    let min = Duration::from_secs(60);
    Tiempos { tuneles: 1, abrir: ms(500), conectar: ms(300), otra: ms(60), apuro: ms(200), gracia: ms(400), vida: min, relevo: ms(50), eco: min, tras_fallo: ms(20), mirar: ms(50), intentos: 1000 }
}

const BNB: &str = "CONNECT bsc-rpc.publicnode.com:443 HTTP/1.1";
const IA: &str = "CONNECT cloud-api.near.ai:443 HTTP/1.1";

#[tokio::test(flavor = "multi_thread")]
async fn lo_de_la_lista_por_la_mixnet_y_nada_mas() {
    let b = banco(rapidos(), true, false, false).await;
    let (l, eco) = b.pedir(BNB).await;
    assert_eq!((l.as_str(), eco.as_str()), ("HTTP/1.1 200 Connection established", "mixnet:hola"));
    assert_eq!(b.pedir("CONNECT BSC-RPC.publicnode.com:443 HTTP/1.1").await.1, "mixnet:hola", "a name is the same in capitals");
    for (q, codigo) in [
        ("CONNECT evil.example:443 HTTP/1.1", "403"),
        ("CONNECT bsc-rpc.publicnode.com.evil.example:443 HTTP/1.1", "403"),
        ("CONNECT 127.0.0.1:443 HTTP/1.1", "403"),
        ("CONNECT bsc-rpc.publicnode.com:80 HTTP/1.1", "403"),
        ("GET http://bsc-rpc.publicnode.com/ HTTP/1.1", "405"),
        ("hola", "400"),
    ] {
        assert!(b.pedir(q).await.0.starts_with(&format!("HTTP/1.1 {codigo}")), "{q}");
    }
    sleep(ms(100)).await;
    let d = b.hoy();
    assert_eq!((d.flows["bnb"].mixnet, d.flows["bnb"].direct, d.refused), (2, 0, 3));
    assert_eq!((d.flows["bnb"].up, d.flows["bnb"].down), (8, 22));
}

#[tokio::test(flavor = "multi_thread")]
async fn con_la_mixnet_caida_solo_sale_lo_que_salva_un_prestamo() {
    let b = banco(rapidos(), true, true, false).await;
    // at first it waits for the mixnet; past the grace, what saves a loan goes straight, and it says why
    assert!(b.pedir(IA).await.0.starts_with("HTTP/1.1 502"));
    sleep(ms(500)).await;
    assert_eq!(b.pedir(BNB).await.1, "directo:hola");
    let (l, t) = b.pedir(IA).await;
    assert!(l.starts_with("HTTP/1.1 502") && t.contains("mixnet"), "{t}");
    let libro = b.cuenta.copia();
    assert_eq!(libro.direct.len(), 1);
    assert!(libro.direct[0].flow == "bnb" && libro.direct[0].why.contains("the mixnet had been down"), "{:?}", libro.direct);
    // and once it is back, everything goes through it again
    caer(false);
    sleep(ms(700)).await;
    assert_eq!(b.pedir(BNB).await.1, "mixnet:hola");
    assert_eq!(b.pedir(IA).await.1, "mixnet:hola");
    let d = b.hoy();
    assert_eq!((d.flows["bnb"].mixnet, d.flows["bnb"].direct), (1, 1));
}

#[tokio::test(flavor = "multi_thread")]
async fn sin_permiso_no_sale_nada_por_fuera() {
    let b = banco(rapidos(), false, true, false).await;
    sleep(ms(500)).await;
    assert!(b.pedir(BNB).await.0.starts_with("HTTP/1.1 502"));
    assert_eq!((b.hoy().flows["bnb"].direct, b.hoy().flows["bnb"].failed), (0, 1));
}

#[tokio::test(flavor = "multi_thread")]
async fn un_tunel_que_deja_de_ir_se_cambia() {
    let b = banco(rapidos(), false, false, false).await;
    assert_eq!(b.pedir(BNB).await.1, "mixnet:hola");
    assert_eq!(abiertos(), 1);
    caer(true);
    assert!(b.pedir(BNB).await.0.starts_with("HTTP/1.1 502"));
    caer(false);
    sleep(ms(600)).await;
    assert_eq!(b.pedir(BNB).await.1, "mixnet:hola");
    assert!(abiertos() >= 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn un_tunel_callado_se_cambia_sin_que_nadie_pida_nada() {
    let b = banco(rapidos(), false, false, false).await;
    assert_eq!(b.pedir(BNB).await.1, "mixnet:hola");
    cambiar(|e| e.mudos = vec![1]);
    sleep(ms(300)).await;
    assert_eq!(abiertos(), 2);
    assert_eq!(b.pedir(BNB).await.1, "mixnet:hola");
    assert_eq!(b.hoy().flows["bnb"].failed, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn lo_que_se_estaba_abriendo_sigue_por_el_tunel_nuevo() {
    let b = banco(Tiempos { conectar: ms(3000), ..rapidos() }, false, false, false).await;
    assert_eq!(b.pedir(BNB).await.1, "mixnet:hola");
    cambiar(|e| e.cuelga = vec![1]);
    let muere = async {
        sleep(ms(400)).await; // three attempts are already hanging
        cambiar(|e| e.mudos = vec![1]);
    };
    let ((_, eco), ()) = tokio::join!(b.pedir(BNB), muere);
    assert_eq!(eco, "mixnet:hola");
    assert_eq!((abiertos(), b.hoy().flows["bnb"].failed), (2, 0));
}

#[tokio::test(flavor = "multi_thread")]
async fn que_un_destino_diga_que_no_no_es_culpa_del_tunel() {
    let b = banco(rapidos(), false, false, false).await;
    assert_eq!(b.pedir(BNB).await.1, "mixnet:hola");
    let nadie = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap();
    cambiar(|e| e.mixnet = Some(nadie));
    assert!(b.pedir(BNB).await.0.starts_with("HTTP/1.1 502"));
    sleep(ms(200)).await;
    assert_eq!(abiertos(), 1);
    // it may be that it says no to this exit: another one is tried, once
    for _ in 0..4 {
        assert!(b.pedir(BNB).await.0.starts_with("HTTP/1.1 502"));
        sleep(ms(200)).await;
    }
    assert_eq!(abiertos(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn con_dos_tuneles_uno_que_no_va_no_se_nota() {
    let b = banco(Tiempos { tuneles: 2, conectar: ms(2000), ..rapidos() }, false, false, false).await;
    sleep(ms(200)).await;
    assert_eq!(abiertos(), 2);
    for cual in [1, 2] {
        cambiar(|e| e.cuelga = vec![cual]);
        for _ in 0..4 {
            let t = std::time::Instant::now();
            assert_eq!(b.pedir(BNB).await.1, "mixnet:hola");
            assert!(t.elapsed() < ms(500), "it does not wait for the one that hangs");
        }
    }
    assert_eq!((b.hoy().flows["bnb"].mixnet, b.hoy().flows["bnb"].failed), (8, 0));
}

#[tokio::test(flavor = "multi_thread")]
async fn un_destino_que_no_se_alcanza_no_espera_a_que_caiga_todo() {
    // the mixnet is up for the rest, and this one does not get through: after two tries, straight
    let b = banco(Tiempos { gracia: Duration::from_secs(60), ..rapidos() }, true, false, false).await;
    sleep(ms(100)).await;
    cambiar(|e| e.cuelga = (0..100).collect());
    assert!(b.pedir(BNB).await.0.starts_with("HTTP/1.1 502"));
    assert_eq!(b.pedir(BNB).await.1, "directo:hola");
    assert!(b.pedir(IA).await.0.starts_with("HTTP/1.1 502"));
    assert!(b.cuenta.copia().direct[0].why.contains("2 times in a row"), "{:?}", b.cuenta.copia().direct);
}

#[tokio::test(flavor = "multi_thread")]
async fn cambia_de_salida_y_no_dice_la_que_usa() {
    let b = banco(Tiempos { vida: ms(300), ..rapidos() }, true, false, false).await;
    sleep(ms(200)).await;
    let l = b.cuenta.copia();
    assert!(l.echo.as_ref().is_some_and(|e| e.differs), "{:?}", l.echo);
    assert!(!serde_json::to_string(&l).unwrap().contains("198.51.100.24"), "the exit in use is not written");
    assert!(!serde_json::to_string(&l).unwrap().contains("203.0.113.9"), "nor this machine's address");
    // past the tunnel's life, another one, and only then the old exit
    sleep(ms(700)).await;
    assert!(abiertos() >= 2);
    assert_eq!(b.cuenta.copia().past_exits.iter().map(|x| x.ip.as_str()).collect::<Vec<_>>(), ["198.51.100.24"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn un_tunel_que_no_esconde_nada_se_deja() {
    let b = banco(rapidos(), true, false, true).await;
    sleep(ms(400)).await;
    assert!(b.cuenta.copia().echo.is_some_and(|e| !e.differs));
    assert!(abiertos() >= 2);
    drop(b);
}

#[tokio::test(flavor = "multi_thread")]
async fn con_prisa_lo_que_salva_un_prestamo_sale_directo_y_lo_demas_no() {
    let b = banco(rapidos(), true, false, false).await;
    assert_eq!(b.pedir(BNB).await.1, "mixnet:hola", "the mixnet works");
    // the agent has said that its reads do not come back in time
    assert_eq!(b.pedir_en("urgent.sock", BNB).await.1, "directo:hola");
    assert_eq!(b.pedir_en("urgent.sock", IA).await.1, "mixnet:hola", "a hurry is only for what saves a loan");
    assert!(b.pedir_en("urgent.sock", "CONNECT evil.example:443 HTTP/1.1").await.0.starts_with("HTTP/1.1 403"), "and only for the hosts of the list");
    assert_eq!(b.pedir(BNB).await.1, "mixnet:hola", "the other socket goes on as always");
    let l = b.cuenta.copia();
    assert_eq!(l.direct.len(), 1);
    assert!(l.direct[0].why.contains("not coming back in time"), "{}", l.direct[0].why);
}

#[tokio::test(flavor = "multi_thread")]
async fn con_prisa_pero_sin_permiso_nada_sale_directo() {
    let b = banco(rapidos(), false, false, false).await;
    assert_eq!(b.pedir_en("urgent.sock", BNB).await.1, "mixnet:hola");
    assert!(b.cuenta.copia().direct.is_empty());
}
