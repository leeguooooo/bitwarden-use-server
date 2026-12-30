#[cfg(target_os = "macos")]
mod biometric;

use tauri::{Url, WebviewWindowBuilder};

// The WebView may fetch encrypted API data but may never display a server's HTML.
fn local_document(url: &Url) -> bool {
    #[cfg(target_os = "android")]
    let expected = "https://tauri.localhost";
    #[cfg(not(target_os = "android"))]
    let expected = "tauri://localhost";
    url.as_str() == format!("{expected}/") || url.as_str() == format!("{expected}/index.html")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.invoke_handler(tauri::generate_handler![biometric::biometric]);
    builder
        .setup(|app| {
            let window = &app.config().app.windows[0];
            let webview = WebviewWindowBuilder::from_config(app, window)?
                .on_navigation(local_document)
                .initialization_script(include_str!("guard.js"));
            #[cfg(target_os = "macos")]
            let webview = webview.initialization_script(
                "Object.defineProperty(window, '__KEYTUFT_MAC__', { value: true })",
            );
            webview.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Keytuft native shell failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_remote_and_misleading_urls() {
        for url in [
            "https://example.org/",
            "tauri://localhost@host.invalid/",
            "https://tauri.localhost.attacker.invalid/",
            "tauri://localhost/?server=bad",
            "tauri://localhost/other.html",
            "javascript:alert(1)",
        ] {
            assert!(!local_document(&Url::parse(url).unwrap()));
        }
    }
}
