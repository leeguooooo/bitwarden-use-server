fn main() {
    let mut attrs = tauri_build::Attributes::new();
    let os = std::env::var("CARGO_CFG_TARGET_OS").expect("missing OS");
    if matches!(os.as_str(), "macos" | "ios") {
        println!("cargo:rerun-if-changed=src/privacy.m");
        cc::Build::new()
            .file("src/privacy.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("keytomo_privacy");
        let framework = if os == "ios" { "UIKit" } else { "AppKit" };
        println!("cargo:rustc-link-lib=framework={framework}");
        println!("cargo:rustc-link-lib=framework=WebKit");
        println!("cargo:rustc-link-lib=framework=QuartzCore");
    }
    if os == "macos" {
        println!("cargo:rerun-if-changed=src/biometric.m");
        cc::Build::new()
            .file("src/biometric.m")
            .flag("-fobjc-arc")
            .compile("keytuft_touch");
        println!("cargo:rerun-if-changed=src/agent.m");
        cc::Build::new()
            .file("src/agent.m")
            .flag("-fobjc-arc")
            .compile("keytomo_agent");
        for framework in [
            "Foundation",
            "Security",
            "LocalAuthentication",
            "ServiceManagement",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
        attrs = attrs.app_manifest(tauri_build::AppManifest::new().commands(&[
            "biometric",
            "agent",
            "agent_enable",
        ]));
    }
    tauri_build::try_build(attrs).expect("Tauri build setup failed");
}
