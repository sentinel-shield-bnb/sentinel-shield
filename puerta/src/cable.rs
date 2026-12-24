//! Carries bytes between two connections and counts them. It never looks inside: what goes through
//! here is TLS between the agent and its destination.

use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::{Duration, Instant};

use tokio::io::{split, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Joins `a` and `b` until both have ended, or nothing has moved for `ocio`. Returns the bytes that
/// went from `a` to `b`, and back.
pub async fn unir<A, B>(a: A, b: B, ocio: Duration) -> (u64, u64)
where
    A: AsyncRead + AsyncWrite + Unpin,
    B: AsyncRead + AsyncWrite + Unpin,
{
    let ((ar, aw), (br, bw)) = (split(a), split(b));
    let (ida, vuelta, t0, visto) = (AtomicU64::new(0), AtomicU64::new(0), Instant::now(), AtomicU64::new(0));
    let toca = |n: &AtomicU64, x: usize| {
        n.fetch_add(x as u64, Relaxed);
        visto.store(t0.elapsed().as_millis() as u64, Relaxed);
    };
    let vigia = async {
        loop {
            let quieto = t0.elapsed().saturating_sub(Duration::from_millis(visto.load(Relaxed)));
            match ocio.checked_sub(quieto) {
                Some(falta) if !falta.is_zero() => tokio::time::sleep(falta).await,
                _ => return,
            }
        }
    };
    tokio::select! {
        _ = async { tokio::join!(llevar(ar, bw, |x| toca(&ida, x)), llevar(br, aw, |x| toca(&vuelta, x))) } => {}
        () = vigia => {}
    }
    (ida.load(Relaxed), vuelta.load(Relaxed))
}

async fn llevar<R: AsyncRead + Unpin, W: AsyncWrite + Unpin>(mut de: R, mut a: W, toca: impl Fn(usize)) {
    let mut b = vec![0u8; 16 << 10];
    loop {
        match de.read(&mut b).await {
            Ok(n) if n > 0 => {
                if a.write_all(&b[..n]).await.is_err() || a.flush().await.is_err() {
                    break;
                }
                toca(n);
            }
            _ => break,
        }
    }
    let _ = a.shutdown().await;
}
