// skoop: exFAT refuses names with : ? * " < > | and \\, and Windows those and
// names that end in a dot or a space; a torrent may hold any of them.
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use crate::torrent_state::TorrentMetadata;

fn safe_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '|' | '?' | '*' | '/' | '\\' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    match clean.trim_end_matches(['.', ' ']) {
        "" => "_".to_owned(),
        s => s.to_owned(),
    }
}

pub(crate) fn safe_path(path: &Path) -> PathBuf {
    path.iter()
        .map(|part| safe_name(&part.to_string_lossy()))
        .collect()
}

// Names every filesystem takes for what is not in `base` yet; what is there under the
// torrent's own names, from before, keeps them. Returns the torrent's folder.
pub(crate) fn make_safe(metadata: &mut TorrentMetadata, base: &Path, sub: &Path) -> PathBuf {
    let there = |p: &Path| p.symlink_metadata().is_ok();
    let folder = if sub != Path::new("") && !there(&base.join(sub)) {
        metadata.name = metadata.name.as_deref().map(safe_name);
        base.join(safe_path(sub))
    } else {
        base.join(sub)
    };
    // These filesystems take A.mkv and a.mkv for one file too.
    let mut taken = HashSet::new();
    for (i, file) in metadata.file_infos.iter_mut().enumerate() {
        if there(&folder.join(&file.relative_filename)) {
            taken.insert(file.relative_filename.to_string_lossy().to_lowercase());
            continue;
        }
        let safe = safe_path(&file.relative_filename);
        let free = if taken.contains(&safe.to_string_lossy().to_lowercase()) {
            let name = safe.file_name().unwrap_or_default().to_string_lossy();
            safe.with_file_name(format!("{i}_{name}"))
        } else {
            safe
        };
        taken.insert(free.to_string_lossy().to_lowercase());
        file.relative_filename = free;
    }
    folder
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_keeps_what_every_filesystem_takes() {
        let safe = |s: &str| safe_path(Path::new(s)).to_string_lossy().into_owned();
        assert_eq!(safe("Halden: Who?/a*b.mkv"), "Halden_ Who_/a_b.mkv");
        assert_eq!(safe("The End.../film. "), "The End/film");
        assert_eq!(safe("..."), "_");
        assert_eq!(safe("Über (2020) [1080p].mkv"), "Über (2020) [1080p].mkv");
    }
}
