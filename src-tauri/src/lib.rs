use std::fs::OpenOptions;
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, RunEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

const RUNNER_PORT: u16 = 4310;

struct ManagedRunner {
    child: Mutex<Option<Child>>,
}

impl ManagedRunner {
    fn kill_if_running(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let pid = child.id();
                #[cfg(target_os = "windows")]
                {
                    let mut killer = Command::new("taskkill");
                    killer.args(["/PID", &pid.to_string(), "/T", "/F"]);
                    killer.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
                    let _ = killer.status();
                }
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn resolve_project_root() -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("AGENT_GUILD_ROOT") {
        let p = PathBuf::from(dir);
        if p.join("package.json").exists() {
            return Some(p);
        }
    }
    let manifest_parent = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(PathBuf::from);
    if let Some(ref p) = manifest_parent {
        if p.join("package.json").exists() {
            return Some(p.clone());
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        if cwd.join("package.json").exists() {
            return Some(cwd);
        }
    }
    None
}

fn log_desktop(msg: &str) {
    let log_path = resolve_project_root()
        .map(|r| r.join("data").join("desktop.log"))
        .unwrap_or_else(|| std::env::temp_dir().join("agent-guild-desktop.log"));
    if let Some(parent) = log_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(f, "[pid={}] {}", std::process::id(), msg);
    }
}

fn is_runner_alive() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], RUNNER_PORT).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn spawn_local_runner() -> Option<Child> {
    if is_runner_alive() {
        log_desktop("runner already alive on 127.0.0.1:4310, reusing");
        return None;
    }
    let root = resolve_project_root()?;
    log_desktop(&format!("spawning local runner in {}", root.display()));

    let runner_log_path = root.join("data").join("runner.log");
    if let Some(parent) = runner_log_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let stdout_cfg = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&runner_log_path)
        .map(Stdio::from)
        .unwrap_or_else(|_| Stdio::null());
    let stderr_cfg = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&runner_log_path)
        .map(Stdio::from)
        .unwrap_or_else(|_| Stdio::null());

    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.args(["/C", "pnpm", "start"]);
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        c
    };

    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        let mut c = Command::new("pnpm");
        c.arg("start");
        c
    };

    cmd.current_dir(&root)
        .stdin(Stdio::null())
        .stdout(stdout_cfg)
        .stderr(stderr_cfg);

    let child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => {
            log_desktop(&format!("failed to spawn local runner: {}", err));
            return None;
        }
    };

    for _ in 0..25 {
        if is_runner_alive() {
            log_desktop("local runner ready on 127.0.0.1:4310");
            break;
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    Some(child)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    std::panic::set_hook(Box::new(|info| {
        log_desktop(&format!("PANIC: {}", info));
    }));
    log_desktop("starting Agent Guild Studio");

    let app = tauri::Builder::default()
        // Prevent WebView2 0x800700AA (ERROR_BUSY) crash on duplicate launch;
        // instead focus the existing window cleanly.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            log_desktop("second instance detected, focusing existing main window");
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(ManagedRunner {
            child: Mutex::new(None),
        })
        .setup(|app| {
            if let Some(child) = spawn_local_runner() {
                if let Some(runner) = app.try_state::<ManagedRunner>() {
                    if let Ok(mut guard) = runner.child.lock() {
                        *guard = Some(child);
                    }
                }
            }
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
                log_desktop("main window shown and focused");
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Agent Guild Studio");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            log_desktop("app exiting, cleaning up managed runner");
            if let Some(runner) = app_handle.try_state::<ManagedRunner>() {
                runner.kill_if_running();
            }
        }
    });
}
