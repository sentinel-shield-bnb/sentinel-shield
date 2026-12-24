//! The few bytes of DNS the door needs: one A question over UDP, sent through the tunnel. The answer
//! is not trusted: the agent checks the destination's certificate itself, end to end.

use std::net::Ipv4Addr;

pub fn pregunta(id: u16, host: &str) -> Vec<u8> {
    let mut b = Vec::with_capacity(18 + host.len());
    b.extend_from_slice(&id.to_be_bytes());
    b.extend_from_slice(&[0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]); // recursion, one question
    for p in host.split('.') {
        b.push(p.len() as u8);
        b.extend_from_slice(p.as_bytes());
    }
    b.extend_from_slice(&[0, 0, 1, 0, 1]); // root, type A, class IN
    b
}

/// The addresses in an answer to `id`, and for how long they may be kept (seconds).
pub fn respuesta(id: u16, b: &[u8]) -> Option<(Vec<Ipv4Addr>, u32)> {
    let n = |i: usize| Some(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]));
    // an answer to this question, without error
    if n(0)? != id || b.get(2)? & 0x80 == 0 || b.get(3)? & 0x0f != 0 {
        return None;
    }
    let (preguntas, respuestas) = (n(4)?, n(6)?);
    let mut i = 12;
    for _ in 0..preguntas {
        i = tras_nombre(b, i)? + 4;
    }
    let (mut ips, mut vida) = (Vec::new(), u32::MAX);
    for _ in 0..respuestas {
        i = tras_nombre(b, i)?;
        let (tipo, clase, largo) = (n(i)?, n(i + 2)?, n(i + 8)? as usize);
        let ttl = u32::from_be_bytes(b.get(i + 4..i + 8)?.try_into().ok()?);
        let datos = b.get(i + 10..i + 10 + largo)?;
        if tipo == 1 && clase == 1 && largo == 4 {
            ips.push(Ipv4Addr::new(datos[0], datos[1], datos[2], datos[3]));
        }
        vida = vida.min(ttl);
        i += 10 + largo;
    }
    // an address of a private network is never one of the agent's destinations
    ips.retain(|ip| !(ip.is_private() || ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() || ip.is_multicast() || ip.is_broadcast()));
    (!ips.is_empty()).then_some((ips, vida))
}

fn tras_nombre(b: &[u8], mut i: usize) -> Option<usize> {
    loop {
        let l = *b.get(i)?;
        match l {
            0 => return Some(i + 1),
            _ if l & 0xc0 == 0xc0 => return Some(i + 2),
            _ if l & 0xc0 != 0 => return None,
            _ => i += 1 + l as usize,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contesta(id: u16, host: &str, ips: &[[u8; 4]], ttl: u32) -> Vec<u8> {
        let mut b = pregunta(id, host);
        b[2] = 0x81;
        b[3] = 0x80;
        b[7] = ips.len() as u8 + 1;
        // a CNAME first, as many answers have
        b.extend_from_slice(&[0xc0, 12, 0, 5, 0, 1]);
        b.extend_from_slice(&600u32.to_be_bytes());
        b.extend_from_slice(&[0, 2, 0xc0, 12]);
        for ip in ips {
            b.extend_from_slice(&[0xc0, 12, 0, 1, 0, 1]);
            b.extend_from_slice(&ttl.to_be_bytes());
            b.extend_from_slice(&[0, 4]);
            b.extend_from_slice(ip);
        }
        b
    }

    #[test]
    fn ida_y_vuelta() {
        let r = contesta(7, "api.agentsonintents.com", &[[104, 18, 1, 2], [104, 18, 1, 3]], 300);
        assert_eq!(respuesta(7, &r), Some((vec![Ipv4Addr::new(104, 18, 1, 2), Ipv4Addr::new(104, 18, 1, 3)], 300)));
        assert_eq!(respuesta(8, &r), None, "another question's answer");
        assert_eq!(respuesta(7, &pregunta(7, "a.b")), None, "a question is not an answer");
        for corte in 0..r.len() {
            respuesta(7, &r[..corte]); // never panics
        }
        assert_eq!(respuesta(7, &contesta(7, "x.y", &[[127, 0, 0, 1], [10, 0, 0, 1], [192, 168, 1, 1]], 300)), None, "no private networks");
        let mut error = r.clone();
        error[3] = 0x83;
        assert_eq!(respuesta(7, &error), None, "NXDOMAIN");
    }
}
