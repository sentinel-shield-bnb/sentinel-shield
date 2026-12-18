//! RPC keys (Alchemy puts them in the URL path) must never appear in logs, errors, the database
//! or reports. `registrar` records those of the configured URLs and `limpiar` masks them in any
//! text. `limpiar` also always masks whatever follows `/v2/` or `/v3/` (Alchemy, Infura),
//! recorded or not.

use std::borrow::Cow;
use std::sync::RwLock;

static SECRETOS: RwLock<Vec<String>> = RwLock::new(Vec::new());

/// What replaces a key.
pub const TAPA: &str = "<key>";

/// Minimum length of a path segment or query value to treat it as a key.
const MIN_CLAVE: usize = 12;

/// Parts of a URL that may be a key: path segments and query values of 12 characters or more,
/// and `user:password@` credentials in the host.
pub fn de_url(url: &str) -> Vec<String> {
    let resto = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let (ruta, consulta) = resto.split_once('?').unwrap_or((resto, ""));
    let mut partes = ruta.split('/');
    let host = partes.next().unwrap_or("");
    let mut out: Vec<String> = partes.filter(|s| s.len() >= MIN_CLAVE).map(str::to_string).collect();
    out.extend(consulta.split('&').filter_map(|p| p.split_once('=')).map(|(_, v)| v).filter(|v| v.len() >= MIN_CLAVE).map(str::to_string));
    if let Some((cred, _)) = host.rsplit_once('@') {
        out.extend(cred.split(':').filter(|c| !c.is_empty()).map(str::to_string));
    }
    out
}

/// Records these URLs' keys so they are masked from now on.
pub fn registrar<'a>(urls: impl IntoIterator<Item = &'a str>) {
    let mut s = SECRETOS.write().unwrap_or_else(|e| e.into_inner());
    for u in urls {
        for k in de_url(u) {
            if !s.contains(&k) {
                s.push(k);
            }
        }
    }
    // longest first, in case one contains another
    s.sort_by_key(|k| std::cmp::Reverse(k.len()));
}

/// The text with its keys masked.
pub fn limpiar(texto: &str) -> Cow<'_, str> {
    let mut out: Cow<'_, str> = Cow::Borrowed(texto);
    {
        let s = SECRETOS.read().unwrap_or_else(|e| e.into_inner());
        for k in s.iter() {
            if out.contains(k.as_str()) {
                out = Cow::Owned(out.replace(k.as_str(), TAPA));
            }
        }
    }
    match out {
        Cow::Borrowed(t) => tapar_rutas(t),
        Cow::Owned(t) => Cow::Owned(tapar_rutas(&t).into_owned()),
    }
}

/// Masks whatever follows `/v2/` or `/v3/` if it looks like a key (8 or more of [A-Za-z0-9_-]).
fn tapar_rutas(t: &str) -> Cow<'_, str> {
    if !t.contains("/v2/") && !t.contains("/v3/") {
        return Cow::Borrowed(t);
    }
    let b = t.as_bytes();
    let (mut out, mut i, mut desde, mut cambiado) = (String::with_capacity(t.len()), 0, 0, false);
    while i + 4 <= b.len() {
        if &b[i..i + 4] == b"/v2/" || &b[i..i + 4] == b"/v3/" {
            let ini = i + 4;
            let mut j = ini;
            while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'_' || b[j] == b'-') {
                j += 1;
            }
            if j - ini >= 8 {
                out.push_str(&t[desde..ini]);
                out.push_str(TAPA);
                desde = j;
                cambiado = true;
            }
            i = j.max(i + 1);
        } else {
            i += 1;
        }
    }
    if !cambiado {
        return Cow::Borrowed(t);
    }
    out.push_str(&t[desde..]);
    Cow::Owned(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_in_urls() {
        assert_eq!(de_url("https://nodo.ejemplo.com/v2/ABCDEFGHIJKLMNOPQRSTU"), vec!["ABCDEFGHIJKLMNOPQRSTU"]);
        assert_eq!(de_url("wss://nodo.ejemplo.com/v2/ABCDEFGHIJKLMNOPQRSTU"), vec!["ABCDEFGHIJKLMNOPQRSTU"]);
        assert!(de_url("https://rpc.mainnet.chain.robinhood.com").is_empty());
        assert!(de_url("https://rpc.mainnet.chain.robinhood.com/").is_empty());
        assert_eq!(de_url("https://x.io/rpc?apikey=0123456789abcdef&chain=1"), vec!["0123456789abcdef"]);
        assert_eq!(de_url("https://usuario:secretisimo@nodo.io/"), vec!["usuario", "secretisimo"]);
    }

    #[test]
    fn masks_recorded_keys_and_alchemy_paths() {
        registrar(["https://nodo.ejemplo/abc/CLAVEREGISTRADA123"]);
        let t = "error sending request for url (https://nodo.ejemplo/abc/CLAVEREGISTRADA123) · ok";
        assert_eq!(limpiar(t), "error sending request for url (https://nodo.ejemplo/abc/<key>) · ok");
        // not recorded: the /v2/ path is masked anyway
        let a = "url (https://nodo.ejemplo.com/v2/OtraClaveSinRegistrar9) and wss://x/v3/ZZZZZZZZZZ end";
        assert_eq!(limpiar(a), "url (https://nodo.ejemplo.com/v2/<key>) and wss://x/v3/<key> end");
        // short ones are left alone, and so is text with no keys
        assert_eq!(limpiar("path /v2/abc and nothing else"), "path /v2/abc and nothing else");
        assert!(matches!(limpiar("nothing to mask · ñ"), Cow::Borrowed(_)));
        assert_eq!(limpiar("/v2/"), "/v2/");
    }
}
