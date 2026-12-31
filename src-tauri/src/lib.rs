#[cfg(target_os = "macos")]
mod agent;
#[cfg(target_os = "macos")]
mod biometric;

use tauri::{Url, WebviewWindowBuilder};

#[cfg(any(target_os = "macos", target_os = "ios"))]
extern "C" {
    fn keytomo_install_privacy(web: *mut std::ffi::c_void);
}

// The WebView may fetch encrypted API data but may never display a server's HTML.
fn local_document(url: &Url) -> bool {
    #[cfg(any(target_os = "android", target_os = "windows"))]
    let expected = "https://tauri.localhost";
    #[cfg(not(any(target_os = "android", target_os = "windows")))]
    let expected = "tauri://localhost";
    url.as_str() == format!("{expected}/") || url.as_str() == format!("{expected}/index.html")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        biometric::biometric,
        agent::agent,
        agent::agent_enable
    ]);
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
            let _window = webview.build()?;
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            _window.with_webview(|platform| {
                // SAFETY: Tauri supplies a live WKWebView on the UI thread.
                // The native observer keeps only a weak reference to the view.
                unsafe { keytomo_install_privacy(platform.inner()) };
            })?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("KeyTomo native shell failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_the_packaged_entry_on_this_platform() {
        let https = cfg!(any(target_os = "android", target_os = "windows"));
        for path in ["/", "/index.html"] {
            let secure = Url::parse(&format!("https://tauri.localhost{path}")).unwrap();
            let custom = Url::parse(&format!("tauri://localhost{path}")).unwrap();
            assert_eq!(local_document(&secure), https);
            assert_eq!(local_document(&custom), !https);
        }
    }

    #[test]
    fn rejects_remote_and_misleading_urls() {
        for url in [
            "https://example.org/",
            "https://tauri.localhost/?server=bad",
            "https://tauri.localhost/other.html",
            "https://tauri.localhost:9999/",
            "http://tauri.localhost/",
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
