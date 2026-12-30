// No console window beside the app on Windows; debug builds keep it for their output.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod mpv;
mod server;
#[cfg(windows)]
mod sysmenu_windows;
#[cfg(target_os = "linux")]
mod video_linux;
#[cfg(target_os = "macos")]
mod video_macos;
#[cfg(windows)]
mod video_windows;

use mpv::Mpv;
use server::{Dirs, Root, Settings, Sidecar};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::CapabilityBuilder;
use tauri::menu::{AboutMetadata, CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::utils::url::UrlPattern;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, Manager, RunEvent, State, Url, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

// Where the shell's own pages are served from (the connect page).
#[cfg(windows)]
const LOCAL: &str = "http://tauri.localhost";
#[cfg(not(windows))]
const LOCAL: &str = "tauri://localhost";

// The page's side of the IPC (packages/web player/native.ts) uses the shell
// only at this level or above; bump it when a command or event changes shape,
// or mpv.rs lets more through.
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
    // With the built-in server: where a fresh library goes.
    fresh: Option<FreshLibrary>,
    // With the built-in server while it has no owner: its current setup
    // code, which may have rotated since the window opened on it.
    setup_code: Option<String>,
}

#[derive(serde::Serialize)]
struct FreshLibrary {
    movies: PathBuf,
    series: PathBuf,
}

#[tauri::command]
fn server_info(app: AppHandle) -> Option<ServerInfo> {
    let server = app.state::<Server>();
    let server = server.0.lock().ok()?;
    let c = server.as_ref()?;
    let local = c.sidecar.is_some();
    let fresh = Dirs::of(&app)
        .ok()
        .filter(|_| local)
        .map(|dirs| dirs.fresh_library())
        .map(|(movies, series)| FreshLibrary { movies, series });
    Some(ServerInfo {
        mode: if local { "this-computer" } else { "server" },
        url: c.url.clone(),
        fresh,
        setup_code: c.sidecar.as_ref().and_then(Sidecar::setup_code),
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

// Which page of the window's, counted from launch, is showing, and which last
// said it leaves room for the window's buttons (titlebar.js).
#[derive(Default)]
struct TitleBar {
    page: AtomicU32,
    owned: AtomicU32,
}

// With the system's frame, or with the page's own title bar in its place. Linux
// keeps the system's either way, and with it only the menu bar comes and goes.
fn system_frame(window: &WebviewWindow, on: bool) {
    #[cfg(windows)]
    let done = window.set_decorations(on);
    #[cfg(target_os = "linux")]
    let done = if on {
        window.show_menu()
    } else {
        window.hide_menu()
    };
    #[cfg(target_os = "macos")]
    let done: tauri::Result<()> = {
        let _ = (window, on);
        Ok(())
    };
    if let Err(e) = done {
        eprintln!("window frame: {e}");
    }
}

#[tauri::command]
fn own_title_bar(title_bar: State<TitleBar>, window: WebviewWindow) {
    let page = title_bar.page.load(Ordering::SeqCst);
    title_bar.owned.store(page, Ordering::SeqCst);
    system_frame(&window, false);
}

// An older server's page and the webview's own error page never ask for the
// title bar, and without the system's the window could not be moved or closed.
fn on_page_load(app: &AppHandle, event: PageLoadEvent) {
    let page = &app.state::<TitleBar>().page;
    if event == PageLoadEvent::Started {
        page.fetch_add(1, Ordering::SeqCst);
        return;
    }
    let (page, app) = (page.load(Ordering::SeqCst), app.clone());
    tauri::async_runtime::spawn_blocking(move || {
        // A page asks before it has loaded, but its call may arrive after.
        std::thread::sleep(Duration::from_millis(500));
        let main = app.clone();
        // Where own_title_bar runs too, so neither acts on what the other just changed.
        let _ = app.run_on_main_thread(move || {
            let title_bar = main.state::<TitleBar>();
            let showing = title_bar.page.load(Ordering::SeqCst) == page;
            let owned = title_bar.owned.load(Ordering::SeqCst) == page;
            if showing
                && !owned
                && let Some(window) = main.get_webview_window("main")
            {
                system_frame(&window, true);
            }
        });
    });
}

fn entries(app: &AppHandle) -> tauri::Result<[MenuItem<tauri::Wry>; 3]> {
    let item = |id, label, keys| MenuItem::with_id(app, id, label, true, keys);
    Ok([
        item("settings", "Settings…", Some("CmdOrCtrl+,"))?,
        item("switch", "Switch Server…", Some("CmdOrCtrl+Shift+S"))?,
        item("licences", "Open Source Licences", None)?,
    ])
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "switch" => show_connect(app),
        "settings" => open_settings(app.clone()),
        "licences" => open_licences(app),
        "quit" => app.exit(0),
        _ => {
            if let Some(choice) = id.strip_prefix("ctx:") {
                answer_context_menu(app, Some(choice.to_string()));
            }
        }
    }
}

// The menu bar's stand-in where there is none, so it has all that bar had.
#[tauri::command]
fn app_menu(app: AppHandle, window: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    let menu = || {
        let [settings, switch, licences] = entries(&app)?;
        let info = app.package_info();
        let about = AboutMetadata {
            name: Some(info.name.clone()),
            version: Some(info.version.to_string()),
            ..Default::default()
        };
        Menu::with_items(
            &app,
            &[
                &settings,
                &switch,
                &PredefinedMenuItem::separator(&app)?,
                &licences,
                &PredefinedMenuItem::about(&app, None, Some(about))?,
                &PredefinedMenuItem::separator(&app)?,
                &MenuItem::with_id(&app, "quit", "Quit Skoop", true, None::<&str>)?,
            ],
        )
    };
    let menu = menu().map_err(|e| e.to_string())?;
    // GTK counts from the corner of the window, whose own title bar and shadow
    // can be inside it (Wayland), and the page from its own.
    #[cfg(target_os = "linux")]
    let (x, y) = {
        use gtk::prelude::WidgetExt;
        let page = window
            .default_vbox()
            .map_err(|e| e.to_string())?
            .allocation();
        (x + f64::from(page.x()), y + f64::from(page.y()))
    };
    // After this call returns, as the menu holds the main thread while it is open.
    app.run_on_main_thread(move || {
        let _ = window.popup_menu_at(&menu, LogicalPosition::new(x, y));
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn switch_server(app: AppHandle) {
    // After this call returns, so the page's promise settles before it unloads.
    let _ = app.clone().run_on_main_thread(move || show_connect(&app));
}

fn connected_to(app: &AppHandle) -> Option<String> {
    let server = app.state::<Server>();
    let server = server.0.lock().ok()?;
    server.as_ref().map(|c| c.url.clone())
}

// A debug build's player test page, which is the shell's own and shows with no
// server connected, may do anything.
fn let_through(window: &WebviewWindow, answer: Result<(), String>) -> Result<(), String> {
    let Err(why) = answer else { return Ok(()) };
    let test_page = format!("{LOCAL}/player-test.html");
    if cfg!(debug_assertions)
        && connected_to(window.app_handle()).is_none()
        && window.url().is_ok_and(|u| u.as_str() == test_page)
    {
        return Ok(());
    }
    eprintln!("refused: {why}");
    Err(why)
}

// Async so they run off the main thread: mpv calls can wait on its core,
// which may itself be waiting for a frame to be drawn.
#[tauri::command]
async fn mpv_command(
    window: WebviewWindow,
    mpv: State<'_, Arc<Mpv>>,
    args: Vec<String>,
) -> Result<(), String> {
    let origin = connected_to(window.app_handle());
    let_through(&window, mpv::may_run(&args, origin.as_deref()))?;
    mpv.command(&args)
}

#[tauri::command]
async fn mpv_set(
    window: WebviewWindow,
    mpv: State<'_, Arc<Mpv>>,
    name: String,
    value: String,
) -> Result<(), String> {
    let_through(&window, mpv::may_set(&name))?;
    mpv.set(&name, &value)
}

// Many properties in one IPC round trip; missing ones come back as null.
#[tauri::command]
async fn mpv_get(
    window: WebviewWindow,
    mpv: State<'_, Arc<Mpv>>,
    names: Vec<String>,
) -> Result<Vec<Option<String>>, String> {
    let_through(&window, names.iter().try_for_each(|n| mpv::may_get(n)))?;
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

// The origin that answered for the one asked. It gets the player's commands,
// so a redirect may only make it more secure, not leave the host.
fn landed(asked: &str, answered: &str) -> Result<String, String> {
    let parse = |url: &str| Url::parse(url).map_err(|e| format!("{asked}: {url}: {e}"));
    let (from, to) = (parse(asked)?, parse(answered)?);
    let origin = to.origin().ascii_serialization();
    if from.host() != to.host() {
        return Err(format!(
            "{asked} redirects to {origin}. If that is your server, enter that address instead; if it is a sign-in page, it has to let /health through."
        ));
    }
    if from.scheme() == "https" && to.scheme() != "https" {
        return Err(format!(
            "{asked} redirects to {origin}, which is not encrypted."
        ));
    }
    Ok(origin)
}

// A sign-in page or another service can answer 200 just as well.
fn is_skoop(health: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(health)
        .is_ok_and(|h| h["pid"].is_u64() && h["startedAt"].is_string())
}

fn reach(typed: &str) -> Result<String, String> {
    let asked = normalize(typed)?;
    let mut answer = ureq::get(format!("{asked}/health"))
        .config()
        // Where a refusal came from is worth more than its status.
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(15)))
        .build()
        .call()
        .map_err(|e| format!("{asked}: {e}"))?;
    let origin = landed(&asked, &ureq::ResponseExt::get_uri(&answer).to_string())?;
    if !answer.status().is_success() {
        return Err(format!(
            "{origin}: http status: {}",
            answer.status().as_u16()
        ));
    }
    let health = answer
        .body_mut()
        .read_to_string()
        .map_err(|e| format!("{origin}: {e}"))?;
    if !is_skoop(&health) {
        return Err(format!("{origin} answered, but it is not a Skoop server."));
    }
    Ok(origin)
}

// The URL pattern of every page on `url`'s origin. Tried here because
// add_capability panics on one that does not parse, and says nothing of one
// that matches no page.
fn pages(url: &Url) -> Result<String, String> {
    // The colons of an IPv6 address would each start a named group, and a * is any host.
    let host: String = url
        .host_str()
        .unwrap_or_default()
        .chars()
        .flat_map(|c| {
            let special = ":*+?(){}".contains(c);
            special.then_some('\\').into_iter().chain([c])
        })
        .collect();
    let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
    let pattern = format!("{}://{host}{port}/*", url.scheme());
    match pattern.parse::<UrlPattern>() {
        Ok(p) if p.test(url) => Ok(pattern),
        _ => Err(format!(
            "{} cannot be given the player's commands.",
            url.origin().ascii_serialization()
        )),
    }
}

// Folders of existing media, chosen in the native picker and read as library
// roots; empty when the picker is cancelled.
#[tauri::command]
async fn pick_folders(app: AppHandle, window: WebviewWindow) -> Result<Vec<Root>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let dirs = Dirs::of(&app)?;
        let picked = app
            .dialog()
            .file()
            .set_parent(&window)
            .blocking_pick_folders()
            .unwrap_or_default();
        picked
            .into_iter()
            .filter_map(|p| p.into_path().ok())
            .map(|dir| server::inspect(&dirs, &dir))
            .collect::<Result<Vec<_>, _>>()
            .map(|found| found.into_iter().flatten().collect())
    })
    .await
    .map_err(|e| e.to_string())?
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

// Launched with a server or a file to play: the connect page's own automatic
// connect stands aside.
struct Launched(bool);

// Starts the built-in server or checks the remote one, lets that origin call
// the player commands, and points the window at it. The web app signs in
// with its own cookies, as in any browser. `auto` is the connect page's own
// connect at launch, as opposed to one the user asked for.
#[tauri::command]
async fn connect(
    app: AppHandle,
    window: WebviewWindow,
    mode: String,
    url: String,
    auto: Option<bool>,
) -> Result<(), String> {
    if auto == Some(true) && app.state::<Launched>().0 {
        return Ok(());
    }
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
            _ => reach(&url).map(|base| (base, None)),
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
    let landing = match code {
        // An unclaimed install: the claim page takes the code from the URL.
        Some(code) => format!("{base}/claim?token={code}"),
        None => format!("{base}/"),
    };
    let landing = Url::parse(&landing).map_err(|e| e.to_string())?;
    let capability = CapabilityBuilder::new(format!("server {base}"))
        .remote(pages(&landing)?)
        .window("main")
        .permission("allow-mpv-command")
        .permission("allow-mpv-set")
        .permission("allow-mpv-get")
        .permission("allow-server-info")
        .permission("allow-switch-server")
        .permission("allow-context-menu")
        .permission("allow-own-title-bar")
        .permission("allow-app-menu")
        .permission("allow-open-settings")
        .permission("core:window:allow-start-dragging")
        .permission("core:window:allow-internal-toggle-maximize")
        .permission("core:window:allow-is-maximized")
        .permission("core:window:allow-minimize")
        .permission("core:window:allow-close")
        .permission("core:event:allow-listen")
        .permission("core:event:allow-unlisten");
    // The built-in server's first run asks for media.
    let capability = if this_computer {
        capability.permission("allow-pick-folders")
    } else {
        capability
    };
    app.add_capability(capability)
        .map_err(|e| format!("{base}: {e}"))?;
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

// The licences of what the bundle ships beside the app; deps.ts writes the file.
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

// Anything else could start a program, and the page may be a remote server's.
fn is_web(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

// A link out of Skoop. The address is one argument and no shell sees it.
fn open_in_browser(url: &Url) {
    if !is_web(url) {
        return eprintln!("not opened: {url}");
    }
    #[cfg(target_os = "macos")]
    let mut opener = std::process::Command::new("open");
    #[cfg(target_os = "linux")]
    let mut opener = std::process::Command::new("xdg-open");
    #[cfg(windows)]
    let mut opener = std::process::Command::new("rundll32");
    #[cfg(windows)]
    opener.arg("url.dll,FileProtocolHandler");
    if let Err(e) = opener.arg(url.as_str()).spawn() {
        eprintln!("browser: {url}: {e}");
    }
}

// The web app's own settings page, on whichever server the window shows.
#[tauri::command]
fn open_settings(app: AppHandle) {
    if let (Some(window), Some(Ok(url))) = (
        app.get_webview_window("main"),
        connected_to(&app).map(|b| Url::parse(&format!("{b}/settings"))),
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
    // In a debug build, any other argument is a file for the player test page.
    let launch = args
        .iter()
        .find(|a| *a != "--hidden")
        .filter(|a| a.starts_with("--server=") || cfg!(debug_assertions))
        .cloned();
    let builder = tauri::Builder::default();
    // Not on Windows, which would draw it as a bar of its own under the title
    // bar; there and on Linux the page's title bar has the entries (app_menu).
    #[cfg(not(windows))]
    let builder = builder.menu(|app| {
        let menu = Menu::default(app)?;
        let [settings, switch, licences] = entries(app)?;
        // Where macOS users look for them: the app menu, after About.
        #[cfg(target_os = "macos")]
        if let Some(tauri::menu::MenuItemKind::Submenu(app_menu)) = menu.items()?.first() {
            let separator = PredefinedMenuItem::separator(app)?;
            app_menu.insert_items(&[&licences, &separator, &settings, &switch], 1)?;
        }
        #[cfg(target_os = "linux")]
        {
            if let Some(tauri::menu::MenuItemKind::Submenu(help)) =
                menu.get(tauri::menu::HELP_SUBMENU_ID)
            {
                help.append(&licences)?;
            }
            menu.append(&tauri::menu::Submenu::with_items(
                app,
                "Server",
                true,
                &[&settings, &switch],
            )?)?;
        }
        Ok(menu)
    });
    builder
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
                     if (!mark()) document.addEventListener(\"readystatechange\", mark, {{ once: true }}); }})();\n{}",
                    std::env::consts::OS,
                    include_str!("titlebar.js")
                ))
                .on_page_load(|webview, load| on_page_load(webview.app_handle(), load.event()))
                .build(),
        )
        .manage(Server::default())
        .manage(Connecting::default())
        .manage(Launched(launch.is_some()))
        .manage(ContextMenu::default())
        .manage(TitleBar::default())
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .setup(move |app| {
            // "create": false in tauri.conf.json, as only a builder takes this handler.
            let config = app.config().app.windows.first().ok_or("no main window")?;
            let window = WebviewWindowBuilder::from_config(app.handle(), config)?.on_new_window(|url, _| {
                open_in_browser(&url);
                NewWindowResponse::Deny
            });
            // The connect page, which is first, has its own title bar.
            #[cfg(windows)]
            let window = window.decorations(false);
            let window = window.build()?;
            #[cfg(windows)]
            sysmenu_windows::attach(&window, app.handle())?;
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
            // Lua (deps.sh's) reject it as an unknown option.
            options.extend([
                ("keep-open", "yes"),
                ("idle", "yes"),
                ("input-default-bindings", "no"),
                // A playlist in place of a film could name files on other servers.
                ("access-references", "no"),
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
            // `--hidden` keeps the window closed while the built-in server runs.
            match launch.clone() {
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
                            show_connect(&app);
                        }
                        // Nowhere else to reach it from.
                        if hidden && (connected.is_err() || app.tray_by_id(TRAY).is_none()) {
                            show_window(&app);
                        }
                    });
                }
                // The page is not in the bundle (tauri.bundle.conf.json).
                #[cfg(debug_assertions)]
                Some(file) => {
                    mpv.command(&["loadfile".into(), file])?;
                    window.navigate(Url::parse(&format!("{LOCAL}/player-test.html"))?)?;
                }
                _ => {}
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
            open_settings,
            own_title_bar,
            app_menu,
            context_menu,
            connect,
            pick_folders,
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    const HEALTH: &str = r#"{"apiLevel":1,"pid":42,"startedAt":"2026-12-30T13:00:00Z","hooks":0}"#;

    // Gives every request the same answer; returns the port.
    fn serve(head: String, body: &'static str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let lines = BufReader::new(stream.try_clone().unwrap()).lines();
                lines.map_while(Result::ok).find(|line| line.is_empty());
                let length = body.len();
                let _ = write!(
                    stream,
                    "HTTP/1.1 {head}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}"
                );
            }
        });
        port
    }

    fn redirect_to(url: &str) -> u16 {
        serve(format!("301 Moved Permanently\r\nLocation: {url}"), "")
    }

    #[test]
    fn the_origin_a_server_redirects_to_on_the_same_host_is_the_one_connected_to() {
        let skoop = serve("200 OK".into(), HEALTH);
        let old = redirect_to(&format!("http://127.0.0.1:{skoop}/health"));
        assert_eq!(
            reach(&format!("127.0.0.1:{old}/")),
            Ok(format!("http://127.0.0.1:{skoop}"))
        );
    }

    #[test]
    fn a_redirect_to_another_host_is_refused_and_named() {
        let skoop = serve("200 OK".into(), HEALTH);
        let old = redirect_to(&format!("http://localhost:{skoop}/health"));
        let error = reach(&format!("127.0.0.1:{old}")).unwrap_err();
        assert!(
            error.contains(&format!("http://127.0.0.1:{old}")),
            "{error}"
        );
        assert!(
            error.contains(&format!("http://localhost:{skoop}")),
            "{error}"
        );
    }

    #[test]
    fn a_redirect_may_go_from_http_to_https_but_not_back() {
        assert_eq!(
            landed("http://skoop.example", "https://skoop.example/health"),
            Ok("https://skoop.example".into())
        );
        let error = landed("https://skoop.example", "http://skoop.example/health").unwrap_err();
        assert!(error.contains("http://skoop.example,"), "{error}");
        // The host is what follows the @.
        assert!(
            landed(
                "http://skoop.example",
                "https://skoop.example@evil.example/"
            )
            .is_err()
        );
    }

    #[test]
    fn the_player_commands_go_to_every_page_of_the_origin_and_to_no_other() {
        let page = |url: &str| Url::parse(url).unwrap();
        for base in [
            "https://skoop.example",
            "http://192.168.1.2:5700",
            "http://[fd00::1:2]:5700",
            "http://*",
        ] {
            let landing = page(&format!("{base}/claim?token=A"));
            let pattern: UrlPattern = pages(&landing).unwrap().parse().unwrap();
            assert!(pattern.test(&page(&format!("{base}/title/tt1?play#x"))));
            for other in [
                "http://skoop.example/",
                "https://skoop.example:8443/",
                "https://skoop.example.evil.example/",
            ] {
                assert!(!pattern.test(&page(other)), "{base} {other}");
            }
        }
    }

    #[test]
    fn an_address_no_pattern_can_cover_is_an_error() {
        assert!(pages(&Url::parse("data:text/html,skoop").unwrap()).is_err());
    }

    #[test]
    fn only_web_addresses_leave_for_the_browser() {
        let web = |url: &str| is_web(&Url::parse(url).unwrap());
        assert!(web("https://www.imdb.com/title/tt0000001/?a=1&b=2"));
        assert!(web("HTTP://192.168.1.2:9117/"));
        for other in [
            "file:///Applications/Calculator.app",
            "ms-msdt:/id",
            "smb://host/share",
            "javascript:alert(1)",
            "vlc://https://skoop.example/",
            "about:blank",
        ] {
            assert!(!web(other), "{other}");
        }
    }

    #[test]
    fn a_health_that_is_not_skoops_is_refused_and_named() {
        for body in [
            "<!doctype html><title>Sign in</title>",
            r#"{"ok":true}"#,
            "",
        ] {
            let base = format!("http://127.0.0.1:{}", serve("200 OK".into(), body));
            let error = reach(&base).unwrap_err();
            assert!(error.contains(&base), "{error}");
        }
    }

    #[test]
    fn an_error_answer_is_reported_with_its_status() {
        let base = format!("http://127.0.0.1:{}", serve("502 Bad Gateway".into(), ""));
        let error = reach(&base).unwrap_err();
        assert!(error.contains(&base) && error.contains("502"), "{error}");
    }
}
