use std::io::{BufRead, BufReader, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

const LONGEST: u64 = 4 << 20;

extern "C" {
    fn keytomo_agent_peer(fd: i32) -> i32;
    fn keytomo_agent_register(on: i32) -> i32;
}

// One connection for as long as the app runs: when it closes, the agent
// forgets which accounts this vault has.
static LINE: Mutex<Option<BufReader<UnixStream>>> = Mutex::new(None);

fn open() -> Result<BufReader<UnixStream>, String> {
    let home = std::env::var_os("HOME").ok_or("unreachable")?;
    let path = PathBuf::from(home).join("Library/Application Support/KeyTomo/agent.sock");
    let stream = UnixStream::connect(path).map_err(|_| "unreachable")?;
    // SAFETY: the descriptor stays open for the call, which only reads from it.
    if unsafe { keytomo_agent_peer(stream.as_raw_fd()) } != 1 {
        return Err("untrusted".into());
    }
    // An approval waits for the owner's Touch ID.
    stream
        .set_read_timeout(Some(Duration::from_secs(150)))
        .map_err(|_| "unreachable")?;
    Ok(BufReader::new(stream))
}

fn exchange(line: &mut BufReader<UnixStream>, message: &str) -> std::io::Result<String> {
    let stream = line.get_mut();
    stream.write_all(message.as_bytes())?;
    stream.write_all(b"\n")?;
    let mut reply = String::new();
    line.by_ref().take(LONGEST).read_line(&mut reply)?;
    if !reply.ends_with('\n') {
        return Err(std::io::ErrorKind::UnexpectedEof.into());
    }
    Ok(reply)
}

fn local(window: &tauri::WebviewWindow) -> bool {
    window.label() == "main" && window.url().is_ok_and(|url| super::local_document(&url))
}

/// One message to the agent, one reply. Both are single lines of JSON.
#[tauri::command]
pub async fn agent(window: tauri::WebviewWindow, message: String) -> Result<String, String> {
    if !local(&window) || message.contains('\n') || message.len() as u64 > LONGEST {
        return Err("Access denied".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut held = LINE.lock().map_err(|_| "unreachable".to_string())?;
        if held.is_none() {
            *held = Some(open()?);
        }
        let reply = exchange(held.as_mut().expect("just opened"), &message);
        // Never repeated here: the agent may have acted on it already.
        reply.map_err(|_| {
            *held = None;
            "unreachable".to_string()
        })
    })
    .await
    .map_err(|_| "unreachable".to_string())?
}

/// Turns the background agent on or off.
#[tauri::command]
pub async fn agent_enable(window: tauri::WebviewWindow, on: bool) -> Result<i32, String> {
    if !local(&window) {
        return Err("Access denied".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: takes a plain integer and retains nothing.
        unsafe { keytomo_agent_register(on.into()) }
    })
    .await
    .map_err(|_| "unreachable".to_string())
}
