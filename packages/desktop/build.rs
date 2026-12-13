fn main() {
    // Homebrew's libmpv for the spike; a release would dlopen a bundled one.
    println!("cargo:rustc-link-search=native=/opt/homebrew/lib");
    println!("cargo:rustc-link-lib=dylib=mpv");
    tauri_build::build()
}
