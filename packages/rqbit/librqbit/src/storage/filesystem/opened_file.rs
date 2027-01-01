use std::{
    collections::BTreeMap,
    fs::File,
    path::{Path, PathBuf},
};

use parking_lot::{Mutex, RwLock};

use super::far::{has_holes, Far};

#[derive(Debug)]
pub(crate) struct OpenedFile {
    pub file: RwLock<Option<File>>,
    // skoop: where it was opened, and what waits beside it; see Far.
    pub(super) path: PathBuf,
    pub(super) far: Mutex<Option<Far>>,
    // skoop: for a file that was moved and is only read, the chunks that came for it: of a
    // piece it shares with the next file, when it was changed since. By offset.
    pub(super) over: Option<Mutex<BTreeMap<u64, Vec<u8>>>>,
}

impl OpenedFile {
    pub fn new(f: File, path: &Path) -> Self {
        Self {
            file: RwLock::new(Some(f)),
            path: path.to_owned(),
            far: Mutex::new(None),
            over: None,
        }
    }

    pub fn moved(f: File, path: &Path) -> Self {
        Self {
            over: Some(Mutex::new(BTreeMap::new())),
            ..Self::new(f, path)
        }
    }

    pub(super) fn without_holes(&self) -> std::io::Result<bool> {
        self.file.read().as_ref().map_or(Ok(false), |f| has_holes(f).map(|h| !h))
    }

    pub fn new_dummy() -> Self {
        Self {
            file: RwLock::new(None),
            path: PathBuf::new(),
            far: Mutex::new(None),
            over: None,
        }
    }

    pub fn take(&self) -> anyhow::Result<Option<File>> {
        let mut f = self.file.write();
        Ok(f.take())
    }

    pub fn take_clone(&self) -> anyhow::Result<Self> {
        let f = self.take()?;
        Ok(Self {
            file: RwLock::new(f),
            path: self.path.clone(),
            far: Mutex::new(self.far.lock().take()),
            over: self
                .over
                .as_ref()
                .map(|o| Mutex::new(std::mem::take(&mut *o.lock()))),
        })
    }
}
