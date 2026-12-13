mod mpv;
#[cfg(target_os = "macos")]
mod video_macos;

use mpv::Mpv;
use std::sync::Arc;
use tauri::{Manager, State};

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

const STATS: &[&str] = &[
    "time-pos",
    "current-vo",
    "hwdec-current",
    "display-fps",
    "estimated-vf-fps",
    "video-params/gamma",
    "video-target-params/gamma",
    "video-target-params/max-luma",
    "frame-drop-count",
    "decoder-frame-drop-count",
    "vo-delayed-frame-count",
    "mistimed-frame-count",
    "osd-width",
    "osd-height",
    "current-ao",
    "audio-codec-name",
    "sub-text",
];

fn main() {
    tauri::Builder::default()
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
                ("loop-file", "inf"),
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
            if let Some(file) = std::env::args().nth(1) {
                mpv.command(&["loadfile".into(), file])?;
            }
            let mpv = Arc::new(mpv);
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
        .invoke_handler(tauri::generate_handler![mpv_command, mpv_set, mpv_get])
        .run(tauri::generate_context!())
        .expect("tauri app");
}
