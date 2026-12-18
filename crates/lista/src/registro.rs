//! Base de datos de lo que ve `shield vigilar` (SQLite, modo WAL), en
//! `/srv/shield/data/vigia.db`.

use std::collections::HashMap;
use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OpenFlags};

use crate::lectura::Foto;

const ESQUEMA: &str = r#"
-- Una fila por accion y por muestra: estado del interruptor y precio del oraculo de precios.
CREATE TABLE IF NOT EXISTS lista_muestras (
  t_ms INTEGER NOT NULL, bloque INTEGER NOT NULL,
  token TEXT NOT NULL, simbolo TEXT NOT NULL,
  global INTEGER,        -- interruptor global: 1 abierto, 0 cerrado
  registrada INTEGER,    -- la accion esta dada de alta en el control de horario
  habilitada INTEGER,    -- interruptor propio de la accion
  abierta INTEGER,       -- estado efectivo: se puede liquidar
  precio REAL);          -- USD, leido sin pasar por el interruptor (sigue con la accion cerrada)
CREATE INDEX IF NOT EXISTS lista_muestras_token ON lista_muestras(token, t_ms);

-- Cada cambio de estado visto, del interruptor global ('global') o de una accion (su direccion).
CREATE TABLE IF NOT EXISTS lista_cambios (
  t_ms INTEGER NOT NULL, bloque INTEGER NOT NULL,
  ambito TEXT NOT NULL, simbolo TEXT NOT NULL,
  abierta INTEGER NOT NULL,
  origen TEXT NOT NULL,  -- inicio (primer estado visto) | muestra (cambio entre dos muestras)
  UNIQUE(bloque, ambito, abierta, origen));
CREATE INDEX IF NOT EXISTS lista_cambios_t ON lista_cambios(t_ms);
"#;

pub struct Registro {
    conn: Connection,
}

/// Una muestra de una accion, para calcular los huecos de reapertura.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Muestra {
    pub t_ms: i64,
    pub abierta: bool,
    pub precio: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CambioFila {
    pub t_ms: i64,
    pub bloque: i64,
    pub simbolo: String,
    pub abierta: bool,
    pub origen: String,
}

/// Un cierre completo de una accion visto en las muestras: precio al cerrar, ultimo precio que
/// dio el oraculo de precios con la accion cerrada y primer precio al reabrir.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hueco {
    pub cierre_ms: i64,
    pub apertura_ms: i64,
    pub precio_cierre: f64,
    pub ultimo_cerrada: Option<f64>,
    pub precio_apertura: f64,
}

impl Hueco {
    /// Salto del precio entre el cierre y la reapertura, en %.
    pub fn salto_pct(&self) -> f64 {
        (self.precio_apertura / self.precio_cierre - 1.0) * 100.0
    }

    /// Error (en %) de prever la reapertura con el ultimo precio visto con la accion cerrada.
    pub fn error_ultimo_pct(&self) -> Option<f64> {
        self.ultimo_cerrada.map(|u| (u / self.precio_apertura - 1.0) * 100.0)
    }

    /// Error (en %) de quedarse con el precio del cierre.
    pub fn error_cierre_pct(&self) -> f64 {
        (self.precio_cierre / self.precio_apertura - 1.0) * 100.0
    }
}

/// Cierres completos (cierre y reapertura dentro de las muestras) de una serie ordenada.
pub fn huecos(muestras: &[Muestra]) -> Vec<Hueco> {
    let mut out = Vec::new();
    let mut ultimo_abierta: Option<f64> = None;
    // (cuando cerro, precio al cerrar, ultimo precio con la accion cerrada)
    let mut cerrada: Option<(i64, f64, Option<f64>)> = None;
    let mut antes: Option<bool> = None;
    for m in muestras {
        if m.abierta {
            // si reabre sin precio, se espera a la primera muestra abierta que lo traiga
            if let (Some((cierre_ms, precio_cierre, ultimo)), Some(p)) = (cerrada, m.precio) {
                out.push(Hueco { cierre_ms, apertura_ms: m.t_ms, precio_cierre, ultimo_cerrada: ultimo, precio_apertura: p });
                cerrada = None;
            }
            if m.precio.is_some() {
                ultimo_abierta = m.precio;
            }
        } else if let Some(c) = cerrada.as_mut() {
            if m.precio.is_some() {
                c.2 = m.precio;
            }
        } else if antes == Some(true) {
            // solo cuenta un cierre que se vio pasar (habia una muestra abierta antes) y con precio
            if let Some(p) = ultimo_abierta {
                cerrada = Some((m.t_ms, p, m.precio));
            }
        }
        antes = Some(m.abierta);
    }
    out
}

impl Registro {
    pub fn abrir(ruta: &Path) -> Result<Self> {
        let conn = Connection::open(ruta).with_context(|| format!("no puedo abrir {}", ruta.display()))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        conn.execute_batch(ESQUEMA)?;
        Ok(Self { conn })
    }

    pub fn abrir_lectura(ruta: &Path) -> Result<Self> {
        let conn = Connection::open_with_flags(ruta, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI)
            .with_context(|| format!("no puedo abrir {} (¿ha corrido ya `shield vigilar`?)", ruta.display()))?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        Ok(Self { conn })
    }

    pub fn en_memoria() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(ESQUEMA)?;
        Ok(Self { conn })
    }

    /// Guarda una foto: una fila por accion.
    pub fn guardar_foto(&self, f: &Foto) -> Result<()> {
        let mut st = self.conn.prepare_cached(
            "INSERT INTO lista_muestras (t_ms, bloque, token, simbolo, global, registrada, habilitada, abierta, precio)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?;
        for t in &f.tokens {
            st.execute(params![
                f.t_s * 1000,
                f.bloque as i64,
                t.token.to_string(),
                t.simbolo,
                f.global,
                t.registrada,
                t.habilitada,
                t.abierta(f.global),
                t.precio_usd(),
            ])?;
        }
        Ok(())
    }

    /// Apunta un cambio de estado. Devuelve false si ya estaba apuntado.
    pub fn guardar_cambio(&self, t_ms: i64, bloque: u64, ambito: &str, simbolo: &str, abierta: bool, origen: &str) -> Result<bool> {
        let n = self.conn.execute(
            "INSERT OR IGNORE INTO lista_cambios (t_ms, bloque, ambito, simbolo, abierta, origen) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![t_ms, bloque as i64, ambito, simbolo, abierta, origen],
        )?;
        Ok(n > 0)
    }

    /// Ultimo estado apuntado de cada ambito ('global' o la direccion de una accion).
    pub fn ultimo_estado(&self) -> Result<HashMap<String, bool>> {
        let mut st = self.conn.prepare(
            "SELECT c.ambito, c.abierta FROM lista_cambios c
             JOIN (SELECT ambito, MAX(t_ms) t FROM lista_cambios GROUP BY ambito) u ON u.ambito = c.ambito AND u.t = c.t_ms",
        )?;
        let filas = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))?;
        Ok(filas.collect::<rusqlite::Result<HashMap<_, _>>>()?)
    }

    /// Cambios de estado desde un instante, por orden.
    pub fn cambios(&self, desde_ms: i64) -> Result<Vec<CambioFila>> {
        let mut st = self
            .conn
            .prepare("SELECT t_ms, bloque, simbolo, abierta, origen FROM lista_cambios WHERE t_ms >= ?1 ORDER BY t_ms, simbolo")?;
        let filas = st.query_map([desde_ms], |r| {
            Ok(CambioFila { t_ms: r.get(0)?, bloque: r.get(1)?, simbolo: r.get(2)?, abierta: r.get(3)?, origen: r.get(4)? })
        })?;
        Ok(filas.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// Acciones con muestras: (direccion, simbolo).
    pub fn tokens(&self) -> Result<Vec<(String, String)>> {
        let mut st = self.conn.prepare("SELECT token, MAX(simbolo) FROM lista_muestras GROUP BY token ORDER BY 2")?;
        let filas = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(filas.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// Muestras de una accion desde un instante, por orden. Las que no dicen si esta abierta se saltan.
    pub fn muestras(&self, token: &str, desde_ms: i64) -> Result<Vec<Muestra>> {
        let mut st = self.conn.prepare_cached(
            "SELECT t_ms, abierta, precio FROM lista_muestras WHERE token = ?1 AND t_ms >= ?2 AND abierta IS NOT NULL ORDER BY t_ms",
        )?;
        let filas = st.query_map(params![token, desde_ms], |r| Ok(Muestra { t_ms: r.get(0)?, abierta: r.get(1)?, precio: r.get(2)? }))?;
        Ok(filas.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// Ultima foto guardada: (hora en ms, bloque, interruptor global).
    pub fn ultima_foto(&self) -> Result<Option<(i64, i64, Option<bool>)>> {
        let mut st = self.conn.prepare_cached("SELECT t_ms, bloque, global FROM lista_muestras ORDER BY rowid DESC LIMIT 1")?;
        let mut filas = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        Ok(filas.next().transpose()?)
    }

    /// Numero de muestras y primera y ultima hora (ms).
    pub fn resumen(&self) -> Result<(i64, Option<i64>, Option<i64>)> {
        Ok(self.conn.query_row("SELECT COUNT(*), MIN(t_ms), MAX(t_ms) FROM lista_muestras", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lectura::EstadoToken;
    use alloy::primitives::{address, U256};

    fn m(t: i64, abierta: bool, precio: Option<f64>) -> Muestra {
        Muestra { t_ms: t, abierta, precio }
    }

    #[test]
    fn hueco_de_un_cierre_completo() {
        // abierta a 100, cierra, el oraculo sigue dando precio (101, 102) y reabre a 103
        let serie = [m(1, true, Some(100.0)), m(2, false, Some(101.0)), m(3, false, Some(102.0)), m(4, true, Some(103.0)), m(5, true, Some(104.0))];
        let h = huecos(&serie);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0], Hueco { cierre_ms: 2, apertura_ms: 4, precio_cierre: 100.0, ultimo_cerrada: Some(102.0), precio_apertura: 103.0 });
        assert!((h[0].salto_pct() - 3.0).abs() < 1e-9);
        // prever con el ultimo precio cerrada falla menos que quedarse con el del cierre
        assert!(h[0].error_ultimo_pct().unwrap().abs() < h[0].error_cierre_pct().abs());
    }

    #[test]
    fn sin_precio_cerrada_y_cierres_incompletos() {
        // el oraculo no da precio con la accion cerrada
        let h = huecos(&[m(1, true, Some(50.0)), m(2, false, None), m(3, true, Some(49.0))]);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].ultimo_cerrada, None);
        assert_eq!(h[0].error_ultimo_pct(), None);
        // empieza cerrada (no se vio el cierre): no cuenta; y un cierre que no ha reabierto tampoco
        assert!(huecos(&[m(1, false, Some(50.0)), m(2, true, Some(51.0))]).is_empty());
        assert!(huecos(&[m(1, true, Some(50.0)), m(2, false, Some(51.0))]).is_empty());
        // reabre sin precio y lo da en la muestra siguiente
        let h = huecos(&[m(1, true, Some(50.0)), m(2, false, None), m(3, true, None), m(4, true, Some(52.0))]);
        assert_eq!(h.len(), 1);
        assert_eq!((h[0].apertura_ms, h[0].precio_apertura), (4, 52.0));
        // dos cierres seguidos
        let serie = [m(1, true, Some(10.0)), m(2, false, None), m(3, true, Some(11.0)), m(4, false, Some(11.5)), m(5, true, Some(12.0))];
        assert_eq!(huecos(&serie).len(), 2);
    }

    #[test]
    fn guarda_fotos_y_cambios() {
        let reg = Registro::en_memoria().unwrap();
        let nvda = address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436");
        let foto = |t_s: i64, global: bool, precio: u64| Foto {
            bloque: 100 + t_s as u64,
            t_s,
            global: Some(global),
            tokens: vec![EstadoToken {
                simbolo: "NVDAB".into(),
                token: nvda,
                registrada: Some(true),
                habilitada: Some(true),
                precio: Some(U256::from(precio)),
            }],
        };
        reg.guardar_foto(&foto(1, true, 145_00000000)).unwrap();
        reg.guardar_foto(&foto(2, false, 146_00000000)).unwrap();
        reg.guardar_foto(&foto(3, true, 147_50000000)).unwrap();
        let tokens = reg.tokens().unwrap();
        assert_eq!(tokens, vec![(nvda.to_string(), "NVDAB".to_string())]);
        let ms = reg.muestras(&tokens[0].0, 0).unwrap();
        assert_eq!(ms, vec![m(1000, true, Some(145.0)), m(2000, false, Some(146.0)), m(3000, true, Some(147.5))]);
        assert_eq!(huecos(&ms).len(), 1);
        assert_eq!(reg.resumen().unwrap(), (3, Some(1000), Some(3000)));
        assert_eq!(reg.ultima_foto().unwrap(), Some((3000, 103, Some(true))));
        assert_eq!(Registro::en_memoria().unwrap().ultima_foto().unwrap(), None);

        assert!(reg.guardar_cambio(1000, 101, "global", "global", true, "inicio").unwrap());
        assert!(reg.guardar_cambio(2000, 102, "global", "global", false, "muestra").unwrap());
        // repetido: no se apunta dos veces
        assert!(!reg.guardar_cambio(2000, 102, "global", "global", false, "muestra").unwrap());
        assert_eq!(reg.ultimo_estado().unwrap().get("global"), Some(&false));
        let c = reg.cambios(1500).unwrap();
        assert_eq!(c.len(), 1);
        assert!(!c[0].abierta && c[0].origen == "muestra");
    }
}
