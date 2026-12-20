fn main() {
    // Linux links the system's libmpv (libmpv-dev); Windows links
    // libmpv-2.dll itself (raw-dylib in mpv.rs).
    match std::env::var("CARGO_CFG_TARGET_OS").as_deref() {
        Ok("windows") => {}
        Ok("macos") => {
            // Release builds are what `tauri build` bundles: they link the LGPL
            // libmpv that libmpv-macos.ts unpacked, carried in
            // Contents/Frameworks. Debug builds use Homebrew's.
            if std::env::var("PROFILE").as_deref() == Ok("release") {
                let dir = std::env::var("CARGO_MANIFEST_DIR").expect("manifest dir");
                println!("cargo:rustc-link-search=native={dir}/libmpv-macos");
                println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/../Frameworks");
            } else {
                println!("cargo:rustc-link-search=native=/opt/homebrew/lib");
            }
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
        "needs_setup",
        "setup",
        "inspect_folder",
        "servers",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("tauri build");
}
