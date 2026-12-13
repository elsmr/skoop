mod mpv;
mod server;
#[cfg(target_os = "macos")]
mod video_macos;

use mpv::Mpv;
use server::Sidecar;
use std::sync::{Arc, Mutex};
use tauri::ipc::CapabilityBuilder;
use tauri::menu::{Menu, MenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, Url, WebviewWindow};

// Where the shell's own pages are served from (the connect page).
#[cfg(windows)]
const LOCAL: &str = "http://tauri.localhost";
#[cfg(not(windows))]
const LOCAL: &str = "tauri://localhost";

// Dropping it stops the built-in server.
#[derive(Default)]
struct Server(Mutex<Option<Sidecar>>);

#[tauri::command]
fn mpv_command(mpv: State<'_, Arc<Mpv>>, args: Vec<String>) -> Result<(), String> {
    mpv.command(&args)
}

#[tauri::command]
fn mpv_set(mpv: State<'_, Arc<Mpv>>, name: String, value: String) -> Result<(), String> {
    mpv.set(&name, &value)
}

// Many properties in one IPC round trip; missing ones come back as null.
#[tauri::command]
fn mpv_get(mpv: State<'_, Arc<Mpv>>, names: Vec<String>) -> Vec<Option<String>> {
    names.iter().map(|n| mpv.get(n)).collect()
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
    let (base, sidecar) = tauri::async_runtime::spawn_blocking(move || match mode.as_str() {
        "integrated" => Sidecar::start().map(|s| (s.url.clone(), Some(s))),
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
    *app.state::<Server>().0.lock().map_err(|e| e.to_string())? = sidecar;
    // Re-adding the same server's capability is refused; it is already there.
    let _ = app.add_capability(
        CapabilityBuilder::new(format!("server {base}"))
            .remote(format!("{base}/*"))
            .window("main")
            .permission("allow-mpv-command")
            .permission("allow-mpv-set")
            .permission("allow-mpv-get")
            .permission("core:event:allow-listen")
            .permission("core:event:allow-unlisten"),
    );
    window
        .navigate(Url::parse(&landing).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

fn switch_server(app: &AppHandle) {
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
];

const STATS: &[&str] = &[
    "time-pos",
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
    tauri::Builder::default()
        .manage(Server::default())
        .menu(|app| {
            let menu = Menu::default(app)?;
            let switch = MenuItem::with_id(
                app,
                "switch",
                "Switch Server…",
                true,
                Some("CmdOrCtrl+Shift+S"),
            )?;
            menu.append(&Submenu::with_items(app, "Server", true, &[&switch])?)?;
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id() == "switch" {
                switch_server(app);
            }
        })
        .setup(|app| {
            let window = app.get_webview_window("main").ok_or("no main window")?;
            // Spike switch: SKOOP_SDR=1 renders 8-bit SDR with tone mapping instead of EDR.
            let hdr = std::env::var_os("SKOOP_SDR").is_none();
            let mut options = vec![("vo", "libmpv"), ("hwdec", "videotoolbox")];
            if hdr {
                // PQ straight through to an EDR layer, as IINA does; the
                // compositor maps it to what the display can show.
                options.extend([
                    ("target-trc", "pq"),
                    ("target-prim", "bt.2020"),
                    ("icc-profile-auto", "no"),
                ]);
            }
            options.extend([
                ("keep-open", "yes"),
                ("idle", "yes"),
                ("input-default-bindings", "no"),
                ("osc", "no"),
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
            video_macos::attach(&window, mpv.handle(), hdr)?;
            // `--server=builtin` or `--server=<url>` skips the connect page;
            // any other argument is a file for the player test page.
            match std::env::args().nth(1) {
                Some(arg) if arg.starts_with("--server=") => {
                    let target = arg.trim_start_matches("--server=").to_string();
                    let (mode, url) = match target.as_str() {
                        "builtin" => ("integrated".to_string(), String::new()),
                        _ => ("remote".to_string(), target),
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
            connect
        ])
        .build(tauri::generate_context!())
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
