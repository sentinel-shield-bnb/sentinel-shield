//! Hora de Nueva York y lectura del horario del interruptor de mercado de Lista.
//! Sin red: todo son funciones puras sobre instantes en segundos UTC.

/// Dias desde 1970-01-01 de una fecha civil (algoritmo de Howard Hinnant).
pub fn dias_desde_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y } as i64;
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = m as i64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Fecha civil (ano, mes, dia) de un numero de dias desde 1970-01-01.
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

/// Segundos UTC del n-esimo domingo (1 = primero) de un mes a las `hora_utc`.
fn domingo(y: i32, m: u32, n: i64, hora_utc: i64) -> i64 {
    let d1 = dias_desde_civil(y, m, 1);
    // 1970-01-01 fue jueves: dia de la semana con 0 = domingo
    let dow = (d1 + 4).rem_euclid(7);
    let primero = d1 + (7 - dow) % 7;
    (primero + 7 * (n - 1)) * 86_400 + hora_utc * 3600
}

/// Desfase de Nueva York respecto a UTC en un instante (-4 h con horario de verano, -5 h sin).
pub fn desfase_ny_s(t_s: i64) -> i64 {
    let (y, _, _) = civil_desde_dias(t_s.div_euclid(86_400));
    // del segundo domingo de marzo a las 2:00 EST (7:00 UTC) al primero de noviembre a las 2:00 EDT (6:00 UTC)
    let verano = t_s >= domingo(y, 3, 2, 7) && t_s < domingo(y, 11, 1, 6);
    if verano {
        -4 * 3600
    } else {
        -5 * 3600
    }
}

pub const DIAS: [&str; 7] = ["dom", "lun", "mar", "mie", "jue", "vie", "sab"];
const MESES: [&str; 12] = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/// Dia de la semana en Nueva York (0 = domingo).
pub fn dia_ny(t_s: i64) -> usize {
    let local = t_s + desfase_ny_s(t_s);
    (local.div_euclid(86_400) + 4).rem_euclid(7) as usize
}

/// "vie 11-dic 20:00", en hora de Nueva York.
pub fn hora_ny(t_s: i64) -> String {
    let local = t_s + desfase_ny_s(t_s);
    let (_, m, d) = civil_desde_dias(local.div_euclid(86_400));
    let s = local.rem_euclid(86_400);
    format!("{} {:02}-{} {:02}:{:02}", DIAS[dia_ny(t_s)], d, MESES[(m - 1) as usize], s / 3600, s % 3600 / 60)
}

/// "2026-12-12 01:00", en UTC.
pub fn hora_utc(t_s: i64) -> String {
    let (y, m, d) = civil_desde_dias(t_s.div_euclid(86_400));
    let s = t_s.rem_euclid(86_400);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}", s / 3600, s % 3600 / 60)
}

/// Un cambio de estado: abierta (se puede liquidar) o cerrada.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cambio {
    pub t_s: i64,
    pub abierta: bool,
}

/// Un tramo con el mercado cerrado. `hasta_s` es `None` si sigue cerrado; `desde_antes` dice
/// que ya estaba cerrado al empezar la ventana, asi que el inicio real es anterior.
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

/// Estado al principio de la ventana, sabiendo el estado de ahora y los cambios de la ventana
/// (ordenados). Supone que los cambios alternan, que es lo que exige el contrato salvo en el
/// cierre de emergencia.
pub fn estado_inicial(cambios: &[Cambio], ahora: bool) -> bool {
    cambios.first().map(|c| !c.abierta).unwrap_or(ahora)
}

/// Tramos cerrados de una serie de cambios ordenada, desde `inicio_s`.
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

/// Estado efectivo de una accion: abierta solo si el interruptor global y el suyo lo estan.
/// Mezcla los cambios del global y los de la accion (cada serie ordenada) y devuelve el estado
/// efectivo inicial y sus cambios.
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

/// true si el tramo cerrado cubre el mediodia de algun sabado de Nueva York.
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

/// Mediana de una lista (la ordena).
pub fn mediana(v: &mut [f64]) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 })
}

/// Dia y hora de Nueva York mas repetidos entre unos instantes, redondeando a 5 minutos:
/// ("vie 20:00", veces).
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
    fn hora_de_nueva_york_con_y_sin_horario_de_verano() {
        // invierno: UTC-5. El sabado 12-dic-2026 a la 01:00 UTC es el viernes 11 a las 20:00
        assert_eq!(desfase_ny_s(utc(2026, 12, 12, 1, 0)), -5 * 3600);
        assert_eq!(hora_ny(utc(2026, 12, 12, 1, 0)), "vie 11-dic 20:00");
        assert_eq!(dia_ny(utc(2026, 12, 12, 1, 0)), 5);
        // verano: UTC-4. El lunes 13-jul-2026 a las 00:00 UTC es el domingo 12 a las 20:00
        assert_eq!(desfase_ny_s(utc(2026, 7, 13, 0, 0)), -4 * 3600);
        assert_eq!(hora_ny(utc(2026, 7, 13, 0, 0)), "dom 12-jul 20:00");
        assert_eq!(hora_utc(utc(2026, 12, 12, 1, 0)), "2026-12-12 01:00");
        // el 15-dic-2026 es martes
        assert_eq!(dia_ny(utc(2026, 12, 15, 18, 0)), 2);
    }

    #[test]
    fn cierres_de_una_semana_con_fin_de_semana() {
        let inicio = utc(2026, 12, 7, 0, 0);
        let ahora = utc(2026, 12, 15, 0, 0);
        // cierra el viernes a las 20:00 NY y abre el domingo a las 20:00 NY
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
        // un cierre de noche entre semana no es de fin de semana
        let noche = Cierre { desde_s: utc(2026, 12, 9, 1, 0), hasta_s: Some(utc(2026, 12, 9, 9, 0)), desde_antes: false };
        assert!(!es_fin_de_semana(&noche, ahora));
        assert_eq!(noche.horas(ahora), 8.0);
    }

    #[test]
    fn cierre_que_viene_de_antes_y_cierre_que_sigue() {
        let inicio = utc(2026, 12, 12, 12, 0);
        let ahora = utc(2026, 12, 20, 12, 0);
        // la ventana empieza cerrada (sabado), abre el domingo y vuelve a cerrar el viernes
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
        // sin cambios, el estado inicial es el de ahora
        assert!(estado_inicial(&[], true));
        assert!(cierres(&[], inicio, true).is_empty());
        assert_eq!(cierres(&[], inicio, false), vec![Cierre { desde_s: inicio, hasta_s: None, desde_antes: true }]);
    }

    #[test]
    fn el_estado_de_una_accion_mezcla_el_global_y_el_suyo() {
        // global: cierra en t=10 y abre en t=30; la accion: cierra en t=20 y abre en t=40
        let g = [Cambio { t_s: 10, abierta: false }, Cambio { t_s: 30, abierta: true }];
        let a = [Cambio { t_s: 20, abierta: false }, Cambio { t_s: 40, abierta: true }];
        let (inicial, cambios) = efectivo(&g, &a, true, true);
        assert!(inicial);
        // cerrada de 10 a 40: el cierre propio dentro del global no anade cambios
        assert_eq!(cambios, vec![Cambio { t_s: 10, abierta: false }, Cambio { t_s: 40, abierta: true }]);
        // con la accion apagada desde el principio, el global no la abre
        let (inicial, cambios) = efectivo(&g, &[], true, false);
        assert!(!inicial && cambios.is_empty());
    }

    #[test]
    fn hora_que_mas_se_repite() {
        let ts = [utc(2026, 12, 5, 1, 0), utc(2026, 12, 12, 1, 1), utc(2026, 12, 9, 14, 30)];
        assert_eq!(hora_mas_repetida(&ts), Some(("vie 20:00".to_string(), 2)));
        assert_eq!(hora_mas_repetida(&[]), None);
        assert_eq!(mediana(&mut [3.0, 1.0, 2.0]), Some(2.0));
        assert_eq!(mediana(&mut [4.0, 1.0]), Some(2.5));
        assert_eq!(mediana(&mut []), None);
    }
}
