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
}

impl Dirs {
    // SKOOP_DESKTOP_HOME puts everything in one dir, for tests and CI.
    fn home() -> Option<Self> {
        std::env::var_os("SKOOP_DESKTOP_HOME").map(|home| {
            let home = PathBuf::from(home);
            Dirs {
                config: home.clone(),
                data: home.clone(),
                log: home,
            }
        })
    }

    pub fn of(app: &AppHandle) -> Result<Self, String> {
        if let Some(dirs) = Dirs::home() {
            return Ok(dirs);
        }
        let path = app.path();
        Ok(Dirs {
            config: path.app_config_dir().map_err(|e| e.to_string())?,
            data: path.app_local_data_dir().map_err(|e| e.to_string())?,
            log: path.app_log_dir().map_err(|e| e.to_string())?,
        })
    }

    fn daemon_log(&self) -> PathBuf {
        self.log.join("daemon.log")
    }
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
        let downloads = downloads(&dirs.data)?;
        let log = File::create(dirs.daemon_log()).map_err(|e| format!("daemon.log: {e}"))?;
        let host = if Settings::load(&dirs).lan {
            "0.0.0.0"
        } else {
            "127.0.0.1"
        };
        let port = port(&dirs.data, host)?;
        let bin = binary();
        // The daemon reads every SKOOP_* variable as config and refuses unknown
        // keys, so none of ours or the shell's reach it; the e2e fakes may.
        let inherited = std::env::vars()
            .filter(|(k, _)| !k.starts_with("SKOOP_") || k.starts_with("SKOOP_E2E_"));
        let child = Command::new(&bin)
            .args(["daemon", "--attached"])
            .env_clear()
            .envs(inherited)
            .env("SKOOP_CONFIG_DIR", &dirs.config)
            .env("SKOOP_DATA_DIR", &dirs.data)
            .env("SKOOP_CLIENTS__BUILTIN__DOWNLOAD_DIR", &downloads)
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

    #[test]
    #[ignore]
    fn starts_an_unclaimed_daemon_and_stops_it_on_drop() {
        let sidecar = Sidecar::start(Dirs::home().unwrap()).unwrap();
        assert_eq!(sidecar.setup_code().map(|c| c.len()), Some(8));
        let url = sidecar.url.clone();
        drop(sidecar);
        assert!(ureq::get(format!("{url}/health")).call().is_err());
    }
}
