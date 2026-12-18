//! Vigia de Lista: cada cierto tiempo hace una foto del interruptor de mercado y de los precios
//! de los bStocks y la guarda. Asi quedan medidos los cierres reales (noches, fines de semana,
//! festivos) y lo que hace el precio mientras la accion esta cerrada. Solo lectura.

use std::collections::HashMap;
use std::time::Duration;

use alloy::primitives::Address;
use alloy::providers::Provider;
use anyhow::Result;
use tracing::{info, warn};

use crate::cadena::Dir;
use crate::horario::hora_ny;
use crate::lectura::{foto, Foto};
use crate::registro::Registro;

/// Cambios de estado entre lo ultimo conocido y una foto: (ambito, simbolo, abierta, primera vez).
/// Actualiza `conocido`. El ambito es "global" o la direccion de la accion.
pub fn cambios_de(conocido: &mut HashMap<String, bool>, f: &Foto) -> Vec<(String, String, bool, bool)> {
    let mut out = Vec::new();
    let mut mirar = |ambito: String, simbolo: &str, estado: Option<bool>| {
        let Some(abierta) = estado else { return };
        let antes = conocido.insert(ambito.clone(), abierta);
        if antes != Some(abierta) {
            out.push((ambito, simbolo.to_string(), abierta, antes.is_none()));
        }
    };
    mirar("global".to_string(), "global", f.global);
    for t in &f.tokens {
        mirar(t.token.to_string(), &t.simbolo, t.abierta(f.global));
    }
    out
}

fn palabra(abierta: bool) -> &'static str {
    if abierta {
        "ABIERTA"
    } else {
        "CERRADA"
    }
}

/// Bucle del vigia. No termina salvo por Ctrl+C; un fallo de una lectura se avisa y se sigue.
pub async fn vigilar<P: Provider>(p: &P, d: &Dir, tokens: &[(String, Address)], reg: &Registro, cada: Duration) -> Result<()> {
    let mut conocido = reg.ultimo_estado()?;
    let mut reloj = tokio::time::interval(cada);
    reloj.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let (mut muestras, mut fallos) = (0u64, 0u64);
    info!("vigia de Lista: {} acciones, una foto cada {} s", tokens.len(), cada.as_secs());
    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {
                info!("vigia de Lista: parado ({muestras} fotos, {fallos} fallos)");
                return Ok(());
            }
            _ = reloj.tick() => {}
        }
        let f = match foto(p, d, tokens).await {
            Ok(f) => f,
            Err(e) => {
                fallos += 1;
                warn!("vigia de Lista: no pude hacer la foto ({e:#})");
                continue;
            }
        };
        if let Err(e) = reg.guardar_foto(&f) {
            warn!("vigia de Lista: no pude guardar la foto ({e:#})");
            continue;
        }
        muestras += 1;
        for (ambito, simbolo, abierta, primera) in cambios_de(&mut conocido, &f) {
            let origen = if primera { "inicio" } else { "muestra" };
            if let Err(e) = reg.guardar_cambio(f.t_s * 1000, f.bloque, &ambito, &simbolo, abierta, origen) {
                warn!("vigia de Lista: no pude apuntar el cambio de {simbolo} ({e:#})");
            }
            if primera {
                info!("{simbolo}: {} (primer estado visto, bloque {})", palabra(abierta), f.bloque);
            } else {
                info!("{simbolo}: pasa a {} en el bloque {} ({} NY)", palabra(abierta), f.bloque, hora_ny(f.t_s));
            }
        }
        if muestras == 1 || muestras % 60 == 0 {
            let abiertas = f.tokens.iter().filter(|t| t.abierta(f.global) == Some(true)).count();
            let con_precio = f.tokens.iter().filter(|t| t.precio.is_some()).count();
            info!(
                "vigia de Lista: {muestras} fotos; global {}; {abiertas} de {} acciones abiertas; {con_precio} con precio; bloque {}",
                f.global.map(palabra).unwrap_or("sin leer"),
                f.tokens.len(),
                f.bloque
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lectura::EstadoToken;
    use alloy::primitives::{address, U256};

    fn foto_de(global: bool, habilitada: bool) -> Foto {
        Foto {
            bloque: 1,
            t_s: 1,
            global: Some(global),
            tokens: vec![EstadoToken {
                simbolo: "NVDAB".into(),
                token: address!("02Fca66C1D1aFB4E2A7884261eB00F63598a7436"),
                registrada: Some(true),
                habilitada: Some(habilitada),
                precio: Some(U256::from(1u64)),
            }],
        }
    }

    #[test]
    fn solo_apunta_lo_que_cambia() {
        let mut conocido = HashMap::new();
        // primera foto: se apunta el estado de partida de cada ambito
        let c = cambios_de(&mut conocido, &foto_de(true, true));
        assert_eq!(c.len(), 2);
        assert!(c.iter().all(|(_, _, abierta, primera)| *abierta && *primera));
        // misma situacion: nada
        assert!(cambios_de(&mut conocido, &foto_de(true, true)).is_empty());
        // cierra el global: cambian el global y la accion
        let c = cambios_de(&mut conocido, &foto_de(false, true));
        assert_eq!(c.len(), 2);
        assert!(c.iter().all(|(_, _, abierta, primera)| !*abierta && !*primera));
        // abre el global pero la accion sigue apagada: solo cambia el global
        let c = cambios_de(&mut conocido, &foto_de(true, false));
        assert_eq!(c.len(), 1);
        assert_eq!((c[0].0.as_str(), c[0].2), ("global", true));
    }

    #[test]
    fn una_accion_sin_alta_esta_siempre_abierta() {
        let mut f = foto_de(false, false);
        f.tokens[0].registrada = Some(false);
        assert_eq!(f.tokens[0].abierta(f.global), Some(true));
        // y si no se pudo leer el alta, no se sabe
        f.tokens[0].registrada = None;
        assert_eq!(f.tokens[0].abierta(f.global), None);
    }
}
