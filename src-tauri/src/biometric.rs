use std::sync::Mutex;

static KEYCHAIN: Mutex<()> = Mutex::new(());

extern "C" {
    fn keytuft_device_key(operation: i32, language: i32, output: *mut u8) -> i32;
}

#[tauri::command]
pub async fn biometric(
    window: tauri::WebviewWindow,
    action: String,
    locale: Option<String>,
) -> Result<Vec<u8>, String> {
    if window.label() != "main" || !window.url().is_ok_and(|url| super::local_document(&url)) {
        return Err("Access denied".into());
    }
    let language = match locale.as_deref().and_then(|s| s.split(['-', '_']).next()) {
        Some("zh") => 1,
        Some("ja") => 2,
        Some("en") => 3,
        _ => 0,
    };
    let op = match action.as_str() {
        "forget" => 0,
        "enroll" => 1,
        "unlock" => 2,
        _ => return Err("Invalid operation".into()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = KEYCHAIN.lock().map_err(|_| "Keychain busy".to_string())?;
        let mut output = vec![0_u8; 32];
        // SAFETY: the synchronous bridge writes at most 32 bytes and retains no pointers.
        let status = unsafe { keytuft_device_key(op, language, output.as_mut_ptr()) };
        if status != 0 {
            output.fill(0);
            return Err("Touch ID unavailable or cancelled".to_string());
        }
        if op == 0 {
            output.clear();
        }
        Ok(output)
    })
    .await
    .map_err(|_| "Touch ID task failed".to_string())?
}
