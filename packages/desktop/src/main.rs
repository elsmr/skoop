mod mpv;
mod server;
#[cfg(target_os = "linux")]
mod video_linux;
#[cfg(target_os = "macos")]
mod video_macos;
#[cfg(windows)]
mod video_windows;

use mpv::Mpv;
use server::{Dirs, Folder, Settings, Sidecar};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::ipc::CapabilityBuilder;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, Url, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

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

// One connect at a time: at launch a --server argument and the connect page's
// own reconnect both ask, and the second must not start another server.
#[derive(Default)]
struct Connecting(Mutex<()>);

fn builtin(app: &AppHandle) -> bool {
    app.state::<Server>()
        .0
        .lock()
        .is_ok_and(|s| s.as_ref().is_some_and(|c| c.sidecar.is_some()))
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

// The connect page's first run: no config.toml yet, so the library is asked for.
#[tauri::command]
fn needs_setup(app: AppHandle) -> Result<bool, String> {
    Dirs::of(&app).map(|dirs| !dirs.configured())
}

// Existing media as the library; empty for a kind starts it fresh.
#[tauri::command]
fn setup(app: AppHandle, movies: Vec<PathBuf>, series: Vec<PathBuf>) -> Result<(), String> {
    let dirs = Dirs::of(&app)?;
    if dirs.configured() {
        return Err("Skoop on this computer is already set up".into());
    }
    dirs.write_config(&movies, &series)
}

#[tauri::command]
fn inspect_folder(app: AppHandle, path: PathBuf) -> Result<Folder, String> {
    Dirs::of(&app).and_then(|dirs| server::inspect(&dirs, &path))
}

// Takes a couple of seconds: it listens for answers on the network.
#[tauri::command]
async fn servers(app: AppHandle) -> Result<Vec<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Dirs::of(&app).and_then(|dirs| server::servers(&dirs))
    })
    .await
    .map_err(|e| e.to_string())?
}

// Starts the built-in server or checks the remote one, lets that origin call
// the player commands, and points the window at it. The web app signs in
// with its own cookies, as in any browser. `next` is the page to land on,
// after claiming when the install has no owner yet.
#[tauri::command]
async fn connect(
    app: AppHandle,
    window: WebviewWindow,
    mode: String,
    url: String,
    next: Option<String>,
) -> Result<(), String> {
    let handle = app.clone();
    let this_computer = mode == "this-computer";
    let (base, code) = tauri::async_runtime::spawn_blocking(move || {
        let connecting = handle.state::<Connecting>();
        let _one = connecting.0.lock().map_err(|e| e.to_string())?;
        let server = handle.state::<Server>();
        let running = server
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .and_then(|c| Some((c.url.clone(), c.sidecar.as_ref()?.setup_code())))
            .filter(|_| this_computer);
        if let Some(running) = running {
            return Ok(running);
        }
        let (base, sidecar) = match mode.as_str() {
            "this-computer" => Dirs::of(&handle)
                .and_then(Sidecar::start)
                .map(|s| (s.url.clone(), Some(s))),
            _ => normalize(&url).and_then(|base| {
                ureq::get(format!("{base}/health"))
                    .call()
                    .map(|_| (base.clone(), None))
                    .map_err(|e| format!("{base}: {e}"))
            }),
        }?;
        let code = sidecar.as_ref().and_then(Sidecar::setup_code);
        *server.0.lock().map_err(|e| e.to_string())? = Some(Connection {
            url: base.clone(),
            sidecar,
        });
        if this_computer && let Err(e) = tray(&handle) {
            eprintln!("tray: {e}");
        }
        // Start at login launches the built-in server, which the user just left.
        if !this_computer && let Err(e) = handle.autolaunch().disable() {
            eprintln!("start at login: {e}");
        }
        Ok::<_, String>((base, code))
    })
    .await
    .map_err(|e| e.to_string())??;
    // A path on that server, never another origin.
    let next = next
        .filter(|n| n.starts_with('/') && !n.starts_with("//") && !n.contains('\\'))
        .unwrap_or_else(|| "/".into());
    let landing = match code {
        // An unclaimed install: the claim page takes the code from the URL.
        Some(code) => Url::parse_with_params(
            &format!("{base}/claim"),
            [("token", code.as_str()), ("next", next.as_str())],
        ),
        None => Url::parse(&base).and_then(|b| b.join(&next)),
    }
    .map_err(|e| e.to_string())?;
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
    window.navigate(landing).map_err(|e| e.to_string())
}

const TRAY: &str = "tray";

// With the built-in server the app lives in the tray: the window comes and
// goes, the server stays.
fn tray(app: &AppHandle) -> tauri::Result<()> {
    if app.tray_by_id(TRAY).is_some() || !tray_shown() {
        return Ok(());
    }
    let lan = Dirs::of(app).is_ok_and(|dirs| Settings::load(&dirs).lan);
    let login = app.autolaunch().is_enabled().unwrap_or(false);
    let lan = CheckMenuItem::with_id(
        app,
        "lan",
        "Allow TVs on this network",
        true,
        lan,
        None::<&str>,
    )?;
    let login = CheckMenuItem::with_id(app, "login", "Start at login", true, login, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "open", "Open Skoop", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &lan,
            &login,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "Quit Skoop", true, None::<&str>)?,
        ],
    )?;
    let builder = TrayIconBuilder::with_id(TRAY)
        .tooltip("Skoop")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => show_window(app),
            "lan" => toggle_lan(app, &lan),
            "login" => toggle_login(app, &login),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } | TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            ) {
                show_window(tray.app_handle());
            }
        });
    // macOS tints a template like the menu bar's other items; a monochrome
    // icon elsewhere would vanish on one of light or dark taskbars.
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(tauri::image::Image::from_bytes(include_bytes!(
        "../icons/tray-template.png"
    ))?);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.icon(tauri::image::Image::from_bytes(include_bytes!(
        "../icons/tray.png"
    ))?);
    builder.build(app).map(|_| ())
}

// The icons are rendered from the SVGs beside them, the template as an 18 pt
// glyph in the 22 pt menu bar at 2x:
//   bunx @resvg/resvg-js-cli --fit-width 44 tray-template.svg tray-template.png
//   bunx @resvg/resvg-js-cli --fit-width 32 tray.svg tray.png

// Stock GNOME hosts no status notifiers: an icon would be created and never
// shown, so the window must not hide into it.
#[cfg(target_os = "linux")]
fn tray_shown() -> bool {
    std::process::Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            "org.freedesktop.DBus",
            "--object-path",
            "/org/freedesktop/DBus",
            "--method",
            "org.freedesktop.DBus.NameHasOwner",
            "org.kde.StatusNotifierWatcher",
        ])
        .output()
        .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains("true"))
}

#[cfg(not(target_os = "linux"))]
fn tray_shown() -> bool {
    true
}

fn show_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn hide_window(app: &AppHandle) {
    // Nobody is watching any more. Off the main thread, as mpv may wait on a frame.
    if let Some(mpv) = app.try_state::<Arc<Mpv>>() {
        let mpv = mpv.inner().clone();
        tauri::async_runtime::spawn_blocking(move || mpv.set("pause", "yes"));
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    // No Dock icon while only the menu bar one is left.
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

// Once per install, the first time closing the window leaves the server running.
fn tell_still_running(app: &AppHandle) {
    let Ok(dirs) = Dirs::of(app) else { return };
    let settings = Settings::load(&dirs);
    if settings.told_still_running {
        return;
    }
    let place = if cfg!(target_os = "macos") {
        "menu bar"
    } else {
        "system tray"
    };
    let _ = app
        .notification()
        .builder()
        .title("Skoop is still running")
        .body(format!(
            "Your library stays available. Open or quit Skoop from its icon in the {place}."
        ))
        .show();
    let _ = Settings {
        told_still_running: true,
        ..settings
    }
    .save(&dirs);
}

fn toggle_lan(app: &AppHandle, item: &CheckMenuItem<tauri::Wry>) {
    let Ok(dirs) = Dirs::of(app) else { return };
    let settings = Settings::load(&dirs);
    let lan = !settings.lan;
    let saved = Settings { lan, ..settings }.save(&dirs);
    let _ = item.set_checked(Settings::load(&dirs).lan);
    if let Err(e) = saved {
        eprintln!("lan: {e}");
        return;
    }
    // The listen address is fixed at start: restart the server, and the window with it.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let stopping = app.clone();
        // Off the main thread: stopping waits for the daemon to exit.
        let _ = tauri::async_runtime::spawn_blocking(move || {
            let old = stopping
                .state::<Server>()
                .0
                .lock()
                .ok()
                .and_then(|mut s| s.take());
            drop(old);
        })
        .await;
        if let Err(e) = connect(app, window, "this-computer".into(), String::new(), None).await {
            eprintln!("connect: {e}");
        }
    });
}

fn toggle_login(app: &AppHandle, item: &CheckMenuItem<tauri::Wry>) {
    let autostart = app.autolaunch();
    let toggled = if autostart.is_enabled().unwrap_or(false) {
        autostart.disable()
    } else {
        autostart.enable()
    };
    if let Err(e) = toggled {
        eprintln!("start at login: {e}");
    }
    let _ = item.set_checked(autostart.is_enabled().unwrap_or(false));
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

// The licences of what the bundle ships beside the app; ffmpeg.ts writes the file.
fn open_licences(app: &AppHandle) {
    let file = match app.path().resource_dir() {
        Ok(dir) => dir.join("THIRD-PARTY-NOTICES.txt"),
        Err(e) => return eprintln!("licences: {e}"),
    };
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(windows)]
    let opener = "notepad";
    #[cfg(target_os = "linux")]
    let opener = "xdg-open";
    if let Err(e) = std::process::Command::new(opener).arg(&file).spawn() {
        eprintln!("licences: {}: {e}", file.display());
    }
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
    app.remove_tray_by_id(TRAY);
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
    let args: Vec<String> = std::env::args().skip(1).collect();
    // Start at login: the built-in server, without the window.
    let hidden = args.iter().any(|a| a == "--hidden");
    tauri::Builder::default()
        // First, so a second launch exits before it sets anything up.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_window(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .args(["--server=builtin", "--hidden"])
                .build(),
        )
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
        .manage(Connecting::default())
        .manage(ContextMenu::default())
        .menu(|app| {
            let menu = Menu::default(app)?;
            let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
            let switch = MenuItem::with_id(app, "switch", "Switch Server…", true, Some("CmdOrCtrl+Shift+S"))?;
            let licences = MenuItem::with_id(app, "licences", "Open Source Licences", true, None::<&str>)?;
            // Where macOS users look for them: the app menu, after About.
            #[cfg(target_os = "macos")]
            if let Some(tauri::menu::MenuItemKind::Submenu(app_menu)) = menu.items()?.first() {
                let separator = PredefinedMenuItem::separator(app)?;
                app_menu.insert_items(&[&licences, &separator, &settings, &switch], 1)?;
                return Ok(menu);
            }
            if let Some(tauri::menu::MenuItemKind::Submenu(help)) = menu.get(tauri::menu::HELP_SUBMENU_ID) {
                help.append(&licences)?;
            }
            menu.append(&Submenu::with_items(app, "Server", true, &[&settings, &switch])?)?;
            Ok(menu)
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "switch" => show_connect(app),
            "settings" => open_settings(app),
            "licences" => open_licences(app),
            id => {
                if let Some(choice) = id.strip_prefix("ctx:") {
                    answer_context_menu(app, Some(choice.to_string()));
                }
            }
        })
        .setup(move |app| {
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
            // `--hidden` keeps the window closed while the built-in server runs.
            match args.iter().find(|a| *a != "--hidden").cloned() {
                Some(arg) if arg.starts_with("--server=") => {
                    let target = arg.trim_start_matches("--server=").to_string();
                    let (mode, url) = match target.as_str() {
                        "builtin" => ("this-computer".to_string(), String::new()),
                        _ => ("server".to_string(), target),
                    };
                    let hidden = hidden && mode == "this-computer";
                    if hidden {
                        hide_window(app.handle());
                    }
                    let (app, window) = (app.handle().clone(), window.clone());
                    tauri::async_runtime::spawn(async move {
                        let connected = connect(app.clone(), window, mode, url, None).await;
                        if let Err(e) = &connected {
                            eprintln!("connect: {e}");
                        }
                        // Nowhere else to reach it from.
                        if hidden && (connected.is_err() || app.tray_by_id(TRAY).is_none()) {
                            show_window(&app);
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
            connect,
            needs_setup,
            setup,
            inspect_folder,
            servers
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                // Otherwise closing the window quits, as without a tray there
                // would be no way back to it.
                if builtin(app) && app.tray_by_id(TRAY).is_some() {
                    api.prevent_close();
                    hide_window(app);
                    tell_still_running(app);
                }
            }
        })
        .build(context)
        .expect("tauri app")
        .run(|app, event| match event {
            RunEvent::Exit => {
                if let Ok(mut server) = app.state::<Server>().0.lock() {
                    *server = None;
                }
                // mpv's render context must be freed on its GL context before
                // the core; skipping teardown altogether avoids that dance.
                std::process::exit(0);
            }
            // Opening the app again from Finder or the Dock.
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => show_window(app),
            _ => {}
        });
}
