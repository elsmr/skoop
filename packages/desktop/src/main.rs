mod mpv;
mod server;
#[cfg(target_os = "linux")]
mod video_linux;
#[cfg(target_os = "macos")]
mod video_macos;
#[cfg(windows)]
mod video_windows;

use mpv::Mpv;
use server::{Dirs, Sidecar};
use std::sync::{Arc, Mutex};
use tauri::ipc::CapabilityBuilder;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, Url, WebviewWindow};

// Where the shell's own pages are served from (the connect page).
#[cfg(windows)]
const LOCAL: &str = "http://tauri.localhost";
#[cfg(not(windows))]
const LOCAL: &str = "tauri://localhost";

// The page's side of the IPC (packages/web player/native.ts) uses the shell
// only at this level or above; bump it when a command or event changes shape.
const IPC_LEVEL: u32 = 1;

// What the window is connected to. Dropping the sidecar stops the built-in server.
#[derive(Default)]
struct Server(Mutex<Option<Connection>>);

struct Connection {
    url: String,
    sidecar: Option<Sidecar>,
}

#[derive(serde::Serialize)]
struct ServerInfo {
    // "this-computer": the built-in server; "server": one the user connected to.
    mode: &'static str,
    url: String,
}

#[tauri::command]
fn server_info(server: State<'_, Server>) -> Option<ServerInfo> {
    let server = server.0.lock().ok()?;
    let c = server.as_ref()?;
    Some(ServerInfo {
        mode: if c.sidecar.is_some() {
            "this-computer"
        } else {
            "server"
        },
        url: c.url.clone(),
    })
}

// The pending answer of a native context menu the page asked for.
#[derive(Default)]
struct ContextMenu(Mutex<Option<std::sync::mpsc::Sender<Option<String>>>>);

fn answer_context_menu(app: &AppHandle, choice: Option<String>) {
    if let Some(tx) = app
        .state::<ContextMenu>()
        .0
        .lock()
        .ok()
        .and_then(|mut p| p.take())
    {
        let _ = tx.send(choice);
    }
}

#[derive(serde::Deserialize)]
struct MenuEntry {
    // "-" is a separator.
    id: String,
    #[serde(default)]
    label: String,
    #[serde(default = "yes")]
    enabled: bool,
}

fn yes() -> bool {
    true
}

// A native menu at the pointer; resolves to the chosen entry's id, or null
// when dismissed.
#[tauri::command]
async fn context_menu(
    app: AppHandle,
    window: WebviewWindow,
    items: Vec<MenuEntry>,
) -> Result<Option<String>, String> {
    let menu = Menu::new(&app).map_err(|e| e.to_string())?;
    for item in &items {
        if item.id == "-" {
            menu.append(&PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?)
        } else {
            menu.append(
                &MenuItem::with_id(
                    &app,
                    format!("ctx:{}", item.id),
                    &item.label,
                    item.enabled,
                    None::<&str>,
                )
                .map_err(|e| e.to_string())?,
            )
        }
        .map_err(|e| e.to_string())?;
    }
    let (tx, rx) = std::sync::mpsc::channel();
    // A menu still open from before is answered "dismissed".
    answer_context_menu(&app, None);
    *app.state::<ContextMenu>()
        .0
        .lock()
        .map_err(|e| e.to_string())? = Some(tx);
    let main = app.clone();
    app.run_on_main_thread(move || {
        let _ = window.popup_menu(&menu);
        // Runs after any selection the popup queued (the event loop is FIFO),
        // so it only answers when nothing was chosen.
        let after = main.clone();
        let _ = main.run_on_main_thread(move || answer_context_menu(&after, None));
    })
    .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn switch_server(app: AppHandle) {
    // After this call returns, so the page's promise settles before it unloads.
    let _ = app.clone().run_on_main_thread(move || show_connect(&app));
}

// Async so they run off the main thread: mpv calls can wait on its core,
// which may itself be waiting for a frame to be drawn.
#[tauri::command]
async fn mpv_command(mpv: State<'_, Arc<Mpv>>, args: Vec<String>) -> Result<(), String> {
    mpv.command(&args)
}

#[tauri::command]
async fn mpv_set(mpv: State<'_, Arc<Mpv>>, name: String, value: String) -> Result<(), String> {
    mpv.set(&name, &value)
}

// Many properties in one IPC round trip; missing ones come back as null.
#[tauri::command]
async fn mpv_get(
    mpv: State<'_, Arc<Mpv>>,
    names: Vec<String>,
) -> Result<Vec<Option<String>>, String> {
    Ok(names.iter().map(|n| mpv.get(n)).collect())
}

fn normalize(base: &str) -> Result<String, String> {
    let trimmed = base.trim().trim_end_matches('/');
    let with_scheme = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    };
    let url = Url::parse(&with_scheme).map_err(|e| format!("{trimmed}: {e}"))?;
    Ok(url.origin().ascii_serialization())
}

// Starts the built-in server or checks the remote one, lets that origin call
// the player commands, and points the window at it. The web app signs in
// with its own cookies, as in any browser.
#[tauri::command]
async fn connect(
    app: AppHandle,
    window: WebviewWindow,
    mode: String,
    url: String,
) -> Result<(), String> {
    let handle = app.clone();
    let (base, sidecar) = tauri::async_runtime::spawn_blocking(move || match mode.as_str() {
        "this-computer" => Dirs::of(&handle)
            .and_then(Sidecar::start)
            .map(|s| (s.url.clone(), Some(s))),
        _ => normalize(&url).and_then(|base| {
            ureq::get(format!("{base}/health"))
                .call()
                .map(|_| (base.clone(), None))
                .map_err(|e| format!("{base}: {e}"))
        }),
    })
    .await
    .map_err(|e| e.to_string())??;
    let landing = match sidecar.as_ref().and_then(Sidecar::setup_code) {
        // An unclaimed install: the claim page takes the code from the URL.
        Some(code) => format!("{base}/claim?token={code}"),
        None => format!("{base}/"),
    };
    *app.state::<Server>().0.lock().map_err(|e| e.to_string())? = Some(Connection {
        url: base.clone(),
        sidecar,
    });
    // Re-adding the same server's capability is refused; it is already there.
    let _ = app.add_capability(
        CapabilityBuilder::new(format!("server {base}"))
            .remote(format!("{base}/*"))
            .window("main")
            .permission("allow-mpv-command")
            .permission("allow-mpv-set")
            .permission("allow-mpv-get")
            .permission("allow-server-info")
            .permission("allow-switch-server")
            .permission("allow-context-menu")
            .permission("core:window:allow-start-dragging")
            .permission("core:window:allow-internal-toggle-maximize")
            .permission("core:event:allow-listen")
            .permission("core:event:allow-unlisten"),
    );
    window
        .navigate(Url::parse(&landing).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

// Output follows the file: PQ to an EDR layer for PQ/HLG video, SDR otherwise.
// Linux's surface is SDR only, where mpv tone-maps; on Windows the d3d11 VO
// signals HDR to the display itself (target-colorspace-hint).
#[cfg(target_os = "macos")]
fn follow_hdr(mpv: &Mpv, app: &AppHandle, gamma: Option<&str>) {
    let hdr = matches!(gamma, Some("pq" | "hlg"));
    let (trc, prim) = if hdr {
        ("pq", "bt.2020")
    } else {
        ("auto", "auto")
    };
    let _ = mpv
        .set("target-trc", trc)
        .and_then(|_| mpv.set("target-prim", prim));
    let _ = app.run_on_main_thread(move || video_macos::set_hdr(hdr));
}

// The web app's own settings page, on whichever server the window shows.
fn open_settings(app: &AppHandle) {
    let base = app
        .state::<Server>()
        .0
        .lock()
        .ok()
        .and_then(|s| s.as_ref().map(|c| c.url.clone()));
    if let (Some(window), Some(Ok(url))) = (
        app.get_webview_window("main"),
        base.map(|b| Url::parse(&format!("{b}/settings"))),
    ) {
        let _ = window.navigate(url);
    }
}

fn show_connect(app: &AppHandle) {
    if let Some(mpv) = app.try_state::<Arc<Mpv>>() {
        let _ = mpv.command(&["stop".into()]);
    }
    if let Ok(mut server) = app.state::<Server>().0.lock() {
        *server = None;
    }
    if let (Some(window), Ok(url)) = (
        app.get_webview_window("main"),
        Url::parse(&format!("{LOCAL}/index.html?switch")),
    ) {
        let _ = window.navigate(url);
    }
}

// What a player UI renders from; see the web app's native backend.
const OBSERVED: &[&str] = &[
    "time-pos",
    "duration",
    "pause",
    "paused-for-cache",
    "seeking",
    "eof-reached",
    "volume",
    "mute",
    "speed",
    "demuxer-cache-time",
    "video-params/gamma",
];

const STATS: &[&str] = &[
    "time-pos",
    "target-trc",
    "target-prim",
    "current-vo",
    "hwdec-current",
    "estimated-vf-fps",
    "video-params/gamma",
    "frame-drop-count",
    "decoder-frame-drop-count",
    "vo-delayed-frame-count",
    "osd-width",
    "osd-height",
    "current-ao",
    "audio-codec-name",
];

fn main() {
    let context = tauri::generate_context!();
    let version = context.package_info().version.to_string();
    tauri::Builder::default()
        // Every page, the server's included, learns it is in the desktop shell
        // and on which OS, so it can leave room for the window controls, and
        // which IPC level and version the shell has.
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("desktop")
                // Some engines run init scripts before <html> exists; the
                // first state change after it does is still before any paint.
                .js_init_script(format!(
                    "(() => {{ window.skoopDesktop = {{ ipc: {IPC_LEVEL}, version: {version:?} }}; \
                     const mark = () => document.documentElement && (document.documentElement.dataset.desktop = {:?}); \
                     if (!mark()) document.addEventListener(\"readystatechange\", mark, {{ once: true }}); }})();",
                    std::env::consts::OS
                ))
                .build(),
        )
        .manage(Server::default())
        .manage(ContextMenu::default())
        .menu(|app| {
            let menu = Menu::default(app)?;
            let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
            let switch = MenuItem::with_id(app, "switch", "Switch Server…", true, Some("CmdOrCtrl+Shift+S"))?;
            // Where macOS users look for them: the app menu, after About.
            #[cfg(target_os = "macos")]
            if let Some(tauri::menu::MenuItemKind::Submenu(app_menu)) = menu.items()?.first() {
                app_menu.insert_items(&[&settings, &switch, &PredefinedMenuItem::separator(app)?], 2)?;
                return Ok(menu);
            }
            menu.append(&Submenu::with_items(app, "Server", true, &[&settings, &switch])?)?;
            Ok(menu)
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "switch" => show_connect(app),
            "settings" => open_settings(app),
            id => {
                if let Some(choice) = id.strip_prefix("ctx:") {
                    answer_context_menu(app, Some(choice.to_string()));
                }
            }
        })
        .setup(|app| {
            let window = app.get_webview_window("main").ok_or("no main window")?;
            #[cfg(target_os = "macos")]
            let mut options = vec![("vo", "libmpv"), ("hwdec", "videotoolbox")];
            #[cfg(target_os = "linux")]
            let mut options = vec![("vo", "libmpv"), ("hwdec", "auto-safe")];
            #[cfg(windows)]
            let wid = video_windows::attach(&window)?.to_string();
            #[cfg(windows)]
            let mut options = vec![
                ("wid", wid.as_str()),
                ("vo", "gpu-next"),
                ("gpu-context", "d3d11"),
                ("hwdec", "d3d11va"),
                ("target-colorspace-hint", "auto"),
            ];
            // No "osc": libmpv's profile already turns it off, and builds without
            // Lua (the macOS bundle's mpv 0.36) reject it as an unknown option.
            options.extend([
                ("keep-open", "yes"),
                ("idle", "yes"),
                ("input-default-bindings", "no"),
                ("terminal", "yes"),
                ("msg-level", "all=info"),
            ]);
            // Measuring aid: an occluded window gets no display callbacks, so every frame counts as dropped.
            if std::env::var_os("SKOOP_FRONT").is_some() {
                window.set_always_on_top(true)?;
                window.set_focus()?;
            }
            let mpv = Mpv::new(&options)?;
            #[cfg(target_os = "macos")]
            video_macos::attach(&window, mpv.handle())?;
            #[cfg(target_os = "linux")]
            video_linux::attach(&window, mpv.handle())?;
            // `--server=builtin` or `--server=<url>` skips the connect page;
            // any other argument is a file for the player test page.
            match std::env::args().nth(1) {
                Some(arg) if arg.starts_with("--server=") => {
                    let target = arg.trim_start_matches("--server=").to_string();
                    let (mode, url) = match target.as_str() {
                        "builtin" => ("this-computer".to_string(), String::new()),
                        _ => ("server".to_string(), target),
                    };
                    let (app, window) = (app.handle().clone(), window.clone());
                    tauri::async_runtime::spawn(async move {
                        if let Err(e) = connect(app, window, mode, url).await {
                            eprintln!("connect: {e}");
                        }
                    });
                }
                Some(file) => {
                    mpv.command(&["loadfile".into(), file])?;
                    window.navigate(Url::parse(&format!("{LOCAL}/player-test.html"))?)?;
                }
                None => {}
            }
            let mpv = Arc::new(mpv);
            for name in OBSERVED {
                mpv.observe(name)?;
            }
            // mpv's events, forwarded to the page as `mpv` events.
            let events = (mpv.clone(), app.handle().clone());
            let trace = std::env::var_os("SKOOP_MPV_EVENTS").is_some();
            std::thread::spawn(move || {
                let (mpv, app) = events;
                // time-pos changes every frame; a few updates a second is plenty for a UI.
                let mut last_tick = std::time::Instant::now();
                loop {
                    match mpv.next_event(1.0) {
                        Some(mpv::Event::Shutdown) => break,
                        Some(mpv::Event::Property { ref name, .. })
                            if (name == "time-pos" || name == "demuxer-cache-time")
                                && last_tick.elapsed() < std::time::Duration::from_millis(200) => {}
                        #[cfg(target_os = "macos")]
                        Some(mpv::Event::Property { ref name, ref value }) if name == "video-params/gamma" => {
                            follow_hdr(&mpv, &app, value.as_deref());
                        }
                        Some(event) => {
                            if trace {
                                eprintln!("event {event:?}");
                            }
                            if matches!(&event, mpv::Event::Property { name, .. } if name == "time-pos") {
                                last_tick = std::time::Instant::now();
                            }
                            let _ = app.emit("mpv", event);
                        }
                        None => {}
                    }
                }
            });
            // Measuring aid: SKOOP_MPV_STATS=1 prints playback health to stderr every 2 s.
            if std::env::var_os("SKOOP_MPV_STATS").is_some() {
                let mpv = mpv.clone();
                std::thread::spawn(move || {
                    loop {
                        std::thread::sleep(std::time::Duration::from_secs(2));
                        let line = STATS
                            .iter()
                            .map(|k| format!("{k}={}", mpv.get(k).unwrap_or_default()))
                            .collect::<Vec<_>>()
                            .join(" ");
                        eprintln!("stats {line}");
                    }
                });
            }
            app.manage(mpv);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mpv_command,
            mpv_set,
            mpv_get,
            server_info,
            switch_server,
            context_menu,
            connect
        ])
        .build(context)
        .expect("tauri app")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Ok(mut server) = app.state::<Server>().0.lock() {
                    *server = None;
                }
                // mpv's render context must be freed on its GL context before
                // the core; skipping teardown altogether avoids that dance.
                std::process::exit(0);
            }
        });
}
