//! The integrated server: the regular `skoop` binary run as a child of the app,
//! with its own home, listening on loopback only.

use std::fs::{self, File};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};

pub struct Sidecar {
    child: Child,
    pub url: String,
    pub home: PathBuf,
}

impl Sidecar {
    pub fn start() -> Result<Self, String> {
        let home = home();
        fs::create_dir_all(&home).map_err(|e| format!("{}: {e}", home.display()))?;
        let log = File::create(home.join("daemon.log")).map_err(|e| format!("daemon.log: {e}"))?;
        let port = port(&home)?;
        let bin = binary();
        // The daemon reads every SKOOP_* variable as config and refuses unknown
        // keys, so none of ours or the shell's reach it; the e2e fakes may.
        let inherited = std::env::vars()
            .filter(|(k, _)| !k.starts_with("SKOOP_") || k.starts_with("SKOOP_E2E_"));
        let child = Command::new(&bin)
            .args(["daemon", "--attached"])
            .env_clear()
            .envs(inherited)
            .env("SKOOP_HOME", &home)
            .env("SKOOP_DAEMON__LISTEN", format!("127.0.0.1:{port}"))
            // Held open for the daemon's lifetime; when this process dies, so does the pipe, and the daemon stops.
            .stdin(Stdio::piped())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log)
            .spawn()
            .map_err(|e| format!("{}: {e} (set SKOOP_BIN to the skoop binary)", bin.display()))?;
        let mut sidecar = Sidecar {
            child,
            url: format!("http://127.0.0.1:{port}"),
            home,
        };
        sidecar.wait_healthy(Duration::from_secs(30))?;
        Ok(sidecar)
    }

    // Present only while the install has no owner; see core paths.setupCode.
    pub fn setup_code(&self) -> Option<String> {
        fs::read_to_string(self.home.join("setup.code"))
            .ok()
            .map(|s| s.trim().to_string())
    }

    fn wait_healthy(&mut self, limit: Duration) -> Result<(), String> {
        let log = self.home.join("daemon.log");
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
    // SIGTERM first so the daemon closes its database and torrent session.
    fn drop(&mut self) {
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

fn home() -> PathBuf {
    std::env::var_os("SKOOP_DESKTOP_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            dirs::data_dir()
                .unwrap_or_else(std::env::temp_dir)
                .join("skoop-desktop")
                .join("server")
        })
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
// Racy by nature: another process may take it before the daemon binds it.
fn port(home: &Path) -> Result<u16, String> {
    let file = home.join("desktop.port");
    let last = fs::read_to_string(&file)
        .ok()
        .and_then(|s| s.trim().parse::<u16>().ok());
    let free = |p: u16| {
        TcpListener::bind(("127.0.0.1", p))
            .and_then(|l| l.local_addr())
            .map(|a| a.port())
    };
    let port = last
        .and_then(|p| free(p).ok())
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
        let sidecar = Sidecar::start().unwrap();
        assert_eq!(sidecar.setup_code().map(|c| c.len()), Some(8));
        let url = sidecar.url.clone();
        drop(sidecar);
        assert!(ureq::get(format!("{url}/health")).call().is_err());
    }
}
