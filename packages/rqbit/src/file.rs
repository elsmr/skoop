use std::io::SeekFrom;
use std::sync::Arc;

use napi::bindgen_prelude::*;
use napi_derive::napi;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeek, AsyncSeekExt};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

// librqbit does not export `FileStream`'s type; it is held by its traits.
pub(crate) trait Stream: AsyncRead + AsyncSeek + Send + Unpin {}
impl<T: AsyncRead + AsyncSeek + Send + Unpin> Stream for T {}

/// One open read handle on a file inside a torrent. While it exists the
/// pieces after its last read position are fetched ahead of everything else;
/// `read` resolves only once the bytes are on disk. A read waiting on a piece
/// that never comes (torrent paused, removed, no peers) waits until `close`.
#[napi]
pub struct RqbitFile {
    inner: Arc<Mutex<Option<Box<dyn Stream>>>>,
    closed: CancellationToken,
    length: i64,
}

impl RqbitFile {
    pub(crate) fn new(stream: impl Stream + 'static, length: u64) -> Self {
        Self {
            inner: Arc::new(Mutex::new(Some(Box::new(stream)))),
            closed: CancellationToken::new(),
            length: length as i64,
        }
    }
}

#[napi]
impl RqbitFile {
    #[napi(getter)]
    pub fn length(&self) -> i64 {
        self.length
    }

    /// Bytes `[offset, offset + length)`, clipped to the file; empty at EOF.
    /// One read at a time: a second call while one is pending is an error.
    #[napi]
    pub async fn read(&self, offset: i64, length: u32) -> Result<Buffer> {
        if offset < 0 {
            return Err(Error::from_reason("negative offset"));
        }
        let want = (length as i64).min(self.length - offset).max(0) as usize;
        let mut guard = self
            .inner
            .try_lock()
            .map_err(|_| Error::from_reason("a read is already pending"))?;
        let stream = guard
            .as_mut()
            .ok_or_else(|| Error::from_reason("file is closed"))?;
        let mut buf = vec![0u8; want];
        if want > 0 {
            let io = async {
                stream.seek(SeekFrom::Start(offset as u64)).await?;
                stream.read_exact(&mut buf).await?;
                Ok::<_, std::io::Error>(())
            };
            tokio::select! {
                r = io => r.map_err(|e| Error::from_reason(format!("read: {e}")))?,
                _ = self.closed.cancelled() => return Err(Error::from_reason("file is closed")),
            }
        }
        Ok(buf.into())
    }

    /// Drops the stream, and with it its claim on piece priority; a pending
    /// read rejects.
    #[napi]
    pub async fn close(&self) {
        self.closed.cancel();
        self.inner.lock().await.take();
    }
}
