//! Configuracion: lee un fichero KEY=VALUE. Las variables de entorno mandan sobre el fichero.

use std::collections::HashMap;
use std::path::Path;

pub fn load_dotenv(path: &Path) -> HashMap<String, String> {
    let mut out = HashMap::new();
    if let Ok(text) = std::fs::read_to_string(path) {
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some((k, v)) = line.split_once('=') {
                out.insert(k.trim().to_string(), v.trim().trim_matches('"').to_string());
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lee_claves_y_valores() {
        let ruta = std::env::temp_dir().join(format!("shield_config_{}.env", std::process::id()));
        std::fs::write(&ruta, "# comentario\n\nBSC_RPC_URL=\"https://nodo.ejemplo/abc\"\n OTRA = 1 \nsin_igual\n").unwrap();
        let m = load_dotenv(&ruta);
        let _ = std::fs::remove_file(&ruta);
        assert_eq!(m.get("BSC_RPC_URL").map(String::as_str), Some("https://nodo.ejemplo/abc"));
        assert_eq!(m.get("OTRA").map(String::as_str), Some("1"));
        assert_eq!(m.len(), 2);
        assert!(load_dotenv(Path::new("/no/existe")).is_empty());
    }
}
