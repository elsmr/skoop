//! The integrated server: the regular `skoop` binary run as a child of the app,
//! in the app's own platform dirs, listening on loopback unless TVs on the
//! network are allowed in.

use std::fs::{self, File};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

pub struct Sidecar {
    child: Child,
    pub url: String,
    dirs: Dirs,
}

// The shell's own files (desktop.port) share the server's data dir.
pub struct Dirs {
    config: PathBuf,
    data: PathBuf,
    log: PathBuf,
    // Where a fresh library goes: <Videos>/Skoop.
    library: PathBuf,
}

impl Dirs {
    // SKOOP_DESKTOP_HOME puts the app's own dirs in one, for tests and CI.
    fn in_home(home: PathBuf, library: PathBuf) -> Self {
        Dirs {
            config: home.clone(),
            data: home.clone(),
            log: home,
            library,
        }
    }

    pub fn of(app: &AppHandle) -> Result<Self, String> {
        let path = app.path();
        // Linux has no Videos dir unless the XDG user dirs name one.
        let library = path
            .video_dir()
            .or_else(|_| path.home_dir().map(|home| home.join("Videos")))
            .map_err(|e| e.to_string())?
            .join("Skoop");
        if let Some(home) = std::env::var_os("SKOOP_DESKTOP_HOME") {
            return Ok(Dirs::in_home(home.into(), library));
        }
        Ok(Dirs {
            config: path.app_config_dir().map_err(|e| e.to_string())?,
            data: path.app_local_data_dir().map_err(|e| e.to_string())?,
            log: path.app_log_dir().map_err(|e| e.to_string())?,
            library,
        })
    }

    fn daemon_log(&self) -> PathBuf {
        self.log.join("daemon.log")
    }

    fn config_file(&self) -> PathBuf {
        self.config.join("config.toml")
    }

    pub fn configured(&self) -> bool {
        self.config_file().is_file()
    }

    // The first config.toml: the library, and downloads hidden in the data dir.
    // Written here rather than by `skoop init --yes`, which writes neither and
    // runs doctor over the network. A kind with no folder starts fresh.
    pub fn write_config(&self, movies: &[PathBuf], series: &[PathBuf]) -> Result<(), String> {
        let or_fresh = |picked: &[PathBuf], kind: &str| match picked {
            [] => vec![self.library.join(kind)],
            _ => picked.to_vec(),
        };
        let (movies, series) = (or_fresh(movies, "Movies"), or_fresh(series, "Series"));
        let roots: Vec<&PathBuf> = movies.iter().chain(&series).collect();
        if let Some(relative) = roots.iter().find(|p| !p.is_absolute()) {
            return Err(format!("{}: not an absolute path", relative.display()));
        }
        // Same rule as the daemon's: a title in an inner root would be read twice.
        let nested = roots.iter().enumerate().find_map(|(i, a)| {
            roots
                .iter()
                .enumerate()
                .find(|(j, b)| i != *j && a.starts_with(b))
                .map(|(_, b)| (a, b))
        });
        if let Some((inner, outer)) = nested {
            return Err(format!(
                "{} is inside {}: each library folder needs its own",
                inner.display(),
                outer.display()
            ));
        }
        for root in &roots {
            fs::create_dir_all(root).map_err(|e| format!("{}: {e}", root.display()))?;
        }
        // JSON strings and arrays of them are valid TOML.
        let list = |paths: &[PathBuf]| {
            serde_json::to_string(
                &paths
                    .iter()
                    .map(|p| p.to_string_lossy())
                    .collect::<Vec<_>>(),
            )
        };
        let download_dir = serde_json::to_string(&self.data.join("downloads").to_string_lossy());
        let toml = format!(
            "#:schema https://raw.githubusercontent.com/elsmr/skoop/main/schema/config.json\n\
             # Skoop configuration, written by the Skoop app; the schema above names every other key.\n\n\
             [library]\nmovies = {}\nseries = {}\n\n[clients.builtin]\ndownload_dir = {}\n",
            list(&movies).map_err(|e| e.to_string())?,
            list(&series).map_err(|e| e.to_string())?,
            download_dir.map_err(|e| e.to_string())?,
        );
        let file = self.config_file();
        fs::create_dir_all(&self.config)
            .and_then(|_| fs::write(&file, toml))
            .map_err(|e| format!("{}: {e}", file.display()))?;
        // It will hold API keys and passwords, as `skoop init`'s does.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&file, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }
}

// A folder of existing media, read the way `skoop init` guesses a library
// (packages/cli/src/init.ts guessIn): Movies and TV/Series subfolders become
// roots of their own; otherwise the folder is one, its kind from its name.
#[derive(serde::Serialize)]
pub struct Folder {
    roots: Vec<Root>,
    // On another volume than downloads, so imports copy instead of hardlink.
    copies: bool,
}

#[derive(serde::Serialize)]
pub struct Root {
    path: PathBuf,
    // "movies" | "series"
    kind: &'static str,
}

fn kind_of(name: &str) -> Option<&'static str> {
    match name.to_lowercase().as_str() {
        "movie" | "movies" => Some("movies"),
        "tv" | "tvshow" | "tvshows" | "show" | "shows" | "series" => Some("series"),
        _ => None,
    }
}

pub fn inspect(dirs: &Dirs, dir: &Path) -> Result<Folder, String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let subfolders: Vec<Root> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            kind_of(&e.file_name().to_string_lossy()).map(|kind| Root {
                path: e.path(),
                kind,
            })
        })
        .collect();
    let roots = if subfolders.is_empty() {
        let name = dir
            .file_name()
            .map(|n| n.to_string_lossy())
            .unwrap_or_default();
        vec![Root {
            path: dir.to_path_buf(),
            kind: kind_of(&name).unwrap_or("movies"),
        }]
    } else {
        subfolders
    };
    Ok(Folder {
        roots,
        copies: !same_volume(dir, &dirs.data),
    })
}

// The nearest existing ancestor stands in for a dir not created yet.
#[cfg(unix)]
fn same_volume(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let device = |p: &Path| {
        p.ancestors()
            .find_map(|p| fs::metadata(p).ok())
            .map(|m| m.dev())
    };
    device(a) == device(b)
}

#[cfg(windows)]
fn same_volume(a: &Path, b: &Path) -> bool {
    let drive = |p: &Path| {
        p.components()
            .next()
            .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
    };
    drive(a) == drive(b)
}

// The Skoop servers announcing themselves on the network, as `skoop servers
// --json` lists them, but for this app's own.
pub fn servers(dirs: &Dirs) -> Result<Vec<serde_json::Value>, String> {
    let own = fs::read_to_string(dirs.data.join("server.id")).unwrap_or_default();
    let out = Command::new(binary())
        .args(["servers", "--json", "--timeout", "2"])
        .env_clear()
        .envs(inherited())
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("skoop servers: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "skoop servers: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let found: Vec<serde_json::Value> =
        serde_json::from_slice(&out.stdout).map_err(|e| format!("skoop servers: {e}"))?;
    Ok(found
        .into_iter()
        .filter(|s| s["id"].as_str().is_none_or(|id| id != own.trim()))
        .collect())
}

// The daemon reads every SKOOP_* variable as config and refuses unknown
// keys, so none of ours or the shell's reach it; the e2e fakes may.
fn inherited() -> impl Iterator<Item = (String, String)> {
    std::env::vars().filter(|(k, _)| !k.starts_with("SKOOP_") || k.starts_with("SKOOP_E2E_"))
}

// The shell's own choices, beside desktop.port.
#[derive(Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Settings {
    // Listen on every interface, so TVs and other devices find the server.
    pub lan: bool,
    pub told_still_running: bool,
}

impl Settings {
    fn file(dirs: &Dirs) -> PathBuf {
        dirs.data.join("desktop.json")
    }

    pub fn load(dirs: &Dirs) -> Self {
        fs::read(Settings::file(dirs))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, dirs: &Dirs) -> Result<(), String> {
        let json = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        fs::create_dir_all(&dirs.data)
            .and_then(|_| fs::write(Settings::file(dirs), json))
            .map_err(|e| format!("desktop.json: {e}"))
    }
}

impl Sidecar {
    pub fn start(dirs: Dirs) -> Result<Self, String> {
        for dir in [&dirs.config, &dirs.data, &dirs.log] {
            fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        }
        downloads(&dirs.data)?;
        if !dirs.configured() {
            dirs.write_config(&[], &[])?;
        }
        let log = File::create(dirs.daemon_log()).map_err(|e| format!("daemon.log: {e}"))?;
        let host = if Settings::load(&dirs).lan {
            "0.0.0.0"
        } else {
            "127.0.0.1"
        };
        let port = port(&dirs.data, host)?;
        let bin = binary();
        let child = Command::new(&bin)
            .args(["daemon", "--attached"])
            .env_clear()
            .envs(inherited())
            .envs(path().map(|p| ("PATH", p)))
            .env("SKOOP_CONFIG_DIR", &dirs.config)
            .env("SKOOP_DATA_DIR", &dirs.data)
            .env("SKOOP_DAEMON__LISTEN", format!("{host}:{port}"))
            // Held open for the daemon's lifetime; when this process dies, so does the pipe, and the daemon stops.
            .stdin(Stdio::piped())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log)
            .spawn()
            .map_err(|e| format!("{}: {e} (set SKOOP_BIN to the skoop binary)", bin.display()))?;
        let mut sidecar = Sidecar {
            child,
            url: format!("http://127.0.0.1:{port}"),
            dirs,
        };
        sidecar.wait_healthy(Duration::from_secs(30))?;
        Ok(sidecar)
    }

    // Present only while the install has no owner; see core paths.setupCode.
    pub fn setup_code(&self) -> Option<String> {
        fs::read_to_string(self.dirs.data.join("setup.code"))
            .ok()
            .map(|s| s.trim().to_string())
    }

    fn wait_healthy(&mut self, limit: Duration) -> Result<(), String> {
        let log = self.dirs.daemon_log();
        let started = Instant::now();
        while started.elapsed() < limit {
            if let Ok(Some(status)) = self.child.try_wait() {
                return Err(format!("daemon exited ({status}); see {}", log.display()));
            }
            if ureq::get(format!("{}/health", self.url)).call().is_ok() {
                return Ok(());
            }
            sleep(Duration::from_millis(200));
        }
        Err(format!(
            "daemon did not answer in {limit:?}; see {}",
            log.display()
        ))
    }
}

impl Drop for Sidecar {
    // Asked to stop first, by EOF on its stdin (it is --attached) and on Unix
    // SIGTERM, so the daemon closes its database and torrent session.
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        #[cfg(unix)]
        unsafe {
            libc::kill(self.child.id() as i32, libc::SIGTERM);
        }
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            sleep(Duration::from_millis(100));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

// Downloads are the engine's working files, not the library: hidden in the
// data dir, and kept out of Time Machine, which would back up every partial.
fn downloads(data: &Path) -> Result<PathBuf, String> {
    let dir = data.join("downloads");
    if dir.is_dir() {
        return Ok(dir);
    }
    fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    // Best-effort: a backup of partial downloads is a waste, not a failure.
    // In the background, as tmutil can take seconds.
    #[cfg(target_os = "macos")]
    {
        let dir = dir.clone();
        std::thread::spawn(move || {
            Command::new("tmutil")
                .arg("addexclusion")
                .arg(dir)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
        });
    }
    Ok(dir)
}

// The bundles put ffmpeg and ffprobe beside the app; the daemon looks for them on PATH.
fn path() -> Option<std::ffi::OsString> {
    let dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let rest = std::env::var_os("PATH").unwrap_or_default();
    std::env::join_paths(std::iter::once(dir).chain(std::env::split_paths(&rest))).ok()
}

// $SKOOP_BIN, else bundled beside this executable, else whatever is on PATH.
fn binary() -> PathBuf {
    let name = if cfg!(windows) { "skoop.exe" } else { "skoop" };
    std::env::var_os("SKOOP_BIN")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            std::env::current_exe()
                .ok()
                .and_then(|exe| exe.parent().map(|dir| dir.join(name)))
                .filter(|p| p.is_file())
                .unwrap_or_else(|| PathBuf::from(name))
        })
}

// The same port every launch when it is free: the server's address is the
// token issuer and the keychain account, so a new one means signing in again.
// Otherwise the first free of 5700, 5710 … 5790, Skoop's usual port, before
// any port at all. Racy by nature: another process may take it
// before the daemon binds it.
fn port(home: &Path, host: &str) -> Result<u16, String> {
    let file = home.join("desktop.port");
    let last = fs::read_to_string(&file)
        .ok()
        .and_then(|s| s.trim().parse::<u16>().ok());
    let free = |p: u16| {
        TcpListener::bind((host, p))
            .and_then(|l| l.local_addr())
            .map(|a| a.port())
    };
    let port = last
        .into_iter()
        .chain((5700..=5790).step_by(10))
        .find_map(|p| free(p).ok())
        .map_or_else(|| free(0).map_err(|e| format!("no free port: {e}")), Ok)?;
    let _ = fs::write(&file, port.to_string());
    Ok(port)
}

// SKOOP_BIN=<built skoop> SKOOP_DESKTOP_HOME=$(mktemp -d) cargo test -- --ignored
#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("skoop-desktop-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_folder_with_movies_and_tv_subfolders_is_two_roots_and_others_go_by_name() {
        let home = temp("inspect");
        let dirs = Dirs::in_home(home.join("app"), home.join("Videos"));
        for dir in ["media/Movies", "media/TV", "media/Other", "Series", "Films"] {
            fs::create_dir_all(home.join(dir)).unwrap();
        }
        let kinds = |dir: &str| {
            let folder = inspect(&dirs, &home.join(dir)).unwrap();
            assert!(!folder.copies);
            let mut roots: Vec<_> = folder.roots.into_iter().map(|r| (r.path, r.kind)).collect();
            roots.sort();
            roots
        };
        assert_eq!(
            kinds("media"),
            [
                (home.join("media/Movies"), "movies"),
                (home.join("media/TV"), "series")
            ]
        );
        assert_eq!(kinds("Series"), [(home.join("Series"), "series")]);
        assert_eq!(kinds("Films"), [(home.join("Films"), "movies")]);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn the_first_config_starts_a_missing_kind_fresh_and_refuses_nested_roots() {
        let home = temp("config");
        let dirs = Dirs::in_home(home.join("app"), home.join("Videos/Skoop"));
        let nested = dirs.write_config(&[home.join("Videos")], &[]);
        assert!(nested.is_err_and(|e| e.contains("is inside")));
        assert!(!dirs.configured());
        dirs.write_config(&[home.join("Films")], &[]).unwrap();
        let toml = fs::read_to_string(dirs.config_file()).unwrap();
        let json = |path: &str| serde_json::json!(home.join(path));
        assert!(toml.contains(&format!("movies = [{}]", json("Films"))));
        assert!(toml.contains(&format!("series = [{}]", json("Videos/Skoop/Series"))));
        assert!(toml.contains(&format!("download_dir = {}", json("app/downloads"))));
        assert!(home.join("Videos/Skoop/Series").is_dir());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    #[ignore]
    fn starts_an_unclaimed_daemon_and_stops_it_on_drop() {
        let home = PathBuf::from(std::env::var_os("SKOOP_DESKTOP_HOME").unwrap());
        let sidecar = Sidecar::start(Dirs::in_home(home.clone(), home.join("Videos"))).unwrap();
        assert_eq!(sidecar.setup_code().map(|c| c.len()), Some(8));
        let url = sidecar.url.clone();
        drop(sidecar);
        assert!(ureq::get(format!("{url}/health")).call().is_err());
    }
}
