use std::fs::OpenOptions;
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, RunEvent};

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
    if let Ok(dir) = std::env::var("AGENTLOOM_ROOT")
        .or_else(|_| std::env::var("WORTHYHALL_ROOT"))
        .or_else(|_| std::env::var("AGENT_GUILD_ROOT"))
    {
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

fn resolve_data_dir(app: Option<&AppHandle>) -> PathBuf {
    if let Ok(dir) = std::env::var("AGENTLOOM_DATA_DIR")
        .or_else(|_| std::env::var("WORTHYHALL_DATA_DIR"))
        .or_else(|_| std::env::var("AGENT_GUILD_DATA_DIR"))
    {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    if let Some(root) = resolve_project_root() {
        return root.join("data");
    }
    if let Some(handle) = app {
        if let Ok(app_data) = handle.path().app_data_dir() {
            return app_data.join("data");
        }
    }
    std::env::temp_dir().join("agentloom-data")
}

fn log_desktop(app: Option<&AppHandle>, msg: &str) {
    let log_path = resolve_data_dir(app).join("desktop.log");
    if let Some(parent) = log_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(f, "[pid={}] {}", std::process::id(), msg);
    }
}

fn strip_windows_verbatim_prefix(p: PathBuf) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{}", rest));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    p
}

fn is_runner_alive() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], RUNNER_PORT).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn resolve_node_executable() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let candidates = [
            PathBuf::from(r"C:\Program Files\nodejs\node.exe"),
            PathBuf::from(r"C:\Program Files (x86)\nodejs\node.exe"),
        ];
        if let Ok(path_var) = std::env::var("PATH") {
            for dir in std::env::split_paths(&path_var) {
                let candidate = dir.join("node.exe");
                if candidate.exists() {
                    return candidate;
                }
            }
        }
        for c in candidates {
            if c.exists() {
                return c;
            }
        }
        PathBuf::from("node")
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(path_var) = std::env::var("PATH") {
            for dir in std::env::split_paths(&path_var) {
                let candidate = dir.join("node");
                if candidate.exists() {
                    return candidate;
                }
            }
        }
        for c in [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node",
        ] {
            let p = PathBuf::from(c);
            if p.exists() {
                return p;
            }
        }
        PathBuf::from("node")
    }
}

fn spawn_local_runner(app: &AppHandle) -> Option<Child> {
    if is_runner_alive() {
        log_desktop(Some(app), "runner already alive on 127.0.0.1:4310, reusing");
        return None;
    }

    let data_dir = strip_windows_verbatim_prefix(resolve_data_dir(Some(app)));
    let _ = std::fs::create_dir_all(&data_dir);
    let runner_log_path = data_dir.join("runner.log");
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

    let resource_dir = app
        .path()
        .resource_dir()
        .ok()
        .map(strip_windows_verbatim_prefix);
    let bundled_runner = resource_dir
        .as_ref()
        .map(|d| d.join("server").join("runner.mjs"))
        .filter(|p| p.exists());

    let mut cmd = if let Some(runner_script) = bundled_runner {
        let node_bin = resolve_node_executable();
        let effective_root = strip_windows_verbatim_prefix(
            resolve_project_root()
                .or_else(|| resource_dir.clone())
                .unwrap_or_else(|| data_dir.clone()),
        );
        log_desktop(
            Some(app),
            &format!(
                "spawning bundled runner {} with {} (data_dir={}, root={})",
                runner_script.display(),
                node_bin.display(),
                data_dir.display(),
                effective_root.display()
            ),
        );
        let mut c = Command::new(node_bin);
        c.arg(&runner_script)
            .env("AGENTLOOM_RUNNER", "1")
            .env("AGENTLOOM_DATA_DIR", &data_dir)
            .env("AGENTLOOM_ROOT", &effective_root)
            .env("WORTHYHALL_RUNNER", "1")
            .env("WORTHYHALL_DATA_DIR", &data_dir)
            .env("WORTHYHALL_ROOT", &effective_root)
            .env("AGENT_GUILD_RUNNER", "1")
            .env("AGENT_GUILD_DATA_DIR", &data_dir)
            .env("AGENT_GUILD_ROOT", &effective_root);
        if let Some(parent) = runner_script.parent() {
            c.current_dir(parent);
        }
        #[cfg(target_os = "windows")]
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        c
    } else {
        let root = resolve_project_root()?;
        log_desktop(
            Some(app),
            &format!("spawning dev local runner via pnpm in {}", root.display()),
        );
        #[cfg(target_os = "windows")]
        let mut c = {
            let mut inner = Command::new("cmd");
            inner.args(["/C", "pnpm", "start"]);
            inner.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
            inner
        };
        #[cfg(not(target_os = "windows"))]
        let mut c = {
            let mut inner = Command::new("pnpm");
            inner.arg("start");
            inner
        };
        c.current_dir(&root);
        c
    };

    cmd.stdin(Stdio::null())
        .stdout(stdout_cfg)
        .stderr(stderr_cfg);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => {
            log_desktop(Some(app), &format!("failed to spawn local runner: {}", err));
            return None;
        }
    };

    for _ in 0..50 {
        if is_runner_alive() {
            log_desktop(Some(app), "local runner ready on 127.0.0.1:4310");
            break;
        }
        if let Ok(Some(status)) = child.try_wait() {
            log_desktop(
                Some(app),
                &format!("local runner exited early with status: {}", status),
            );
            return None;
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    Some(child)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    std::panic::set_hook(Box::new(|info| {
        log_desktop(None, &format!("PANIC: {}", info));
    }));
    log_desktop(None, "starting AgentLoom");

    let app = tauri::Builder::default()
        // Prevent WebView2 0x800700AA (ERROR_BUSY) crash on duplicate launch;
        // instead focus the existing window cleanly.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            log_desktop(
                Some(app),
                "second instance detected, focusing existing main window",
            );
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
            let handle = app.handle();
            if let Some(child) = spawn_local_runner(handle) {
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
                log_desktop(Some(handle), "main window shown and focused");
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building AgentLoom");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            log_desktop(
                Some(app_handle),
                "app exiting, cleaning up managed runner",
            );
            if let Some(runner) = app_handle.try_state::<ManagedRunner>() {
                runner.kill_if_running();
            }
        }
    });
}
