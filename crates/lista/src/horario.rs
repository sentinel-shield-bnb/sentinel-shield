//! New York time and reading the schedule of Lista's market switch.
//! No network: everything is a pure function over instants in UTC seconds.

/// Days since 1970-01-01 of a civil date (Howard Hinnant's algorithm).
pub fn dias_desde_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y } as i64;
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = m as i64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// The civil date (year, month, day) of a number of days since 1970-01-01.
pub fn civil_desde_dias(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = (yoe + era * 400 + (m <= 2) as i64) as i32;
    (y, m, d)
}

/// UTC seconds of a month's n-th Sunday (1 = first) at `hora_utc`.
fn domingo(y: i32, m: u32, n: i64, hora_utc: i64) -> i64 {
    let d1 = dias_desde_civil(y, m, 1);
    // 1970-01-01 was a Thursday: weekday with 0 = Sunday
    let dow = (d1 + 4).rem_euclid(7);
    let primero = d1 + (7 - dow) % 7;
    (primero + 7 * (n - 1)) * 86_400 + hora_utc * 3600
}

/// New York's offset from UTC at an instant (-4 h with daylight saving time, -5 h without).
pub fn desfase_ny_s(t_s: i64) -> i64 {
    let (y, _, _) = civil_desde_dias(t_s.div_euclid(86_400));
    // from the second Sunday of March at 2:00 EST (7:00 UTC) to the first of November at 2:00 EDT (6:00 UTC)
    let verano = t_s >= domingo(y, 3, 2, 7) && t_s < domingo(y, 11, 1, 6);
    if verano {
        -4 * 3600
    } else {
        -5 * 3600
    }
}

pub const DIAS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MESES: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// Weekday in New York (0 = Sunday).
pub fn dia_ny(t_s: i64) -> usize {
    let local = t_s + desfase_ny_s(t_s);
    (local.div_euclid(86_400) + 4).rem_euclid(7) as usize
}

/// "Fri 11-Dec 20:00", in New York time.
pub fn hora_ny(t_s: i64) -> String {
    let local = t_s + desfase_ny_s(t_s);
    let (_, m, d) = civil_desde_dias(local.div_euclid(86_400));
    let s = local.rem_euclid(86_400);
    format!("{} {:02}-{} {:02}:{:02}", DIAS[dia_ny(t_s)], d, MESES[(m - 1) as usize], s / 3600, s % 3600 / 60)
}

/// "2026-12-12 01:00", in UTC.
pub fn hora_utc(t_s: i64) -> String {
    let (y, m, d) = civil_desde_dias(t_s.div_euclid(86_400));
    let s = t_s.rem_euclid(86_400);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}", s / 3600, s % 3600 / 60)
}

/// NYSE full-day holidays (New York dates), from NYSE's published 2026–2028 calendar.
const FESTIVOS: [(i32, u32, u32); 29] = [
    (2026, 1, 1), (2026, 1, 19), (2026, 2, 16), (2026, 4, 3), (2026, 5, 25), (2026, 6, 19), (2026, 7, 3), (2026, 9, 7), (2026, 11, 26), (2026, 12, 25),
    (2027, 1, 1), (2027, 1, 18), (2027, 2, 15), (2027, 3, 26), (2027, 5, 31), (2027, 6, 18), (2027, 7, 5), (2027, 9, 6), (2027, 11, 25), (2027, 12, 24),
    (2028, 1, 17), (2028, 2, 21), (2028, 4, 14), (2028, 5, 29), (2028, 6, 19), (2028, 7, 4), (2028, 9, 4), (2028, 11, 23), (2028, 12, 25),
];

/// Days when NYSE closes early, at 13:00 New York time.
const CIERRES_TEMPRANOS: [(i32, u32, u32); 5] = [(2026, 11, 27), (2026, 12, 24), (2027, 11, 26), (2028, 7, 3), (2028, 11, 24)];

/// The NYSE core session of a New York date, as UTC seconds `[open, close)`: 9:30 to 16:00
/// (13:00 on early-close days). `None` on weekends and holidays.
pub fn sesion_nueva_york(y: i32, m: u32, d: u32) -> Option<(i64, i64)> {
    let dias = dias_desde_civil(y, m, d);
    let dow = (dias + 4).rem_euclid(7);
    if dow == 0 || dow == 6 || FESTIVOS.contains(&(y, m, d)) {
        return None;
    }
    let cierre_min = if CIERRES_TEMPRANOS.contains(&(y, m, d)) { 13 * 60 } else { 16 * 60 };
    // the offset at local noon: daylight saving time changes at 2:00 on Sundays, never on a trading day
    let desfase = desfase_ny_s(dias * 86_400 + 17 * 3600);
    let medianoche = dias * 86_400 - desfase;
    Some((medianoche + (9 * 60 + 30) * 60, medianoche + cierre_min * 60))
}

/// The New York date of an instant.
fn fecha_ny(t_s: i64) -> i64 {
    (t_s + desfase_ny_s(t_s)).div_euclid(86_400)
}

/// true while NYSE's core session is open.
pub fn bolsa_abierta(t_s: i64) -> bool {
    let (y, m, d) = civil_desde_dias(fecha_ny(t_s));
    sesion_nueva_york(y, m, d).is_some_and(|(a, c)| t_s >= a && t_s < c)
}

/// Sessions that start between two instants (by New York date), in order.
pub fn sesiones(desde_s: i64, hasta_s: i64) -> Vec<(i64, i64)> {
    (fecha_ny(desde_s) - 1..=fecha_ny(hasta_s) + 1)
        .filter_map(|dia| {
            let (y, m, d) = civil_desde_dias(dia);
            sesion_nueva_york(y, m, d)
        })
        .filter(|&(a, c)| c >= desde_s && a <= hasta_s)
        .collect()
}

/// The next time NYSE opens or closes after `t_s`: (open now, instant of the next change).
pub fn siguiente_cambio_bolsa(t_s: i64) -> (bool, i64) {
    let abierta = bolsa_abierta(t_s);
    for (a, c) in sesiones(t_s, t_s + 10 * 86_400) {
        if abierta && t_s < c && t_s >= a {
            return (true, c);
        }
        if !abierta && a > t_s {
            return (false, a);
        }
    }
    (abierta, t_s)
}

/// Off-hours windows `(close, next open)` that overlap `[desde_s, hasta_s]`: the stretches with
/// Wall Street closed (nights, weekends, holidays), when bStocks keep trading on thin markets.
pub fn ventanas_fuera_de_horario(desde_s: i64, hasta_s: i64) -> Vec<(i64, i64)> {
    let s = sesiones(desde_s - 6 * 86_400, hasta_s + 6 * 86_400);
    s.windows(2)
        .map(|w| (w[0].1, w[1].0))
        .filter(|&(cierre, apertura)| apertura >= desde_s && cierre <= hasta_s)
        .collect()
}

/// A state change: open (can be liquidated) or closed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cambio {
    pub t_s: i64,
    pub abierta: bool,
}

/// A stretch with the market closed. `hasta_s` is `None` if it is still closed; `desde_antes` says
/// it was already closed when the window began, so the real start is earlier.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cierre {
    pub desde_s: i64,
    pub hasta_s: Option<i64>,
    pub desde_antes: bool,
}

impl Cierre {
    pub fn horas(&self, ahora_s: i64) -> f64 {
        (self.hasta_s.unwrap_or(ahora_s) - self.desde_s) as f64 / 3600.0
    }
}

/// The state at the start of the window, given the current state and the window's (sorted)
/// changes. It assumes the changes alternate, which the contract enforces except for the
/// emergency close.
pub fn estado_inicial(cambios: &[Cambio], ahora: bool) -> bool {
    cambios.first().map(|c| !c.abierta).unwrap_or(ahora)
}

/// Closed stretches of a sorted series of changes, from `inicio_s`.
pub fn cierres(cambios: &[Cambio], inicio_s: i64, abierta_al_inicio: bool) -> Vec<Cierre> {
    let mut out = Vec::new();
    let mut desde: Option<(i64, bool)> = (!abierta_al_inicio).then_some((inicio_s, true));
    for c in cambios {
        match (c.abierta, desde) {
            (false, None) => desde = Some((c.t_s, false)),
            (true, Some((d, antes))) => {
                out.push(Cierre { desde_s: d, hasta_s: Some(c.t_s), desde_antes: antes });
                desde = None;
            }
            _ => {}
        }
    }
    if let Some((d, antes)) = desde {
        out.push(Cierre { desde_s: d, hasta_s: None, desde_antes: antes });
    }
    out
}

/// A stock's effective state: open only if the global switch and its own are both open.
/// Merges the global and the stock's changes (each series sorted) and returns the initial
/// effective state and its changes.
pub fn efectivo(global: &[Cambio], accion: &[Cambio], g0: bool, a0: bool) -> (bool, Vec<Cambio>) {
    let (mut g, mut a) = (g0, a0);
    let inicial = g && a;
    let mut e = inicial;
    let (mut i, mut j, mut out) = (0, 0, Vec::new());
    while i < global.len() || j < accion.len() {
        let toca_global = j >= accion.len() || (i < global.len() && global[i].t_s <= accion[j].t_s);
        let t = if toca_global {
            g = global[i].abierta;
            i += 1;
            global[i - 1].t_s
        } else {
            a = accion[j].abierta;
            j += 1;
            accion[j - 1].t_s
        };
        if (g && a) != e {
            e = g && a;
            out.push(Cambio { t_s: t, abierta: e });
        }
    }
    (inicial, out)
}

/// true if the closed stretch covers noon of some New York Saturday.
pub fn es_fin_de_semana(c: &Cierre, ahora_s: i64) -> bool {
    let fin = c.hasta_s.unwrap_or(ahora_s);
    let primer_dia = (c.desde_s + desfase_ny_s(c.desde_s)).div_euclid(86_400);
    for dia in primer_dia..primer_dia + 400 {
        let local = dia * 86_400 + 12 * 3600;
        let utc = local - desfase_ny_s(local);
        if utc > fin {
            return false;
        }
        if (dia + 4).rem_euclid(7) == 6 && utc >= c.desde_s {
            return true;
        }
    }
    false
}

/// Median of a list (sorts it).
pub fn mediana(v: &mut [f64]) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 })
}

/// The most common New York weekday and time among some instants, rounded to 5 minutes:
/// ("Fri 20:00", count).
pub fn hora_mas_repetida(ts: &[i64]) -> Option<(String, usize)> {
    let mut cuenta: Vec<((usize, i64), usize)> = Vec::new();
    for &t in ts {
        let local = t + desfase_ny_s(t);
        let minuto = (local.rem_euclid(86_400) + 150) / 300 * 5 % 1440;
        let clave = (dia_ny(t), minuto);
        match cuenta.iter_mut().find(|(k, _)| *k == clave) {
            Some((_, n)) => *n += 1,
            None => cuenta.push((clave, 1)),
        }
    }
    cuenta
        .into_iter()
        .max_by_key(|(_, n)| *n)
        .map(|((dia, minuto), n)| (format!("{} {:02}:{:02}", DIAS[dia], minuto / 60, minuto % 60), n))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utc(y: i32, m: u32, d: u32, h: i64, min: i64) -> i64 {
        dias_desde_civil(y, m, d) * 86_400 + h * 3600 + min * 60
    }

    #[test]
    fn new_york_time_with_and_without_dst() {
        // winter: UTC-5. Saturday 12-Dec-2026 at 01:00 UTC is Friday the 11th at 20:00
        assert_eq!(desfase_ny_s(utc(2026, 12, 12, 1, 0)), -5 * 3600);
        assert_eq!(hora_ny(utc(2026, 12, 12, 1, 0)), "Fri 11-Dec 20:00");
        assert_eq!(dia_ny(utc(2026, 12, 12, 1, 0)), 5);
        // summer: UTC-4. Monday 13-Jul-2026 at 00:00 UTC is Sunday the 12th at 20:00
        assert_eq!(desfase_ny_s(utc(2026, 7, 13, 0, 0)), -4 * 3600);
        assert_eq!(hora_ny(utc(2026, 7, 13, 0, 0)), "Sun 12-Jul 20:00");
        assert_eq!(hora_utc(utc(2026, 12, 12, 1, 0)), "2026-12-12 01:00");
        // 15-Dec-2026 is a Tuesday
        assert_eq!(dia_ny(utc(2026, 12, 15, 18, 0)), 2);
    }

    #[test]
    fn closures_of_a_week_with_a_weekend() {
        let inicio = utc(2026, 12, 7, 0, 0);
        let ahora = utc(2026, 12, 15, 0, 0);
        // closes Friday at 20:00 NY and opens Sunday at 20:00 NY
        let cambios = [
            Cambio { t_s: utc(2026, 12, 12, 1, 0), abierta: false },
            Cambio { t_s: utc(2026, 12, 14, 1, 0), abierta: true },
        ];
        assert!(estado_inicial(&cambios, true));
        let c = cierres(&cambios, inicio, true);
        assert_eq!(c.len(), 1);
        assert!(!c[0].desde_antes);
        assert_eq!(c[0].horas(ahora), 48.0);
        assert!(es_fin_de_semana(&c[0], ahora));
        // a weekday night closure is not a weekend one
        let noche = Cierre { desde_s: utc(2026, 12, 9, 1, 0), hasta_s: Some(utc(2026, 12, 9, 9, 0)), desde_antes: false };
        assert!(!es_fin_de_semana(&noche, ahora));
        assert_eq!(noche.horas(ahora), 8.0);
    }

    #[test]
    fn closure_from_before_and_closure_still_open() {
        let inicio = utc(2026, 12, 12, 12, 0);
        let ahora = utc(2026, 12, 20, 12, 0);
        // the window starts closed (Saturday), opens Sunday and closes again Friday
        let cambios = [
            Cambio { t_s: utc(2026, 12, 14, 1, 0), abierta: true },
            Cambio { t_s: utc(2026, 12, 19, 1, 0), abierta: false },
        ];
        assert!(!estado_inicial(&cambios, false));
        let c = cierres(&cambios, inicio, false);
        assert_eq!(c.len(), 2);
        assert!(c[0].desde_antes && c[0].hasta_s.is_some());
        assert!(!c[1].desde_antes && c[1].hasta_s.is_none());
        assert!(es_fin_de_semana(&c[1], ahora));
        // with no changes, the initial state is the current one
        assert!(estado_inicial(&[], true));
        assert!(cierres(&[], inicio, true).is_empty());
        assert_eq!(cierres(&[], inicio, false), vec![Cierre { desde_s: inicio, hasta_s: None, desde_antes: true }]);
    }

    #[test]
    fn a_stocks_state_merges_global_and_its_own() {
        // global: closes at t=10 and opens at t=30; the stock: closes at t=20 and opens at t=40
        let g = [Cambio { t_s: 10, abierta: false }, Cambio { t_s: 30, abierta: true }];
        let a = [Cambio { t_s: 20, abierta: false }, Cambio { t_s: 40, abierta: true }];
        let (inicial, cambios) = efectivo(&g, &a, true, true);
        assert!(inicial);
        // closed from 10 to 40: its own closure inside the global one adds no changes
        assert_eq!(cambios, vec![Cambio { t_s: 10, abierta: false }, Cambio { t_s: 40, abierta: true }]);
        // with the stock off from the start, the global switch does not open it
        let (inicial, cambios) = efectivo(&g, &[], true, false);
        assert!(!inicial && cambios.is_empty());
    }

    #[test]
    fn nyse_sessions_holidays_and_early_closes() {
        // Friday 18 Dec 2026, winter (UTC-5): 9:30 to 16:00 New York = 14:30 to 21:00 UTC
        assert_eq!(sesion_nueva_york(2026, 12, 18), Some((utc(2026, 12, 18, 14, 30), utc(2026, 12, 18, 21, 0))));
        // weekend, Christmas and an early close on Christmas Eve at 13:00 New York
        assert_eq!(sesion_nueva_york(2026, 12, 19), None);
        assert_eq!(sesion_nueva_york(2026, 12, 25), None);
        assert_eq!(sesion_nueva_york(2026, 12, 24), Some((utc(2026, 12, 24, 14, 30), utc(2026, 12, 24, 18, 0))));
        // summer (UTC-4): 9:30 New York = 13:30 UTC; Independence Day observed on Friday 3 July 2026
        assert_eq!(sesion_nueva_york(2026, 7, 2), Some((utc(2026, 7, 2, 13, 30), utc(2026, 7, 2, 20, 0))));
        assert_eq!(sesion_nueva_york(2026, 7, 3), None);
        // 2027: Christmas observed on Friday 24 Dec
        assert_eq!(sesion_nueva_york(2027, 12, 24), None);
        assert!(bolsa_abierta(utc(2026, 12, 18, 16, 0)));
        assert!(!bolsa_abierta(utc(2026, 12, 18, 21, 0)));
        assert!(!bolsa_abierta(utc(2026, 12, 19, 16, 0)));
    }

    #[test]
    fn off_hours_windows_and_next_change() {
        // from Friday 18 Dec to Tuesday 22 Dec 2026: Thursday night, the weekend, Monday night
        let v = ventanas_fuera_de_horario(utc(2026, 12, 18, 6, 0), utc(2026, 12, 22, 12, 0));
        assert_eq!(v, vec![
            (utc(2026, 12, 17, 21, 0), utc(2026, 12, 18, 14, 30)),
            (utc(2026, 12, 18, 21, 0), utc(2026, 12, 21, 14, 30)),
            (utc(2026, 12, 21, 21, 0), utc(2026, 12, 22, 14, 30)),
        ]);
        // Christmas: closes early on Thursday 24 at 13:00 and reopens on Monday 28
        let v = ventanas_fuera_de_horario(utc(2026, 12, 24, 19, 0), utc(2026, 12, 24, 20, 0));
        assert_eq!(v, vec![(utc(2026, 12, 24, 18, 0), utc(2026, 12, 28, 14, 30))]);
        // Saturday morning: closed, opens Monday at 9:30 New York
        assert_eq!(siguiente_cambio_bolsa(utc(2026, 12, 19, 7, 0)), (false, utc(2026, 12, 21, 14, 30)));
        assert_eq!(siguiente_cambio_bolsa(utc(2026, 12, 21, 15, 0)), (true, utc(2026, 12, 21, 21, 0)));
    }

    #[test]
    fn most_common_time() {
        let ts = [utc(2026, 12, 5, 1, 0), utc(2026, 12, 12, 1, 1), utc(2026, 12, 9, 14, 30)];
        assert_eq!(hora_mas_repetida(&ts), Some(("Fri 20:00".to_string(), 2)));
        assert_eq!(hora_mas_repetida(&[]), None);
        assert_eq!(mediana(&mut [3.0, 1.0, 2.0]), Some(2.0));
        assert_eq!(mediana(&mut [4.0, 1.0]), Some(2.5));
        assert_eq!(mediana(&mut []), None);
    }
}
