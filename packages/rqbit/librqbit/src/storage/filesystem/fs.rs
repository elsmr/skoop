use std::{
    fs::OpenOptions,
    path::{Path, PathBuf},
    sync::Arc,
};

use anyhow::Context;
use tracing::warn;

use crate::{
    storage::StorageFactoryExt,
    torrent_state::{ManagedTorrentShared, MovedFiles, TorrentMetadata},
};

use crate::storage::{StorageFactory, TorrentStorage};

use super::{
    at::{read_at, write_at},
    far::{path_beside, Far, NEAR},
    opened_file::OpenedFile,
};

#[derive(Default, Clone, Copy)]
pub struct FilesystemStorageFactory {}

impl StorageFactory for FilesystemStorageFactory {
    type Storage = FilesystemStorage;

    fn create(
        &self,
        shared: &ManagedTorrentShared,
        _metadata: &TorrentMetadata,
    ) -> anyhow::Result<FilesystemStorage> {
        Ok(FilesystemStorage {
            output_folder: shared.options.output_folder.clone(),
            opened_files: Default::default(),
            moved: shared.options.moved.clone(),
        })
    }

    fn clone_box(&self) -> crate::storage::BoxStorageFactory {
        self.boxed()
    }
}

pub struct FilesystemStorage {
    pub(super) output_folder: PathBuf,
    pub(super) opened_files: Vec<OpenedFile>,
    pub(super) moved: Arc<MovedFiles>,
}

impl FilesystemStorage {
    pub(super) fn take_fs(&self) -> anyhow::Result<Self> {
        Ok(Self {
            opened_files: self
                .opened_files
                .iter()
                .map(|f| f.take_clone())
                .collect::<anyhow::Result<Vec<_>>>()?,
            output_folder: self.output_folder.clone(),
            moved: self.moved.clone(),
        })
    }
}

impl TorrentStorage for FilesystemStorage {
    fn pread_exact(&self, file_id: usize, offset: u64, buf: &mut [u8]) -> anyhow::Result<()> {
        let of = self.opened_files.get(file_id).context("no such file")?;
        let g = of.file.read();
        let file = g.as_ref().context("file is None")?;
        if let Some(far) = of.far.lock().as_ref() {
            if !far.is_in_file(offset + buf.len() as u64) {
                return Ok(far.read(file, offset, buf)?);
            }
        }
        read_at(file, offset, buf)?;
        if let Some(over) = &of.over {
            let end = offset + buf.len() as u64;
            for (&at, chunk) in over.lock().range(..end) {
                let (from, to) = (at.max(offset), (at + chunk.len() as u64).min(end));
                if from < to {
                    buf[(from - offset) as usize..(to - offset) as usize]
                        .copy_from_slice(&chunk[(from - at) as usize..(to - at) as usize]);
                }
            }
        }
        Ok(())
    }

    fn pwrite_all(&self, file_id: usize, offset: u64, buf: &[u8]) -> anyhow::Result<()> {
        let of = self.opened_files.get(file_id).context("no such file")?;
        let g = of.file.read();
        let file = g.as_ref().context("file is None")?;
        if let Some(over) = &of.over {
            over.lock().insert(offset, buf.to_vec());
            return Ok(());
        }
        let mut waiting = of.far.lock();
        if let Some(far) = waiting.as_mut() {
            far.write(file, offset, buf)?;
            if far.is_whole() {
                *waiting = None;
            }
            return Ok(());
        }
        drop(waiting);
        Ok(write_at(file, offset, buf)?)
    }

    fn remove_file(&self, file_id: usize, filename: &Path) -> anyhow::Result<()> {
        // skoop: one that was moved away is no longer the torrent's to delete.
        if self.moved.read().contains_key(&file_id) {
            return Ok(());
        }
        let path = self.output_folder.join(filename);
        let _ = std::fs::remove_file(path_beside(&path));
        Ok(std::fs::remove_file(path)?)
    }

    fn ensure_file_length(&self, file_id: usize, len: u64) -> anyhow::Result<()> {
        let of = &self.opened_files[file_id];
        // skoop: it grows as it is written.
        if of.far.lock().is_some() {
            return Ok(());
        }
        Ok(of
            .file
            .write()
            .as_ref()
            .context("file is None")?
            .set_len(len)?)
    }

    fn take(&self) -> anyhow::Result<Box<dyn TorrentStorage>> {
        Ok(Box::new(Self {
            opened_files: self
                .opened_files
                .iter()
                .map(|f| f.take_clone())
                .collect::<anyhow::Result<Vec<_>>>()?,
            output_folder: self.output_folder.clone(),
            moved: self.moved.clone(),
        }))
    }

    fn remove_directory_if_empty(&self, path: &Path) -> anyhow::Result<()> {
        let path = self.output_folder.join(path);
        if !path.is_dir() {
            anyhow::bail!("cannot remove dir: {path:?} is not a directory")
        }
        if std::fs::read_dir(&path)?.count() == 0 {
            std::fs::remove_dir(&path).with_context(|| format!("error removing {path:?}"))
        } else {
            warn!("did not remove {path:?} as it was not empty");
            Ok(())
        }
    }

    fn init(
        &mut self,
        shared: &ManagedTorrentShared,
        metadata: &TorrentMetadata,
    ) -> anyhow::Result<()> {
        let mut files = Vec::<OpenedFile>::new();
        for file_details in metadata.file_infos.iter() {
            // skoop: one that was moved away is opened there, to read: it was whole
            // when it went, and what is under that name now may be someone's own.
            if let Some(path) = self.moved.read().get(&files.len()) {
                let f = OpenOptions::new()
                    .read(true)
                    .open(path)
                    .with_context(|| format!("error opening {path:?}, where it was moved"))?;
                files.push(OpenedFile::moved(f, path));
                continue;
            }
            let mut full_path = self.output_folder.clone();
            let relative_path = &file_details.relative_filename;
            full_path.push(relative_path);

            if file_details.attrs.padding {
                files.push(OpenedFile::new_dummy());
                continue;
            };
            std::fs::create_dir_all(full_path.parent().context("bug: no parent")?)?;
            let _ = std::fs::remove_file(path_beside(&full_path));
            let f = if shared.options.allow_overwrite {
                OpenOptions::new()
                    .create(true)
                    .truncate(false)
                    .read(true)
                    .write(true)
                    .open(&full_path)
                    .with_context(|| format!("error opening {full_path:?} in read/write mode"))?
            } else {
                // create_new does not seem to work with read(true), so calling this twice.
                OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .open(&full_path)
                    .with_context(|| {
                        format!(
                            "error creating a new file (because allow_overwrite = false) {:?}",
                            &full_path
                        )
                    })?;
                OpenOptions::new().read(true).write(true).open(&full_path)?
            };
            let end = f.metadata()?.len();
            // skoop: on the disk at once. NTFS pulled out before keeps a name that nothing
            // can open or delete, and the torrent would never start again.
            if end == 0 {
                let _ = f.sync_all();
            }
            let of = OpenedFile::new(f, &full_path);
            if file_details.len > end + NEAR && of.without_holes()? {
                *of.far.lock() = Some(Far::new(&full_path, end, file_details.len));
            }
            files.push(of);
        }

        self.opened_files = files;
        Ok(())
    }
}
