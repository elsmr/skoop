fn main() {
    // Homebrew's libmpv on macOS for the spike, a release would dlopen a
    // bundled one; Linux links the system's (libmpv-dev); Windows links
    // libmpv-2.dll itself (raw-dylib in mpv.rs).
    match std::env::var("CARGO_CFG_TARGET_OS").as_deref() {
        Ok("windows") => {}
        Ok("macos") => {
            println!("cargo:rustc-link-search=native=/opt/homebrew/lib");
            println!("cargo:rustc-link-lib=dylib=mpv");
        }
        _ => println!("cargo:rustc-link-lib=dylib=mpv"),
    }
    // App commands get permissions of their own, so the server's origin can be
    // granted exactly the player commands (capability added at runtime).
    let manifest = tauri_build::AppManifest::new().commands(&[
        "mpv_command",
        "mpv_set",
        "mpv_get",
        "connect",
        "server_info",
        "switch_server",
        "context_menu",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("tauri build");
}
