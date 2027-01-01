// skoop: exFAT, FAT and NTFS have no holes in a file. A write far past what one
// holds makes the kernel fill all before it with zeros, inside that write: ten
// minutes for a film on a USB disk, and the engine asks for the last piece of
// each file second. On such a drive a file grows as it is written, and what
// lies further on waits beside it until the end of the file gets there.
use std::{
    collections::BTreeMap,
    fs::{File, OpenOptions},
    io,
    path::{Path, PathBuf},
};

use super::at::{read_at, write_at};

// A gap the kernel may fill within one write.
pub(super) const NEAR: u64 = 32 * 1024 * 1024;
// With more than this waiting, someone skipped ahead: each byte put aside then
// also brings FILL bytes of zeros, so the end catches up and no more than
// 1/FILL of the gap is ever on the drive twice.
const PATIENCE: u64 = 256 * 1024 * 1024;
const FILL: usize = 8;

#[derive(Debug)]
pub(super) struct Far {
    // What the file holds; its length on the drive.
    end: u64,
    path: PathBuf,
    beside: Option<File>,
    beside_len: u64,
    // Offset in the file → offset beside it, and length. The engine writes
    // chunks at fixed places, so one that comes again has the same key.
    parts: BTreeMap<u64, (u64, usize)>,
    patience: u64,
    // What the file will hold.
    len: u64,
}

pub(super) fn path_beside(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".far");
    name.into()
}

impl Far {
    pub fn new(path: &Path, end: u64, len: u64) -> Self {
        Self {
            end,
            path: path_beside(path),
            beside: None,
            beside_len: 0,
            parts: BTreeMap::new(),
            patience: PATIENCE,
            len,
        }
    }

    pub fn is_whole(&self) -> bool {
        self.is_in_file(self.len) && self.parts.is_empty()
    }

    // Whether all before `end` is in the file itself.
    pub fn is_in_file(&self, end: u64) -> bool {
        end <= self.end
    }

    pub fn write(&mut self, file: &File, offset: u64, buf: &[u8]) -> io::Result<()> {
        if offset <= self.end + NEAR {
            write_at(file, offset, buf)?;
            self.end = self.end.max(offset + buf.len() as u64);
            return self.settle(file);
        }
        self.put_aside(offset, buf)?;
        if self.beside_len > self.patience {
            let zeros = vec![0u8; buf.len() * FILL];
            write_at(file, self.end, &zeros)?;
            self.end += zeros.len() as u64;
            return self.settle(file);
        }
        Ok(())
    }

    pub fn read(&self, file: &File, offset: u64, buf: &mut [u8]) -> io::Result<()> {
        let mut done = 0;
        while done < buf.len() {
            let pos = offset + done as u64;
            let want = buf.len() - done;
            done += if pos < self.end {
                let n = want.min(usize::try_from(self.end - pos).unwrap_or(usize::MAX));
                read_at(file, pos, &mut buf[done..done + n])?;
                n
            } else {
                let (at, &(beside_at, len)) = self
                    .parts
                    .range(..=pos)
                    .next_back()
                    .filter(|(at, (_, len))| pos < **at + *len as u64)
                    .ok_or(io::ErrorKind::UnexpectedEof)?;
                let skip = (pos - at) as usize;
                let n = want.min(len - skip);
                let beside = self.beside.as_ref().ok_or(io::ErrorKind::NotFound)?;
                read_at(beside, beside_at + skip as u64, &mut buf[done..done + n])?;
                n
            };
        }
        Ok(())
    }

    fn put_aside(&mut self, offset: u64, buf: &[u8]) -> io::Result<()> {
        if self.beside.is_none() {
            self.beside = Some(
                OpenOptions::new()
                    .create(true)
                    .truncate(true)
                    .read(true)
                    .write(true)
                    .open(&self.path)?,
            );
        }
        let beside = self.beside.as_ref().ok_or(io::ErrorKind::NotFound)?;
        match self.parts.get(&offset) {
            Some(&(at, len)) if len == buf.len() => write_at(beside, at, buf),
            _ => {
                write_at(beside, self.beside_len, buf)?;
                self.parts.insert(offset, (self.beside_len, buf.len()));
                self.beside_len += buf.len() as u64;
                Ok(())
            }
        }
    }

    // Brings in what the end of the file has come near to.
    fn settle(&mut self, file: &File) -> io::Result<()> {
        while let Some((&offset, &(at, len))) = self.parts.first_key_value() {
            if offset > self.end + NEAR {
                return Ok(());
            }
            let mut buf = vec![0u8; len];
            read_at(
                self.beside.as_ref().ok_or(io::ErrorKind::NotFound)?,
                at,
                &mut buf,
            )?;
            write_at(file, offset, &buf)?;
            self.end = self.end.max(offset + len as u64);
            self.parts.remove(&offset);
        }
        if self.beside.take().is_some() {
            self.beside_len = 0;
            let _ = std::fs::remove_file(&self.path);
        }
        Ok(())
    }
}

// Whether `file` can be longer than what it holds without taking the room. Tried on
// the file itself, as the name of a filesystem says little through FUSE or a share.
pub(super) fn has_holes(file: &File) -> io::Result<bool> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        const PROBE: u64 = 1024 * 1024;
        let before = file.metadata()?;
        file.set_len(before.len() + PROBE)?;
        let after = file.metadata()?;
        file.set_len(before.len())?;
        Ok(after.blocks().saturating_sub(before.blocks()) * 512 < PROBE / 2)
    }
    // NTFS has them only in files marked sparse, which these are not.
    #[cfg(not(unix))]
    {
        let _ = file;
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KIB: usize = 1024;
    const CHUNK: usize = 16 * KIB;

    fn chunk(n: u64) -> Vec<u8> {
        (0..CHUNK).map(|i| (n as usize * 31 + i) as u8).collect()
    }

    fn open(dir: &Path) -> (File, PathBuf) {
        let path = dir.join("film.mkv");
        let file = OpenOptions::new()
            .create(true)
            .truncate(true)
            .read(true)
            .write(true)
            .open(&path)
            .unwrap();
        (file, path)
    }

    #[test]
    fn a_far_part_waits_beside_the_file_and_comes_in_when_the_end_gets_near() {
        let dir = tempfile::tempdir().unwrap();
        let (file, path) = open(dir.path());
        let last = NEAR * 2;
        let mut far = Far::new(&path, 0, last + CHUNK as u64);
        far.write(&file, last, &chunk(9)).unwrap();
        far.write(&file, last, &chunk(7)).unwrap();
        far.write(&file, 0, &chunk(0)).unwrap();
        assert_eq!(file.metadata().unwrap().len(), CHUNK as u64);

        let mut buf = vec![0u8; CHUNK];
        far.read(&file, last, &mut buf).unwrap();
        assert_eq!(buf, chunk(7));
        let gap = far.read(&file, CHUNK as u64, &mut buf).unwrap_err();
        assert_eq!(gap.kind(), io::ErrorKind::UnexpectedEof);
        assert!(path_beside(&path).exists());

        far.write(&file, NEAR, &chunk(1)).unwrap();
        assert!(far.is_whole());
        assert!(!path_beside(&path).exists());
        read_at(&file, last, &mut buf).unwrap();
        assert_eq!(buf, chunk(7));
    }

    #[test]
    fn a_read_crosses_from_the_file_into_what_waits_beside_it_only_without_a_gap() {
        let dir = tempfile::tempdir().unwrap();
        let (file, path) = open(dir.path());
        let mut far = Far::new(&path, 0, NEAR * 4);
        let at = NEAR * 3;
        far.write(&file, at, &chunk(1)).unwrap();
        far.write(&file, at + CHUNK as u64, &chunk(2)).unwrap();
        let mut buf = vec![0u8; CHUNK];
        far.read(&file, at + CHUNK as u64 / 2, &mut buf).unwrap();
        assert_eq!(buf[..CHUNK / 2], chunk(1)[CHUNK / 2..]);
        assert_eq!(buf[CHUNK / 2..], chunk(2)[..CHUNK / 2]);
        assert!(far.read(&file, at - 1, &mut buf).is_err());
    }

    #[test]
    fn with_much_put_aside_the_gap_is_filled_and_every_part_lands_where_it_belongs() {
        let dir = tempfile::tempdir().unwrap();
        let (file, path) = open(dir.path());
        let start = NEAR + 8 * 1024 * 1024;
        let parts = 200u64;
        let mut far = Far::new(&path, 0, start + parts * CHUNK as u64);
        far.patience = 64 * KIB as u64;
        for n in 0..parts {
            far.write(&file, start + n * CHUNK as u64, &chunk(n)).unwrap();
        }
        assert!(far.is_whole());
        let mut buf = vec![0u8; CHUNK];
        for n in 0..parts {
            read_at(&file, start + n * CHUNK as u64, &mut buf).unwrap();
            assert_eq!(buf, chunk(n));
        }
    }
}
