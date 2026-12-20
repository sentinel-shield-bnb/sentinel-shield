//! Database of what `shield watch` sees (SQLite, WAL mode), at `/srv/shield/data/vigia.db`.
//! Table and column names stay in Spanish so existing databases keep working.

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

-- Precio de cada accion en un mercado 24/7 (perpetuos de Hyperliquid): solo para defender antes.
CREATE TABLE IF NOT EXISTS senales (
  t_ms INTEGER NOT NULL, token TEXT NOT NULL,
  mercado TEXT NOT NULL,  -- p. ej. xyz:NVDA
  precio REAL NOT NULL,   -- USD, precio de marca
  volumen REAL);          -- USD negociados en 24 h
CREATE INDEX IF NOT EXISTS senales_token ON senales(token, t_ms);
"#;

pub struct Registro {
    conn: Connection,
}

/// A stock's sample, used to compute the reopening gaps.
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

/// A stock's whole closure seen in the samples: price at the close, the last price the price
/// oracle gave while closed, and the first price at the reopening.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hueco {
    pub cierre_ms: i64,
    pub apertura_ms: i64,
    pub precio_cierre: f64,
    pub ultimo_cerrada: Option<f64>,
    pub precio_apertura: f64,
}

impl Hueco {
    /// Price jump between the close and the reopening, in %.
    pub fn salto_pct(&self) -> f64 {
        (self.precio_apertura / self.precio_cierre - 1.0) * 100.0
    }

    /// Error (in %) of forecasting the reopening with the last price seen while closed.
    pub fn error_ultimo_pct(&self) -> Option<f64> {
        self.ultimo_cerrada.map(|u| (u / self.precio_apertura - 1.0) * 100.0)
    }

    /// Error (in %) of keeping the closing price.
    pub fn error_cierre_pct(&self) -> f64 {
        (self.precio_cierre / self.precio_apertura - 1.0) * 100.0
    }
}

/// Whole closures (close and reopening inside the samples) of a sorted series.
pub fn huecos(muestras: &[Muestra]) -> Vec<Hueco> {
    let mut out = Vec::new();
    let mut ultimo_abierta: Option<f64> = None;
    // (when it closed, price at the close, last price while closed)
    let mut cerrada: Option<(i64, f64, Option<f64>)> = None;
    let mut antes: Option<bool> = None;
    for m in muestras {
        if m.abierta {
            // if it reopens with no price, wait for the first open sample that has one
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
            // only a closure seen happening (an open sample before it) and with a price counts
            if let Some(p) = ultimo_abierta {
                cerrada = Some((m.t_ms, p, m.precio));
            }
        }
        antes = Some(m.abierta);
    }
    out
}

/// How far a stock's price moved while Wall Street was closed, from the last price at the close to
/// the first price after the next open. `precio_apertura` is `None` while the window is still running.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MovimientoFuera {
    pub cierre_ms: i64,
    pub apertura_ms: i64,
    pub precio_cierre: f64,
    pub minimo: f64,
    pub maximo: f64,
    pub ultimo: f64,
    pub precio_apertura: Option<f64>,
}

impl MovimientoFuera {
    fn pct(&self, p: f64) -> f64 {
        (p / self.precio_cierre - 1.0) * 100.0
    }
    /// The deepest drop below the closing price while closed, in % (0 or negative).
    pub fn caida_max_pct(&self) -> f64 {
        self.pct(self.minimo).min(0.0)
    }
    /// The highest rise above the closing price while closed, in % (0 or positive).
    pub fn subida_max_pct(&self) -> f64 {
        self.pct(self.maximo).max(0.0)
    }
    /// From the close to the next open, in %.
    pub fn apertura_pct(&self) -> Option<f64> {
        self.precio_apertura.map(|p| self.pct(p))
    }
    /// The jump at the open, from the last off-hours price, in %.
    pub fn salto_apertura_pct(&self) -> Option<f64> {
        self.precio_apertura.map(|p| (p / self.ultimo - 1.0) * 100.0)
    }
}

/// How close to the edge of a window a sample must be to count as its close or open price.
const MARGEN_MS: i64 = 15 * 60_000;

/// Off-hours moves of a sorted series, one per window `(close, open)` in seconds. A window needs a
/// price near its close and at least one price inside it; it is finished once a price near the
/// open exists, and still running if the series ends before the open.
pub fn movimientos_fuera(muestras: &[Muestra], ventanas_s: &[(i64, i64)]) -> Vec<MovimientoFuera> {
    let con_precio: Vec<(i64, f64)> = muestras.iter().filter_map(|m| m.precio.map(|p| (m.t_ms, p))).collect();
    let Some(&(fin_ms, _)) = con_precio.last() else { return Vec::new() };
    let mut out = Vec::new();
    for &(cierre_s, apertura_s) in ventanas_s {
        let (cierre_ms, apertura_ms) = (cierre_s * 1000, apertura_s * 1000);
        let Some(&(_, precio_cierre)) = con_precio.iter().rev().find(|(t, _)| *t <= cierre_ms && *t >= cierre_ms - MARGEN_MS) else {
            continue;
        };
        let dentro: Vec<f64> = con_precio.iter().filter(|(t, _)| *t > cierre_ms && *t < apertura_ms).map(|x| x.1).collect();
        let Some(&ultimo) = dentro.last() else { continue };
        let precio_apertura = con_precio.iter().find(|(t, _)| *t >= apertura_ms && *t <= apertura_ms + MARGEN_MS).map(|x| x.1);
        if precio_apertura.is_none() && fin_ms >= apertura_ms + MARGEN_MS {
            // the window ended but the record has a hole at the open
            continue;
        }
        let minimo = dentro.iter().copied().fold(f64::INFINITY, f64::min);
        let maximo = dentro.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        out.push(MovimientoFuera { cierre_ms, apertura_ms, precio_cierre, minimo, maximo, ultimo, precio_apertura });
    }
    out
}

impl Registro {
    pub fn abrir(ruta: &Path) -> Result<Self> {
        let conn = Connection::open(ruta).with_context(|| format!("cannot open {}", ruta.display()))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        conn.execute_batch(ESQUEMA)?;
        Ok(Self { conn })
    }

    pub fn abrir_lectura(ruta: &Path) -> Result<Self> {
        let conn = Connection::open_with_flags(ruta, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI)
            .with_context(|| format!("cannot open {} (has `shield watch` run yet?)", ruta.display()))?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        Ok(Self { conn })
    }

    pub fn en_memoria() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(ESQUEMA)?;
        Ok(Self { conn })
    }

    /// Stores a snapshot: one row per stock.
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

    /// Records a state change. Returns false if it was already recorded.
    pub fn guardar_cambio(&self, t_ms: i64, bloque: u64, ambito: &str, simbolo: &str, abierta: bool, origen: &str) -> Result<bool> {
        let n = self.conn.execute(
            "INSERT OR IGNORE INTO lista_cambios (t_ms, bloque, ambito, simbolo, abierta, origen) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![t_ms, bloque as i64, ambito, simbolo, abierta, origen],
        )?;
        Ok(n > 0)
    }

    /// The last recorded state of each scope ('global' or a stock's address).
    pub fn ultimo_estado(&self) -> Result<HashMap<String, bool>> {
        let mut st = self.conn.prepare(
            "SELECT c.ambito, c.abierta FROM lista_cambios c
             JOIN (SELECT ambito, MAX(t_ms) t FROM lista_cambios GROUP BY ambito) u ON u.ambito = c.ambito AND u.t = c.t_ms",
        )?;
        let filas = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))?;
        Ok(filas.collect::<rusqlite::Result<HashMap<_, _>>>()?)
    }

    /// State changes since an instant, in order.
    pub fn cambios(&self, desde_ms: i64) -> Result<Vec<CambioFila>> {
        let mut st = self
            .conn
            .prepare("SELECT t_ms, bloque, simbolo, abierta, origen FROM lista_cambios WHERE t_ms >= ?1 ORDER BY t_ms, simbolo")?;
        let filas = st.query_map([desde_ms], |r| {
            Ok(CambioFila { t_ms: r.get(0)?, bloque: r.get(1)?, simbolo: r.get(2)?, abierta: r.get(3)?, origen: r.get(4)? })
        })?;
        Ok(filas.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// Stocks with samples: (address, symbol).
    pub fn tokens(&self) -> Result<Vec<(String, String)>> {
        let mut st = self.conn.prepare("SELECT token, MAX(simbolo) FROM lista_muestras GROUP BY token ORDER BY 2")?;
        let filas = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(filas.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// A stock's samples since an instant, in order. Those that do not say whether it is open are skipped.
    pub fn muestras(&self, token: &str, desde_ms: i64) -> Result<Vec<Muestra>> {
        let mut st = self.conn.prepare_cached(
            "SELECT t_ms, abierta, precio FROM lista_muestras WHERE token = ?1 AND t_ms >= ?2 AND abierta IS NOT NULL ORDER BY t_ms",
        )?;
        let filas = st.query_map(params![token, desde_ms], |r| Ok(Muestra { t_ms: r.get(0)?, abierta: r.get(1)?, precio: r.get(2)? }))?;
        Ok(filas.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// The last stored snapshot: (time in ms, block, global switch).
    pub fn ultima_foto(&self) -> Result<Option<(i64, i64, Option<bool>)>> {
        let mut st = self.conn.prepare_cached("SELECT t_ms, bloque, global FROM lista_muestras ORDER BY rowid DESC LIMIT 1")?;
        let mut filas = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        Ok(filas.next().transpose()?)
    }

    /// Stores a stock's 24/7 price.
    pub fn guardar_senal(&self, t_ms: i64, token: &str, mercado: &str, precio: f64, volumen: f64) -> Result<()> {
        self.conn.execute(
            "INSERT INTO senales (t_ms, token, mercado, precio, volumen) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![t_ms, token, mercado, precio, volumen],
        )?;
        Ok(())
    }

    /// A stock's latest 24/7 price: (time in ms, market, price, volume). `None` if there is none,
    /// or if the database predates the table.
    pub fn ultima_senal(&self, token: &str) -> Option<(i64, String, f64, Option<f64>)> {
        self.conn
            .query_row(
                "SELECT t_ms, mercado, precio, volumen FROM senales WHERE token = ?1 ORDER BY t_ms DESC LIMIT 1",
                [token],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .ok()
    }

    /// Number of samples and first and last time (ms).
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
    fn off_hours_moves() {
        let m = |t_min: i64, p: f64| Muestra { t_ms: t_min * 60_000, abierta: true, precio: Some(p) };
        // a window from minute 100 to minute 200: close at 100, a dip to 92 and a rise to 103, open at 101
        let ms = vec![m(99, 100.0), m(120, 92.0), m(150, 103.0), m(199, 99.0), m(201, 101.0)];
        let v = movimientos_fuera(&ms, &[(100 * 60, 200 * 60)]);
        assert_eq!(v.len(), 1);
        let x = v[0];
        assert_eq!((x.precio_cierre, x.minimo, x.maximo, x.ultimo, x.precio_apertura), (100.0, 92.0, 103.0, 99.0, Some(101.0)));
        assert!((x.caida_max_pct() + 8.0).abs() < 1e-9 && (x.subida_max_pct() - 3.0).abs() < 1e-9);
        assert!((x.apertura_pct().unwrap() - 1.0).abs() < 1e-9);
        assert!((x.salto_apertura_pct().unwrap() - (101.0 / 99.0 - 1.0) * 100.0).abs() < 1e-9);
        // still running: no open price yet
        let v = movimientos_fuera(&ms[..4], &[(100 * 60, 200 * 60)]);
        assert_eq!(v[0].precio_apertura, None);
        // no price near the close (record started later): skipped
        assert!(movimientos_fuera(&ms[1..], &[(100 * 60, 200 * 60)]).is_empty());
        // finished, but a hole at the open: skipped
        let hueco = vec![m(99, 100.0), m(120, 92.0), m(260, 101.0)];
        assert!(movimientos_fuera(&hueco, &[(100 * 60, 200 * 60)]).is_empty());
    }

    #[test]
    fn gap_of_a_whole_closure() {
        // open at 100, closes, the oracle keeps giving prices (101, 102) and it reopens at 103
        let serie = [m(1, true, Some(100.0)), m(2, false, Some(101.0)), m(3, false, Some(102.0)), m(4, true, Some(103.0)), m(5, true, Some(104.0))];
        let h = huecos(&serie);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0], Hueco { cierre_ms: 2, apertura_ms: 4, precio_cierre: 100.0, ultimo_cerrada: Some(102.0), precio_apertura: 103.0 });
        assert!((h[0].salto_pct() - 3.0).abs() < 1e-9);
        // forecasting with the last price while closed misses less than keeping the closing one
        assert!(h[0].error_ultimo_pct().unwrap().abs() < h[0].error_cierre_pct().abs());
    }

    #[test]
    fn no_price_while_closed_and_incomplete_closures() {
        // the oracle gives no price while the stock is closed
        let h = huecos(&[m(1, true, Some(50.0)), m(2, false, None), m(3, true, Some(49.0))]);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].ultimo_cerrada, None);
        assert_eq!(h[0].error_ultimo_pct(), None);
        // starts closed (the close was not seen): it does not count; nor does a closure not yet reopened
        assert!(huecos(&[m(1, false, Some(50.0)), m(2, true, Some(51.0))]).is_empty());
        assert!(huecos(&[m(1, true, Some(50.0)), m(2, false, Some(51.0))]).is_empty());
        // reopens with no price and gives one in the next sample
        let h = huecos(&[m(1, true, Some(50.0)), m(2, false, None), m(3, true, None), m(4, true, Some(52.0))]);
        assert_eq!(h.len(), 1);
        assert_eq!((h[0].apertura_ms, h[0].precio_apertura), (4, 52.0));
        // two closures in a row
        let serie = [m(1, true, Some(10.0)), m(2, false, None), m(3, true, Some(11.0)), m(4, false, Some(11.5)), m(5, true, Some(12.0))];
        assert_eq!(huecos(&serie).len(), 2);
    }

    #[test]
    fn stores_snapshots_and_changes() {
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
        // repeated: not recorded twice
        assert!(!reg.guardar_cambio(2000, 102, "global", "global", false, "muestra").unwrap());
        assert_eq!(reg.ultimo_estado().unwrap().get("global"), Some(&false));
        let c = reg.cambios(1500).unwrap();
        assert_eq!(c.len(), 1);
        assert!(!c[0].abierta && c[0].origen == "muestra");
    }
}
