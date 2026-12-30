fn main() {
    let mut attrs = tauri_build::Attributes::new();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/biometric.m");
        cc::Build::new()
            .file("src/biometric.m")
            .flag("-fobjc-arc")
            .compile("keytuft_touch");
        for framework in ["Foundation", "Security", "LocalAuthentication"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
        attrs = attrs.app_manifest(tauri_build::AppManifest::new().commands(&["biometric"]));
    }
    tauri_build::try_build(attrs).expect("Tauri build setup failed");
}
