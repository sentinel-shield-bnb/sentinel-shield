//! What went out, and by which road. Counted by day: a finer clock would tell whoever reads it when
//! the agent pays, and with that, which address on BNB Chain is a loan's vault. No content, no
//! address and no key is ever in here, because the door never sees any: TLS ends at the agent.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::tunel::Estado;

const DIAS: usize = 30;
const MUESTRAS: usize = 2000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Via {
    Mixnet,
    Directo,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Contador {
    pub mixnet: u64,
    pub direct: u64,
    pub failed: u64,
    pub up: u64,
    pub down: u64,
    /// Milliseconds to open a connection through the mixnet: the median and the 95th percentile.
    pub median_ms: Option<u32>,
    pub p95_ms: Option<u32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    ms: Vec<u32>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Dia {
    pub flows: BTreeMap<String, Contador>,
    /// Connections to a host that is not on the list: refused.
    pub refused: u64,
    /// Tunnels opened, how long each took (milliseconds), and seconds without one that works.
    pub tunnels: u32,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub setups_ms: Vec<u32>,
    pub down_s: u64,
    /// Probes sent and answered, and the median time there and back (milliseconds).
    pub probes: u64,
    pub probes_back: u64,
    pub round_trip_ms: Option<u32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    rtts: Vec<u32>,
    /// Messages the exits sent back, and those that got lost in the mixnet: TCP asks for them again.
    pub replies: u64,
    pub replies_lost: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Eco {
    pub t: u64,
    pub service: String,
    /// The address the service saw through the mixnet is not this machine's.
    pub differs: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Directa {
    pub t: u64,
    pub flow: String,
    pub why: String,
}

/// An exit gateway this machine used, and the day it left it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Salida {
    pub day: String,
    pub ip: String,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Libro {
    pub version: String,
    pub written: u64,
    pub since: u64,
    pub up: bool,
    pub fallback: bool,
    pub setup_ms: Option<u32>,
    pub echo: Option<Eco>,
    /// Exits no longer in use. The current one is never written: whoever knows it could pick the
    /// agent's questions out of a node's log.
    pub past_exits: Vec<Salida>,
    pub direct: Vec<Directa>,
    pub days: BTreeMap<String, Dia>,
}

pub struct Cuenta {
    ruta: Option<PathBuf>,
    libro: Mutex<(Libro, bool)>,
}

pub fn ahora() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// The UTC day of a Unix time, as 2026-12-22.
pub fn dia(t: u64) -> String {
    let z = (t / 86_400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    format!("{:04}-{m:02}-{d:02}", yoe + era * 400 + i64::from(m <= 2))
}

fn percentil(v: &[u32], p: usize) -> Option<u32> {
    let mut o = v.to_vec();
    o.sort_unstable();
    o.get((o.len() * p / 100).min(o.len().saturating_sub(1))).copied()
}

impl Cuenta {
    pub fn abrir(ruta: Option<&Path>, ids: &[String], fallback: bool) -> Self {
        let mut l: Libro = ruta.and_then(|r| std::fs::read(r).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        l.version = env!("CARGO_PKG_VERSION").into();
        if l.since == 0 {
            l.since = ahora();
        }
        l.up = false;
        l.fallback = fallback;
        let c = Self { ruta: ruta.map(Path::to_path_buf), libro: Mutex::new((l, true)) };
        // every flow is in the book from the start, also those that have not been used
        c.hoy(|d| {
            for id in ids {
                d.flows.entry(id.clone()).or_default();
            }
        });
        c
    }

    fn con<R>(&self, f: impl FnOnce(&mut Libro) -> R) -> R {
        let mut g = self.libro.lock().unwrap_or_else(|e| e.into_inner());
        g.1 = true;
        f(&mut g.0)
    }

    fn hoy<R>(&self, f: impl FnOnce(&mut Dia) -> R) -> R {
        let h = dia(ahora());
        self.con(|l| {
            if !l.days.contains_key(&h) {
                // the day before is closed: its samples become two numbers
                for d in l.days.values_mut() {
                    resumir_dia(d);
                    d.flows.values_mut().for_each(|c| c.ms.clear());
                    d.rtts.clear();
                }
                let vacio = l.days.values().next_back().map(|d| d.flows.keys().map(|k| (k.clone(), Contador::default())).collect()).unwrap_or_default();
                l.days.insert(h.clone(), Dia { flows: vacio, ..Default::default() });
                while l.days.len() > DIAS {
                    l.days.pop_first();
                }
            }
            f(l.days.get_mut(&h).expect("today is there"))
        })
    }

    pub fn abierta(&self, flujo: &str, via: Via, tardo: Duration) {
        self.hoy(|d| {
            let c = d.flows.entry(flujo.into()).or_default();
            match via {
                Via::Mixnet => {
                    c.mixnet += 1;
                    if c.ms.len() < MUESTRAS {
                        c.ms.push(tardo.as_millis().min(u32::MAX as u128) as u32);
                    }
                }
                Via::Directo => c.direct += 1,
            }
        });
    }

    pub fn directa(&self, flujo: &str, por: &str) {
        self.con(|l| {
            l.direct.push(Directa { t: ahora(), flow: flujo.into(), why: por.into() });
            let sobra = l.direct.len().saturating_sub(100);
            l.direct.drain(..sobra);
        });
    }

    pub fn fallida(&self, flujo: &str) {
        self.hoy(|d| d.flows.entry(flujo.into()).or_default().failed += 1);
    }

    pub fn movido(&self, flujo: &str, subida: u64, bajada: u64) {
        self.hoy(|d| {
            let c = d.flows.entry(flujo.into()).or_default();
            c.up += subida;
            c.down += bajada;
        });
    }

    pub fn rechazada(&self) {
        self.hoy(|d| d.refused += 1);
    }

    pub fn tunel(&self, tardo: Duration) {
        let ms = tardo.as_millis().min(u32::MAX as u128) as u32;
        self.hoy(|d| {
            d.tunnels += 1;
            if d.setups_ms.len() < 100 {
                d.setups_ms.push(ms);
            }
        });
        self.con(|l| l.setup_ms = Some(ms));
    }

    /// What a tunnel has seen between two looks at it.
    pub fn pulso(&self, antes: &Estado, ahora: &Estado) {
        let mas = |a: u64, b: u64| b.saturating_sub(a);
        let (pedidos, vueltos) = (mas(antes.sondas.0, ahora.sondas.0), mas(antes.sondas.1, ahora.sondas.1));
        let (mandados, llegados) = (mas(antes.mensajes.0, ahora.mensajes.0), mas(antes.mensajes.1, ahora.mensajes.1));
        if pedidos + vueltos + mandados + llegados == 0 {
            return;
        }
        self.hoy(|d| {
            d.probes += pedidos;
            d.probes_back += vueltos;
            d.replies += mandados;
            // one that comes late was counted as lost before
            d.replies_lost = (d.replies_lost + mandados).saturating_sub(llegados);
            if let Some(ms) = ahora.vuelta_ms.filter(|_| vueltos > 0 && d.rtts.len() < MUESTRAS) {
                d.rtts.push(ms);
            }
        });
    }

    pub fn estado(&self, arriba: bool, sin_tunel: Duration) {
        if sin_tunel > Duration::ZERO {
            self.hoy(|d| d.down_s += sin_tunel.as_secs());
        }
        self.con(|l| l.up = arriba);
    }

    pub fn eco(&self, servicio: &str, distinta: bool) {
        self.con(|l| l.echo = Some(Eco { t: ahora(), service: servicio.into(), differs: distinta }));
    }

    pub fn salida_retirada(&self, ip: String) {
        self.con(|l| {
            l.past_exits.retain(|x| x.ip != ip);
            l.past_exits.push(Salida { day: dia(ahora()), ip });
            let sobra = l.past_exits.len().saturating_sub(200);
            l.past_exits.drain(..sobra);
        });
    }

    #[cfg(test)]
    pub fn copia(&self) -> Libro {
        let mut l = self.libro.lock().unwrap_or_else(|e| e.into_inner()).0.clone();
        l.days.values_mut().for_each(resumir_dia);
        l
    }

    /// Writes the book if something changed: whole, or not at all.
    pub fn guardar(&self) -> std::io::Result<()> {
        let Some(ruta) = &self.ruta else { return Ok(()) };
        let texto = {
            let mut g = self.libro.lock().unwrap_or_else(|e| e.into_inner());
            if !std::mem::take(&mut g.1) {
                return Ok(());
            }
            g.0.written = ahora();
            g.0.days.values_mut().for_each(resumir_dia);
            serde_json::to_vec(&g.0)?
        };
        let nuevo = ruta.with_extension("new");
        std::fs::write(&nuevo, texto)?;
        #[cfg(unix)]
        std::fs::set_permissions(&nuevo, std::os::unix::fs::PermissionsExt::from_mode(0o640))?;
        std::fs::rename(nuevo, ruta)
    }
}

fn resumir_dia(d: &mut Dia) {
    for c in d.flows.values_mut().filter(|c| !c.ms.is_empty()) {
        c.median_ms = percentil(&c.ms, 50);
        c.p95_ms = percentil(&c.ms, 95);
    }
    if !d.rtts.is_empty() {
        d.round_trip_ms = percentil(&d.rtts, 50);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dias() {
        for (t, d) in [(0, "1970-01-01"), (951_782_400, "2000-02-29"), (1_766_361_599, "2025-12-21"), (1_798_761_600, "2027-01-01"), (1_830_297_599, "2027-12-31")] {
            assert_eq!(dia(t), d);
        }
    }

    #[test]
    fn libro() {
        let dir = std::env::temp_dir().join(format!("shield-door-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let r = dir.join("door.json");
        let c = Cuenta::abrir(Some(&r), &["bnb".into(), "near".into()], true);
        for ms in [100, 300, 200] {
            c.abierta("bnb", Via::Mixnet, Duration::from_millis(ms));
        }
        c.abierta("bnb", Via::Directo, Duration::from_millis(5));
        c.directa("bnb", "the mixnet was down");
        c.movido("bnb", 10, 20);
        c.rechazada();
        c.tunel(Duration::from_millis(5400));
        let e = |ms, p, v, m, l| Estado { vuelta_ms: Some(ms), sondas: (p, v), mensajes: (m, l) };
        c.pulso(&Estado::default(), &e(700, 5, 4, 100, 96));
        c.pulso(&e(700, 5, 4, 100, 96), &e(800, 6, 5, 110, 107));
        c.salida_retirada("203.0.113.9".into());
        c.guardar().unwrap();
        let l: Libro = serde_json::from_slice(&std::fs::read(&r).unwrap()).unwrap();
        let d = l.days.values().next().unwrap();
        let b = &d.flows["bnb"];
        assert_eq!((b.mixnet, b.direct, b.up, b.down, b.median_ms, d.refused), (3, 1, 10, 20, Some(200), 1));
        assert_eq!(d.flows["near"].mixnet, 0, "a flow that has not been used is there too");
        assert_eq!((d.probes, d.probes_back, d.replies, d.replies_lost, d.round_trip_ms), (6, 5, 110, 3, Some(800)), "one of the four that were missing came late");
        // another start goes on with the same book
        let otra = Cuenta::abrir(Some(&r), &["bnb".into(), "near".into()], false);
        otra.abierta("bnb", Via::Mixnet, Duration::from_millis(400));
        let l = otra.copia();
        assert_eq!(l.days.values().next().unwrap().flows["bnb"].mixnet, 4);
        assert_eq!((l.past_exits, l.direct.len(), l.fallback), (vec![Salida { day: dia(ahora()), ip: "203.0.113.9".into() }], 1, false));
        assert_eq!((l.setup_ms, &l.days.values().next().unwrap().setups_ms), (Some(5400), &vec![5400]));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
