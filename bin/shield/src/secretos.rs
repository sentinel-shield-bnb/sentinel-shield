//! Claves de los RPC (Alchemy va en la ruta de la URL): nunca deben salir en registros,
//! errores, la base de datos ni los informes. `registrar` apunta las de las URLs
//! configuradas y `limpiar` las tapa en cualquier texto. Ademas, `limpiar` tapa siempre
//! lo que siga a `/v2/` o `/v3/` (Alchemy, Infura), este registrado o no.

use std::borrow::Cow;
use std::sync::RwLock;

static SECRETOS: RwLock<Vec<String>> = RwLock::new(Vec::new());

/// Lo que se pone en lugar de una clave.
pub const TAPA: &str = "<clave>";

/// Longitud minima de un segmento de ruta o valor de consulta para tratarlo como clave.
const MIN_CLAVE: usize = 12;

/// Partes de una URL que pueden ser una clave: segmentos de la ruta y valores de la
/// consulta de 12 caracteres o mas, y credenciales `usuario:clave@` del host.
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

/// Apunta las claves de estas URLs para taparlas en adelante.
pub fn registrar<'a>(urls: impl IntoIterator<Item = &'a str>) {
    let mut s = SECRETOS.write().unwrap_or_else(|e| e.into_inner());
    for u in urls {
        for k in de_url(u) {
            if !s.contains(&k) {
                s.push(k);
            }
        }
    }
    // las largas primero, por si una contiene a otra
    s.sort_by_key(|k| std::cmp::Reverse(k.len()));
}

/// El texto con las claves tapadas.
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

/// Tapa lo que siga a `/v2/` o `/v3/` si parece una clave (8 o mas caracteres de [A-Za-z0-9_-]).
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
    fn claves_de_urls() {
        assert_eq!(de_url("https://nodo.ejemplo.com/v2/ABCDEFGHIJKLMNOPQRSTU"), vec!["ABCDEFGHIJKLMNOPQRSTU"]);
        assert_eq!(de_url("wss://nodo.ejemplo.com/v2/ABCDEFGHIJKLMNOPQRSTU"), vec!["ABCDEFGHIJKLMNOPQRSTU"]);
        assert!(de_url("https://rpc.mainnet.chain.robinhood.com").is_empty());
        assert!(de_url("https://rpc.mainnet.chain.robinhood.com/").is_empty());
        assert_eq!(de_url("https://x.io/rpc?apikey=0123456789abcdef&chain=1"), vec!["0123456789abcdef"]);
        assert_eq!(de_url("https://usuario:secretisimo@nodo.io/"), vec!["usuario", "secretisimo"]);
    }

    #[test]
    fn tapa_las_registradas_y_las_rutas_de_alchemy() {
        registrar(["https://nodo.ejemplo/abc/CLAVEREGISTRADA123"]);
        let t = "error sending request for url (https://nodo.ejemplo/abc/CLAVEREGISTRADA123) · ok";
        assert_eq!(limpiar(t), "error sending request for url (https://nodo.ejemplo/abc/<clave>) · ok");
        // sin registrar: la ruta /v2/ se tapa igual
        let a = "url (https://nodo.ejemplo.com/v2/OtraClaveSinRegistrar9) y wss://x/v3/ZZZZZZZZZZ fin";
        assert_eq!(limpiar(a), "url (https://nodo.ejemplo.com/v2/<clave>) y wss://x/v3/<clave> fin");
        // lo corto no se toca, ni el texto sin claves
        assert_eq!(limpiar("ruta /v2/abc y nada mas"), "ruta /v2/abc y nada mas");
        assert!(matches!(limpiar("nada que tapar · ñ"), Cow::Borrowed(_)));
        assert_eq!(limpiar("/v2/"), "/v2/");
    }
}
