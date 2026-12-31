//! The integrated server: the regular `skoop` binary run as a child of the app,
//! in the app's own platform dirs, listening on every interface so that TVs on the
//! network find it. Until it has an owner, only its setup code makes one.

use std::fs::{self, File};
use std::io::{ErrorKind, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::Mutex;
use std::thread::sleep;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use url::{Host, Url};

// The daemon's exit code when its listen address is in use: EXIT.taken in
// packages/cli/src/main.ts.
const TAKEN: i32 = 4;

const LOGS_KEPT: usize = 5;

pub struct Sidecar {
    child: Child,
    pub url: String,
    dirs: Dirs,
}

// The shell's own files (desktop.port) share the server's data dir.
#[derive(Clone)]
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

    pub fn logs(&self) -> &Path {
        &self.log
    }

    fn daemon_log(&self) -> PathBuf {
        self.log.join("daemon.log")
    }

    // An empty `<name>.log`, with those before it kept as `<name>.1.log` and up.
    pub fn new_log(&self, name: &str) -> Result<File, String> {
        let file = |n: usize| match n {
            0 => self.log.join(format!("{name}.log")),
            n => self.log.join(format!("{name}.{n}.log")),
        };
        fs::create_dir_all(&self.log).map_err(|e| format!("{}: {e}", self.log.display()))?;
        for n in (0..LOGS_KEPT).rev() {
            if let Err(e) = retried(|| fs::rename(file(n), file(n + 1)))
                && e.kind() != ErrorKind::NotFound
            {
                eprintln!("{}: {e}", file(n).display());
            }
        }
        // Added to when it could not be moved away.
        retried(|| {
            let mut log = File::options()
                .write(true)
                .create(true)
                .truncate(false)
                .open(file(0))?;
            log.seek(SeekFrom::End(0))?;
            Ok(log)
        })
        .map_err(|e| format!("{}: {e}", file(0).display()))
    }

    // Where Start fresh puts the library: <Videos>/Skoop/{Movies,Series}.
    pub fn fresh_library(&self) -> (PathBuf, PathBuf) {
        (self.library.join("Movies"), self.library.join("Series"))
    }

    // The first config.toml holds only the download dir, hidden in the data
    // dir; with no [library] the web app sets the roots and can change them.
    // Written here rather than by `skoop init --yes`, which writes a library
    // and runs doctor over the network.
    fn write_config(&self) -> Result<(), String> {
        let file = self.config.join("config.toml");
        if file.is_file() {
            return Ok(());
        }
        // A JSON string is a valid TOML string.
        let download_dir = serde_json::to_string(&self.data.join("downloads").to_string_lossy())
            .map_err(|e| e.to_string())?;
        let toml = format!(
            "#:schema https://raw.githubusercontent.com/elsmr/skoop/main/schema/config.json\n\
             # Skoop configuration, written by the Skoop app; the schema above names every other key.\n\n\
             [clients.builtin]\ndownload_dir = {download_dir}\n"
        );
        replace(&file, toml.as_bytes())?;
        // It will hold API keys and passwords, as `skoop init`'s does.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Err(e) = fs::set_permissions(&file, fs::Permissions::from_mode(0o600)) {
                eprintln!("{}: {e}", file.display());
            }
        }
        Ok(())
    }
}

// Windows refuses a file for the moment that a virus scanner or a backup has it.
fn retried<T>(ask: impl Fn() -> std::io::Result<T>) -> std::io::Result<T> {
    // Access denied, a sharing violation and a lock violation.
    let held = |e: &std::io::Error| {
        e.kind() == ErrorKind::ResourceBusy
            || cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33))
    };
    for _ in 0..10 {
        match ask() {
            Err(e) if held(&e) => sleep(Duration::from_millis(50)),
            answer => return answer,
        }
    }
    ask()
}

// Nothing when there is none.
fn read(file: &Path) -> Option<String> {
    retried(|| fs::read_to_string(file))
        .inspect_err(|e| {
            if e.kind() != ErrorKind::NotFound {
                eprintln!("{}: {e}", file.display());
            }
        })
        .ok()
}

// Renamed into place, so that a crash halfway leaves the file as it was.
fn replace(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let new = file.with_added_extension("new");
    retried(|| {
        let mut writing = File::create(&new)?;
        writing.write_all(bytes)?;
        writing.sync_all()
    })
    .and_then(|_| retried(|| fs::rename(&new, file)))
    .map_err(|e| format!("{}: {e}", file.display()))
}

// A folder of existing media, read the way `skoop init` guesses a library
// (packages/cli/src/init.ts guessIn): Movies and TV/Series subfolders become
// roots of their own; otherwise the folder is one, its kind from its name.
#[derive(serde::Serialize)]
pub struct Root {
    path: PathBuf,
    // "movies" | "series"
    kind: &'static str,
    // On another volume than downloads, so imports copy instead of hardlink.
    copies: bool,
}

fn kind_of(name: &str) -> Option<&'static str> {
    match name.to_lowercase().as_str() {
        "movie" | "movies" => Some("movies"),
        "tv" | "tvshow" | "tvshows" | "show" | "shows" | "series" => Some("series"),
        _ => None,
    }
}

pub fn inspect(dirs: &Dirs, dir: &Path) -> Result<Vec<Root>, String> {
    let copies = !same_volume(dir, &dirs.data);
    let entries = fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let subfolders: Vec<Root> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            kind_of(&e.file_name().to_string_lossy()).map(|kind| Root {
                path: e.path(),
                kind,
                copies,
            })
        })
        .collect();
    if !subfolders.is_empty() {
        return Ok(subfolders);
    }
    let name = dir
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();
    Ok(vec![Root {
        path: dir.to_path_buf(),
        kind: kind_of(&name).unwrap_or("movies"),
        copies,
    }])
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
    let own = read(&dirs.data.join("server.id")).unwrap_or_default();
    Ok(announced()?
        .into_iter()
        .filter(|s| s["id"].as_str().is_none_or(|id| id != own.trim()))
        .collect())
}

#[cfg(not(windows))]
fn announced() -> Result<Vec<serde_json::Value>, String> {
    let out = skoop(&binary())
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
    serde_json::from_slice(&out.stdout).map_err(|e| format!("skoop servers: {e}"))
}

#[cfg(windows)]
use dnssd::announced;

// Windows browses for us: its DNS client holds the mDNS port and the firewall
// rule for it. `skoop servers` would open the port itself, and get no answers
// until the user has let it through the firewall.
#[cfg(windows)]
mod dnssd {
    use std::collections::HashMap;
    use std::collections::hash_map::Entry;
    use std::ffi::c_void;
    use std::net::Ipv4Addr;
    use std::sync::mpsc::{Sender, channel};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::DNS_REQUEST_PENDING;
    use windows_sys::Win32::NetworkManagement::Dns::*;
    use windows_sys::core::PCWSTR;

    enum Event {
        Seen(String),
        Resolved(serde_json::Value),
        Failed(String),
    }

    // What a callback is given. Leaked, some bytes a search: Windows may call
    // back after a cancel.
    struct Context {
        events: Sender<Event>,
        // The one being resolved; empty for the browse.
        instance: String,
    }

    impl Context {
        fn leak(events: &Sender<Event>, instance: &str) -> *mut c_void {
            Box::into_raw(Box::new(Context {
                events: events.clone(),
                instance: instance.to_string(),
            })) as *mut c_void
        }
    }

    pub fn announced() -> Result<Vec<serde_json::Value>, String> {
        let (tx, events) = channel();
        let service = wide("_skoop._tcp.local");
        let request = DNS_SERVICE_BROWSE_REQUEST {
            Version: DNS_QUERY_REQUEST_VERSION1,
            // Every interface.
            InterfaceIndex: 0,
            QueryName: service.as_ptr(),
            Anonymous: DNS_SERVICE_BROWSE_REQUEST_0 {
                pBrowseCallback: Some(on_browse),
            },
            pQueryContext: Context::leak(&tx, ""),
        };
        let mut cancel = DNS_SERVICE_CANCEL::default();
        let status = unsafe { DnsServiceBrowse(&request, &mut cancel) };
        if status != DNS_REQUEST_PENDING {
            return Err(format!(
                "looking for servers: {}",
                std::io::Error::from_raw_os_error(status)
            ));
        }
        let deadline = Instant::now() + Duration::from_secs(3);
        let mut resolving = HashMap::new();
        let mut found = HashMap::new();
        while let Ok(event) =
            events.recv_timeout(deadline.saturating_duration_since(Instant::now()))
        {
            match event {
                Event::Seen(instance) => {
                    if let Entry::Vacant(new) = resolving.entry(instance) {
                        match resolve(new.key(), &tx) {
                            Ok(cancel) => {
                                new.insert(cancel);
                            }
                            Err(e) => eprintln!("resolving {}: {e}", new.key()),
                        }
                    }
                }
                Event::Failed(instance) => drop(resolving.remove(&instance)),
                Event::Resolved(server) => {
                    found.insert(
                        server["id"].to_string() + &server["host"].to_string(),
                        server,
                    );
                }
            }
        }
        unsafe { DnsServiceBrowseCancel(&cancel) };
        for cancel in resolving.values() {
            unsafe { DnsServiceResolveCancel(&**cancel) };
        }
        Ok(found.into_values().collect())
    }

    // Calls back for each result until it is cancelled or fails.
    fn resolve(
        instance: &str,
        tx: &Sender<Event>,
    ) -> Result<Box<DNS_SERVICE_CANCEL>, std::io::Error> {
        let mut name = wide(instance);
        let request = DNS_SERVICE_RESOLVE_REQUEST {
            Version: DNS_QUERY_REQUEST_VERSION1,
            InterfaceIndex: 0,
            QueryName: name.as_mut_ptr(),
            pResolveCompletionCallback: Some(on_resolve),
            pQueryContext: Context::leak(tx, instance),
        };
        let mut cancel = Box::new(DNS_SERVICE_CANCEL::default());
        match unsafe { DnsServiceResolve(&request, &mut *cancel) } {
            DNS_REQUEST_PENDING => Ok(cancel),
            status => Err(std::io::Error::from_raw_os_error(status)),
        }
    }

    unsafe extern "system" fn on_browse(
        _: u32,
        context: *const c_void,
        records: *const DNS_RECORDW,
    ) {
        let context = unsafe { &*(context as *const Context) };
        let mut next = records;
        while let Some(record) = unsafe { next.as_ref() } {
            // A TTL of 0 is a server saying goodbye.
            if record.wType == DNS_TYPE_PTR && record.dwTtl > 0 {
                let instance = unsafe { text(record.Data.PTR.pNameHost) };
                if instance.to_lowercase().ends_with("._skoop._tcp.local") {
                    let _ = context.events.send(Event::Seen(instance));
                }
            }
            next = record.pNext;
        }
        if !records.is_null() {
            unsafe { DnsFree(records as *const c_void, DnsFreeRecordList) };
        }
    }

    unsafe extern "system" fn on_resolve(
        _: u32,
        context: *const c_void,
        instance: *const DNS_SERVICE_INSTANCE,
    ) {
        let context = unsafe { &*(context as *const Context) };
        let Some(i) = (unsafe { instance.as_ref() }) else {
            let _ = context.events.send(Event::Failed(context.instance.clone()));
            return;
        };
        if let Some(ip) = unsafe { i.ip4Address.as_ref() } {
            let txt: HashMap<String, String> = (0..i.dwPropertyCount as usize)
                .map(|n| unsafe { (text(*i.keys.add(n)), text(*i.values.add(n))) })
                .collect();
            let _ = context.events.send(Event::Resolved(super::server(
                &unsafe { text(i.pszInstanceName) },
                &unsafe { text(i.pszHostName) },
                // In network order, so its bytes in memory are the address's.
                Ipv4Addr::from(ip.to_ne_bytes()),
                i.wPort,
                &txt,
            )));
        }
        unsafe { DnsServiceFreeInstance(instance) };
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }

    unsafe fn text(s: PCWSTR) -> String {
        if s.is_null() {
            return String::new();
        }
        let len = (0..).take_while(|n| unsafe { *s.add(*n) } != 0).count();
        String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(s, len) })
    }
}

// An advert read back as `skoop servers --json` prints it: skoopServer in
// packages/api/src/cast.ts.
#[cfg(any(windows, test))]
fn server(
    instance: &str,
    host: &str,
    address: Ipv4Addr,
    port: u16,
    txt: &std::collections::HashMap<String, String>,
) -> serde_json::Value {
    let of = |key: &str| txt.get(key).filter(|v| !v.is_empty());
    let mut server = serde_json::json!({
        "name": of("name").map_or(instance.split('.').next().unwrap_or(instance), String::as_str),
        "host": host,
        "address": address,
        "port": port,
    });
    for key in ["id", "version", "url"] {
        if let Some(value) = of(key) {
            server[key] = value.as_str().into();
        }
    }
    if let Some(api) = of("api").and_then(|v| v.parse::<u32>().ok()) {
        server["api"] = api.into();
    }
    server
}

// The daemon reads every SKOOP_* variable as config and refuses unknown
// keys, so none of ours or the shell's reach it; the e2e fakes may.
fn inherited() -> impl Iterator<Item = (String, String)> {
    std::env::vars().filter(|(k, _)| !k.starts_with("SKOOP_") || k.starts_with("SKOOP_E2E_"))
}

// What Settings and the connect page call the built-in server, beside the
// addresses of the others.
pub const BUILTIN: &str = "this-computer";

// A server the window was connected to before.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Known {
    name: String,
    // Its origin.
    pub url: String,
}

// The shell's own choices, beside desktop.port.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Settings {
    pub told_still_running: bool,
    // The built-in server runs whenever the app does, whichever one the window shows.
    pub builtin: bool,
    pub servers: Vec<Known>,
    // The one the window shows, or showed last: BUILTIN or a url of `servers`.
    pub current: Option<String>,
}

impl Settings {
    fn file(dirs: &Dirs) -> PathBuf {
        dirs.data.join("desktop.json")
    }

    pub fn load(dirs: &Dirs) -> Self {
        let bytes = match retried(|| fs::read(Settings::file(dirs))) {
            Ok(bytes) => bytes,
            Err(e) => {
                if e.kind() != ErrorKind::NotFound {
                    eprintln!("desktop.json: {e}");
                }
                return Settings::default();
            }
        };
        serde_json::from_slice(&bytes).unwrap_or_else(|e| {
            eprintln!("desktop.json: {e}");
            Settings::default()
        })
    }

    // One at a time, as the tray and the pages each change their own part.
    pub fn change(dirs: &Dirs, to: impl FnOnce(Self) -> Self) -> Result<(), String> {
        static ONE: Mutex<()> = Mutex::new(());
        let _one = ONE.lock().map_err(|e| e.to_string())?;
        // Not over a file that is there and could not be read.
        if let Err(e) = retried(|| fs::read(Settings::file(dirs)))
            && e.kind() != ErrorKind::NotFound
        {
            return Err(format!("desktop.json: {e}"));
        }
        let json =
            serde_json::to_vec_pretty(&to(Settings::load(dirs))).map_err(|e| e.to_string())?;
        fs::create_dir_all(&dirs.data).map_err(|e| format!("{}: {e}", dirs.data.display()))?;
        replace(&Settings::file(dirs), &json)
    }

    // `asked` is the address it was known by until now, which may redirect to
    // `url`. Without a name it keeps the one it has.
    pub fn with_server(self, asked: &str, url: &str, name: Option<&str>) -> Self {
        let before = self
            .servers
            .iter()
            .position(|s| s.url == url)
            .or_else(|| self.servers.iter().position(|s| s.url == asked));
        let known = Known {
            name: name
                .and_then(readable)
                .or_else(|| before.map(|at| self.servers[at].name.clone()))
                .unwrap_or_else(|| name_in(url)),
            url: url.to_string(),
        };
        let at = before.unwrap_or(self.servers.len());
        let kept = |s: &&Known| s.url != url && s.url != asked;
        let (above, below) = self.servers.split_at(at);
        Settings {
            servers: above
                .iter()
                .filter(kept)
                .chain([&known])
                .chain(below.iter().filter(kept))
                .cloned()
                .collect(),
            ..self
        }
    }

    pub fn without(self, server: &str) -> Self {
        Settings {
            servers: self
                .servers
                .into_iter()
                .filter(|s| s.url != server)
                .collect(),
            current: self.current.filter(|c| c != server),
            ..self
        }
    }
}

// The name comes from whoever announces it on the network. Marks that turn the
// direction of text would turn the address beside it too.
fn readable(name: &str) -> Option<String> {
    let turns = |c| matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
    let name: String = name
        .chars()
        .filter(|c| !c.is_control() && !turns(*c))
        .take(64)
        .collect();
    Some(name.trim().to_string()).filter(|n| !n.is_empty())
}

// `media` for https://media.example.com, and an IP address in full.
fn name_in(url: &str) -> String {
    let url = Url::parse(url).ok();
    match url.as_ref().and_then(Url::host) {
        Some(Host::Domain(d)) => d.split('.').next().unwrap_or(d).to_string(),
        Some(ip) => ip.to_string(),
        None => String::new(),
    }
}

impl Sidecar {
    pub fn start(dirs: Dirs) -> Result<Self, String> {
        for dir in [&dirs.config, &dirs.data] {
            fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        }
        downloads(&dirs.data)?;
        dirs.write_config()?;
        let log = dirs
            .new_log("daemon")
            .inspect_err(|e| eprintln!("the server runs without a log: {e}"))
            .ok();
        let host = Ipv4Addr::UNSPECIFIED;
        let remembered = dirs.data.join("desktop.port");
        let last = read(&remembered).and_then(|s| s.trim().parse().ok());
        for port in ports(last).filter_map(|p| free(host, p)) {
            // Past what was added when the one before ended.
            if let Some(Err(e)) = log.as_ref().map(|mut log| log.seek(SeekFrom::End(0))) {
                eprintln!("daemon.log: {e}");
            }
            let mut sidecar = Sidecar {
                child: spawn(&dirs, host, port, log.as_ref())?,
                url: format!("http://127.0.0.1:{port}"),
                dirs: dirs.clone(),
            };
            if sidecar.wait_healthy(Duration::from_secs(30))? {
                if let Err(e) = replace(&remembered, port.to_string().as_bytes()) {
                    eprintln!("{e}");
                }
                return Ok(sidecar);
            }
        }
        Err(format!(
            "every port tried is taken; see {}",
            dirs.daemon_log().display()
        ))
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    // Present only while the install has no owner; see core paths.setupCode.
    pub fn setup_code(&self) -> Option<String> {
        read(&self.dirs.data.join("setup.code")).map(|s| s.trim().to_string())
    }

    // False when the port turned out to be another server's: the daemon says so
    // by its exit code, or something else answers there.
    fn wait_healthy(&mut self, limit: Duration) -> Result<bool, String> {
        let started = Instant::now();
        while started.elapsed() < limit {
            match self.child.try_wait() {
                Ok(Some(status)) if status.code() == Some(TAKEN) => return Ok(false),
                Ok(Some(status)) => {
                    let log = self.dirs.daemon_log();
                    return Err(format!("daemon exited ({status}); see {}", log.display()));
                }
                _ => {}
            }
            let health = ureq::get(format!("{}/health", self.url))
                .config()
                .timeout_global(Some(Duration::from_secs(5)))
                .build()
                .call()
                .and_then(|mut r| r.body_mut().read_to_string());
            if let Ok(health) = health {
                return Ok(answers_as(&health, self.child.id()));
            }
            sleep(Duration::from_millis(200));
        }
        Err(format!(
            "daemon did not answer in {limit:?}; see {}",
            self.dirs.daemon_log().display()
        ))
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        let by_itself = !self.running();
        let status = self
            .stop()
            .map_or_else(|e| e.to_string(), |status| status.to_string());
        let how = if by_itself {
            "ended by itself"
        } else {
            "stopped"
        };
        let line = format!("skoop-desktop: the server {how} ({status})");
        eprintln!("{line}");
        let log = || File::options().append(true).open(self.dirs.daemon_log());
        if let Err(e) = retried(log).and_then(|mut log| writeln!(log, "{line}")) {
            eprintln!("daemon.log: {e}");
        }
    }
}

impl Sidecar {
    // Asked to stop first, by EOF on its stdin (it is --attached) and on Unix
    // SIGTERM, so the daemon closes its database and torrent session.
    fn stop(&mut self) -> std::io::Result<ExitStatus> {
        // Once reaped, its pid may be another process's.
        if let Some(status) = self.child.try_wait()? {
            return Ok(status);
        }
        drop(self.child.stdin.take());
        #[cfg(unix)]
        unsafe {
            libc::kill(self.child.id() as i32, libc::SIGTERM);
        }
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if let Some(status) = self.child.try_wait()? {
                return Ok(status);
            }
            sleep(Duration::from_millis(100));
        }
        let _ = self.child.kill();
        self.child.wait()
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

// skoop is a console program: as a child of this GUI app on Windows it would
// open a console window of its own. Its stdio redirects still apply.
fn skoop(bin: &Path) -> Command {
    let cmd = Command::new(bin);
    #[cfg(windows)]
    let cmd = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = cmd;
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd
    };
    cmd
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

fn spawn(dirs: &Dirs, host: Ipv4Addr, port: u16, log: Option<&File>) -> Result<Child, String> {
    let output = || {
        log.and_then(|log| log.try_clone().ok())
            .map_or_else(Stdio::null, Stdio::from)
    };
    let bin = binary();
    skoop(&bin)
        .args(["daemon", "--attached"])
        .env_clear()
        .envs(inherited())
        .envs(path().map(|p| ("PATH", p)))
        .env("SKOOP_CONFIG_DIR", &dirs.config)
        .env("SKOOP_DATA_DIR", &dirs.data)
        .env("SKOOP_DAEMON__LISTEN", format!("{host}:{port}"))
        // Held open for the daemon's lifetime; when this process dies, so does the pipe, and the daemon stops.
        .stdin(Stdio::piped())
        .stdout(output())
        .stderr(output())
        .spawn()
        .map_err(|e| format!("{}: {e} (set SKOOP_BIN to the skoop binary)", bin.display()))
}

// Another Skoop on the port answers /health just as well; only the pid tells.
fn answers_as(health: &str, pid: u32) -> bool {
    serde_json::from_str::<serde_json::Value>(health).is_ok_and(|h| h["pid"] == pid)
}

// The same port every launch when it is free: the server's address is the
// token issuer and the keychain account, so a new one means signing in again.
// Otherwise the first free of 5700, 5710 … 5790, Skoop's usual port, before
// any port at all (0).
fn ports(last: Option<u16>) -> impl Iterator<Item = u16> {
    last.into_iter()
        .chain((5700..=5790).step_by(10).filter(move |p| Some(*p) != last))
        .chain([0])
}

// Free when nothing accepts on loopback and the daemon's own address binds.
// std's bind sets SO_REUSEADDR on Unix, needed because our own port otherwise
// stays taken for a minute after a restart (TIME_WAIT). macOS then allows
// 0.0.0.0 beside another process's 127.0.0.1, which the connect catches. A
// listener on one LAN address only, or one that came since, passes; start()
// checks the pid and tries the next port.
fn free(host: Ipv4Addr, port: u16) -> Option<u16> {
    // Windows retries a refused loopback connection for seconds.
    let limit = Duration::from_millis(200);
    if port != 0 && TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), limit).is_ok() {
        return None;
    }
    let listener = TcpListener::bind((host, port)).ok()?;
    listener.local_addr().ok().map(|a| a.port())
}

// SKOOP_BIN=<built skoop> SKOOP_DESKTOP_HOME=$(mktemp -d) cargo test -- --ignored
// With --include-ignored also --test-threads=1: a daemon being forked holds the
// other tests' sockets for some milliseconds.
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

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
            let found = inspect(&dirs, &home.join(dir)).unwrap();
            assert!(found.iter().all(|r| !r.copies));
            let mut roots: Vec<_> = found.into_iter().map(|r| (r.path, r.kind)).collect();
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
    fn a_port_another_process_listens_on_is_taken_whichever_address_either_uses() {
        for theirs in [Ipv4Addr::LOCALHOST, Ipv4Addr::UNSPECIFIED] {
            let listener = TcpListener::bind((theirs, 0)).unwrap();
            let port = listener.local_addr().unwrap().port();
            for ours in [Ipv4Addr::LOCALHOST, Ipv4Addr::UNSPECIFIED] {
                assert_eq!(free(ours, port), None, "{theirs} against {ours}");
            }
        }
    }

    #[test]
    fn the_port_of_a_server_that_just_closed_its_connections_is_free() {
        for host in [Ipv4Addr::LOCALHOST, Ipv4Addr::UNSPECIFIED] {
            let listener = TcpListener::bind((host, 0)).unwrap();
            let port = listener.local_addr().unwrap().port();
            let mut client = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
            drop(listener.accept().unwrap());
            assert_eq!(client.read(&mut [0]).unwrap(), 0);
            drop((client, listener));
            assert_eq!(free(host, port), Some(port));
        }
    }

    #[test]
    fn ports_start_at_the_remembered_one_and_try_none_twice() {
        assert_eq!(ports(None).take(2).collect::<Vec<_>>(), [5700, 5710]);
        assert_eq!(
            ports(Some(5710)).take(3).collect::<Vec<_>>(),
            [5710, 5700, 5720]
        );
        assert_eq!(ports(Some(5710)).last(), Some(0));
    }

    #[test]
    fn only_the_pid_of_the_child_makes_the_server_ours() {
        assert!(answers_as(r#"{"pid":42,"hooks":0}"#, 42));
        for other in [r#"{"pid":1}"#, r#"{"ok":true}"#, "<html>", ""] {
            assert!(!answers_as(other, 42), "{other}");
        }
    }

    #[test]
    fn a_server_windows_found_reads_as_skoop_servers_prints_it() {
        let txt = |pairs: &[(&str, &str)]| {
            pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect()
        };
        let address = Ipv4Addr::new(192, 168, 1, 7);
        let (instance, host) = ("attic-ab12cd._skoop._tcp.local", "attic-ab12cd.local");
        let full = [
            ("id", "ab12cd34"),
            ("name", "media"),
            ("version", "0.4.0"),
            ("api", "1"),
            ("url", "https://skoop.example"),
        ];
        assert_eq!(
            server(instance, host, address, 5700, &txt(&full)),
            serde_json::json!({
                "id": "ab12cd34", "name": "media", "host": host, "address": "192.168.1.7",
                "port": 5700, "version": "0.4.0", "api": 1, "url": "https://skoop.example",
            })
        );
        assert_eq!(
            server(instance, host, address, 5700, &txt(&[("api", "x")])),
            serde_json::json!({
                "name": "attic-ab12cd", "host": host, "address": "192.168.1.7", "port": 5700,
            })
        );
    }

    fn known(servers: &[(&str, &str)]) -> Vec<Known> {
        servers
            .iter()
            .map(|(name, url)| Known {
                name: name.to_string(),
                url: url.to_string(),
            })
            .collect()
    }

    #[test]
    fn a_server_is_listed_once_in_its_place_and_keeps_its_name() {
        let (media, attic) = ("https://media.example.com", "http://192.168.1.9:5700");
        let listed = Settings::default()
            .with_server("http://media.example.com", "http://media.example.com", None)
            .with_server(attic, attic, Some(" At\u{202e}tic\u{7}\n"));
        assert_eq!(
            listed.servers,
            known(&[("media", "http://media.example.com"), ("Attic", attic)])
        );
        // It redirects to https by now.
        let moved = listed
            .with_server("http://media.example.com", media, None)
            .with_server(attic, attic, None);
        assert_eq!(moved.servers, known(&[("media", media), ("Attic", attic)]));
        let again = moved.with_server(media, media, Some("Living room"));
        assert_eq!(
            again.servers,
            known(&[("Living room", media), ("Attic", attic)])
        );
    }

    #[test]
    fn a_server_without_a_usable_name_is_called_by_its_address() {
        for (url, name) in [
            ("http://192.168.1.9:5700", "192.168.1.9"),
            ("http://[fd00::1]:5700", "[fd00::1]"),
            ("http://localhost:5700", "localhost"),
        ] {
            let listed = Settings::default().with_server(url, url, Some("\n "));
            assert_eq!(listed.servers, known(&[(name, url)]));
        }
    }

    #[test]
    fn a_forgotten_server_is_not_connected_to_at_the_next_launch() {
        let (a, b) = ("http://a.example", "http://b.example");
        let both = Settings {
            current: Some(b.into()),
            ..Settings::default()
                .with_server(a, a, None)
                .with_server(b, b, None)
        };
        assert_eq!(both.clone().without(a).current, Some(b.into()));
        let left = both.without(b);
        assert_eq!((left.servers, left.current), (known(&[("a", a)]), None));
    }

    #[test]
    fn choices_of_an_app_from_before_the_list_are_kept_and_survive_a_change() {
        let home = temp("settings");
        let dirs = Dirs::in_home(home.clone(), home.join("Videos"));
        fs::write(
            home.join("desktop.json"),
            r#"{"lan":true,"told_still_running":true}"#,
        )
        .unwrap();
        let url = "http://a.example";
        Settings::change(&dirs, |s| s.with_server(url, url, None)).unwrap();
        assert_eq!(
            Settings::load(&dirs),
            Settings {
                told_still_running: true,
                builtin: false,
                servers: known(&[("a", url)]),
                current: None,
            }
        );
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn earlier_logs_are_kept_up_to_a_limit() {
        let home = temp("logs");
        let dirs = Dirs::in_home(home.clone(), home.join("Videos"));
        for run in 0..LOGS_KEPT + 3 {
            write!(dirs.new_log("daemon").unwrap(), "{run}").unwrap();
        }
        let read = |name: &str| fs::read_to_string(home.join(name)).unwrap();
        assert_eq!(read("daemon.log"), (LOGS_KEPT + 2).to_string());
        assert_eq!(read("daemon.1.log"), (LOGS_KEPT + 1).to_string());
        assert_eq!(fs::read_dir(&home).unwrap().count(), LOGS_KEPT + 1);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_log_that_cannot_be_moved_away_is_added_to() {
        let home = temp("held");
        let dirs = Dirs::in_home(home.clone(), home.join("Videos"));
        // A folder that is not empty takes no file's name.
        for n in 1..=LOGS_KEPT {
            fs::create_dir_all(home.join(format!("daemon.{n}.log/x"))).unwrap();
        }
        for run in ["one", "two"] {
            write!(dirs.new_log("daemon").unwrap(), "{run}").unwrap();
        }
        let log = fs::read_to_string(home.join("daemon.log")).unwrap();
        assert_eq!(log, "onetwo");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_file_held_for_a_moment_is_asked_for_again_and_a_missing_one_is_not() {
        let asked = std::cell::Cell::new(0);
        let fails = |times: u32, kind: ErrorKind| {
            asked.set(0);
            let answer = retried(|| {
                asked.set(asked.get() + 1);
                if asked.get() > times {
                    return Ok(());
                }
                Err(kind.into())
            });
            (answer.is_ok(), asked.get())
        };
        assert_eq!(fails(2, ErrorKind::ResourceBusy), (true, 3));
        assert_eq!(fails(99, ErrorKind::ResourceBusy), (false, 11));
        assert_eq!(fails(2, ErrorKind::NotFound), (false, 1));
    }

    #[test]
    fn settings_that_cannot_be_written_are_an_error_and_stay_as_they_were() {
        let home = temp("unwritten");
        let dirs = Dirs::in_home(home.clone(), home.join("Videos"));
        let url = "http://a.example";
        Settings::change(&dirs, |s| s.with_server(url, url, None)).unwrap();
        fs::create_dir(home.join("desktop.json.new")).unwrap();
        assert!(Settings::change(&dirs, |s| s.without(url)).is_err());
        assert_eq!(Settings::load(&dirs).servers, known(&[("a", url)]));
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

    #[test]
    #[ignore]
    fn a_daemon_that_finds_its_port_taken_means_the_next_port() {
        let home = temp("taken");
        let dirs = Dirs::in_home(home.clone(), home.join("Videos"));
        dirs.write_config().unwrap();
        let log = File::create(dirs.daemon_log()).unwrap();
        // Never answers, so only the daemon's exit code can tell.
        let theirs = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = theirs.local_addr().unwrap().port();
        let mut sidecar = Sidecar {
            child: spawn(&dirs, Ipv4Addr::LOCALHOST, port, Some(&log)).unwrap(),
            url: format!("http://127.0.0.1:{port}"),
            dirs,
        };
        assert_eq!(sidecar.wait_healthy(Duration::from_secs(30)), Ok(false));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    #[ignore]
    fn a_daemon_that_exits_for_another_reason_fails_at_once_and_keeps_the_port() {
        let home = temp("broken");
        fs::write(home.join("config.toml"), "[daemon]\nlog_level = 5\n").unwrap();
        fs::write(home.join("desktop.port"), "5790").unwrap();
        let error = Sidecar::start(Dirs::in_home(home.clone(), home.join("Videos")))
            .err()
            .unwrap();
        assert!(error.starts_with("daemon exited"), "{error}");
        assert!(error.ends_with("daemon.log"), "{error}");
        assert_eq!(
            fs::read_to_string(home.join("desktop.port")).unwrap(),
            "5790"
        );
        let _ = fs::remove_dir_all(home);
    }
}
