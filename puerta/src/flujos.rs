//! Where the agent may go: the hosts in `flujos.json` and nothing else. The website and docs/NYM.md
//! show the same list, so what is declared is what is enforced.

use anyhow::{bail, Context, Result};
use serde::Deserialize;

const LISTA: &str = include_str!("../flujos.json");

#[derive(Debug, Clone, Deserialize)]
pub struct Flujo {
    pub id: String,
    pub hosts: Vec<String>,
    /// Without it a loan cannot be saved: the only ones that may ever leave by another road, and
    /// only while the mixnet is down (see `gestor.rs`).
    pub critical: bool,
}

#[derive(Debug, Clone)]
pub struct Flujos(Vec<Flujo>);

impl Flujos {
    /// The list, plus the owner's own BNB Chain node if there is one (`DOOR_NODE_HOST`).
    pub fn leer(nodo_propio: Option<&str>) -> Result<Self> {
        let mut v: Vec<Flujo> = serde_json::from_str(LISTA).context("flujos.json")?;
        if let Some(h) = nodo_propio.map(str::trim).filter(|h| !h.is_empty()) {
            if !es_host(h) {
                bail!("DOOR_NODE_HOST is not a host name: {h}");
            }
            let bnb = v.iter_mut().find(|f| f.id == "bnb").context("flujos.json has no bnb")?;
            bnb.hosts.push(h.to_ascii_lowercase());
        }
        Ok(Self(v))
    }

    pub fn de(&self, host: &str) -> Option<&Flujo> {
        self.0.iter().find(|f| f.hosts.iter().any(|h| casa(h, host)))
    }

    pub fn ids(&self) -> impl Iterator<Item = &str> {
        self.0.iter().map(|f| f.id.as_str())
    }
}

/// `*.` stands for one more label, and only one: Microsoft gives each region a host of its own.
fn casa(de_la_lista: &str, host: &str) -> bool {
    match de_la_lista.strip_prefix("*.") {
        None => de_la_lista == host,
        Some(resto) => es_host(host) && host.split_once('.').is_some_and(|(_, r)| r == resto),
    }
}

/// A name with at least one dot, letters, digits and hyphens: never an address, never `localhost`.
pub fn es_host(h: &str) -> bool {
    h.len() <= 253
        && h.contains('.')
        && !h.split('.').next_back().unwrap_or("").bytes().all(|b| b.is_ascii_digit())
        && h.split('.').all(|p| !p.is_empty() && p.len() <= 63 && !p.starts_with('-') && !p.ends_with('-') && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solo_la_lista() {
        let f = Flujos::leer(None).unwrap();
        assert_eq!(f.de("api.agentsonintents.com").unwrap().id, "near");
        assert!(f.de("api.agentsonintents.com").unwrap().critical);
        assert!(!f.de("cloud-api.near.ai").unwrap().critical);
        for h in ["evil.example", "agentsonintents.com", "api.agentsonintents.com.evil.example", "API.agentsonintents.com", ""] {
            assert!(f.de(h).is_none(), "{h}");
        }
        // every host is a plain name, once, in lower case
        let todos: Vec<_> = f.0.iter().flat_map(|x| x.hosts.clone()).collect();
        assert!(todos.iter().all(|h| es_host(h.strip_prefix("*.").unwrap_or(h)) && *h == h.to_ascii_lowercase()));
        assert_eq!(todos.iter().collect::<std::collections::HashSet<_>>().len(), todos.len());
    }

    #[test]
    fn un_asterisco_es_una_etiqueta() {
        let f = Flujos::leer(None).unwrap();
        assert_eq!(f.de("wns2-am3p.notify.windows.com").unwrap().id, "push");
        for h in ["notify.windows.com", "a.b.notify.windows.com", ".notify.windows.com", "*.notify.windows.com", "x.notify.windows.com.evil.example", "evilnotify.windows.com", "a b.notify.windows.com"] {
            assert!(f.de(h).is_none(), "{h}");
        }
    }

    #[test]
    fn el_nodo_del_dueno() {
        let f = Flujos::leer(Some("Nodo.Ejemplo.com")).unwrap();
        assert_eq!(f.de("nodo.ejemplo.com").unwrap().id, "bnb");
        for malo in ["1.2.3.4", "localhost", "a..b", "x.com/ruta", "x.com:443", "-a.com", "a b.com"] {
            assert!(Flujos::leer(Some(malo)).is_err(), "{malo}");
        }
        assert!(Flujos::leer(Some("")).is_ok());
    }
}
