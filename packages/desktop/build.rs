fn main() {
    // Release builds are what `tauri build` bundles: they link the libmpv
    // deps.ts put in binaries/lib, which macOS carries in Contents/Frameworks
    // and the AppImage in usr/lib. Debug builds use the system's (Homebrew's,
    // libmpv-dev). Windows links libmpv-2.dll itself (raw-dylib in mpv.rs).
    let release = std::env::var("PROFILE").as_deref() == Ok("release");
    let dir = std::env::var("CARGO_MANIFEST_DIR").expect("manifest dir");
    match std::env::var("CARGO_CFG_TARGET_OS").as_deref() {
        Ok("windows") => {}
        Ok("macos") => {
            if release {
                println!("cargo:rustc-link-search=native={dir}/binaries/lib");
                println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/../Frameworks");
            } else {
                println!("cargo:rustc-link-search=native=/opt/homebrew/lib");
            }
            println!("cargo:rustc-link-lib=dylib=mpv");
        }
        _ => {
            if release {
                // rpath-link: GNU ld looks for libmpv's own libraries there, not in -L.
                println!("cargo:rustc-link-search=native={dir}/binaries/lib");
                println!("cargo:rustc-link-arg=-Wl,-rpath-link,{dir}/binaries/lib");
            }
            println!("cargo:rustc-link-lib=dylib=mpv");
        }
    }
    // App commands get permissions of their own, so the server's origin can be
    // granted exactly the player commands (capability added at runtime).
    let manifest = tauri_build::AppManifest::new().commands(&[
        "mpv_command",
        "mpv_set",
        "mpv_get",
        "connect",
        "connections",
        "adopt",
        "switch_to",
        "forget_server",
        "set_builtin",
        "server_info",
        "switch_server",
        "open_settings",
        "open_logs",
        "own_title_bar",
        "app_menu",
        "context_menu",
        "edit_menu",
        "pick_folders",
        "servers",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("tauri build");
}
