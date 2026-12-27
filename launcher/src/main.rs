//! `exiled-exchange-2-launch <game command>`: starts Exiled Exchange 2 next to
//! the game, and closes it when the game exits. Meant for Steam launch options:
//! `exiled-exchange-2-launch %command%`.
//!
//! The game always comes first: it runs even if the app can't be started, and
//! its exit code is passed on.

use std::{
    env, io,
    os::unix::process::{CommandExt, ExitStatusExt},
    process::{Child, Command, ExitCode, ExitStatus, Stdio},
    sync::atomic::{AtomicI32, Ordering},
    thread,
    time::{Duration, Instant},
};

const APP_NAME: &str = "exiled-exchange-2";
const APP_QUIT_TIMEOUT: Duration = Duration::from_secs(10);
/// Steam sets these for the game (its overlay and runtime libraries).
const STEAM_LIBRARY_VARS: [&str; 2] = ["LD_PRELOAD", "LD_LIBRARY_PATH"];

/// 0 when the game is not running.
static GAME_PID: AtomicI32 = AtomicI32::new(0);

fn main() -> ExitCode {
    let mut args = env::args_os().skip(1);
    let Some(game) = args.next() else {
        eprintln!("Usage: exiled-exchange-2-launch <game command>");
        return ExitCode::from(2);
    };

    forward_signals();

    let mut game = match Command::new(game).args(args).spawn() {
        Ok(game) => game,
        Err(e) => {
            eprintln!("[launcher] Can't start the game: {e}");
            return ExitCode::from(127);
        }
    };
    GAME_PID.store(game.id().cast_signed(), Ordering::SeqCst);

    let app = start_app(game.id())
        .inspect_err(|e| eprintln!("[launcher] Can't start {APP_NAME}: {e}"))
        .ok();

    let status = game.wait();
    GAME_PID.store(0, Ordering::SeqCst);

    if let Some(app) = app
        && let Err(e) = wait_for_app(app)
    {
        eprintln!("[launcher] Can't stop {APP_NAME}: {e}");
    }
    ExitCode::from(status.map_or(1, exit_code))
}

fn start_app(game_pid: u32) -> io::Result<Child> {
    // Installed next to the launcher, so it doesn't have to be in PATH of Steam
    let path = env::current_exe()?.with_file_name(APP_NAME);
    let mut command = Command::new(path);
    // The app watches the game by itself. A signal can't be used, because it
    // would hit the sandbox around the app, and the app would be killed by it
    // without a chance to remove its hotkeys from the compositor.
    command.arg(format!("--quit-with-pid={game_pid}"));
    command.stdin(Stdio::null());
    // Ctrl+C in a terminal is for the game, the app is closed after it
    command.process_group(0);
    for name in STEAM_LIBRARY_VARS {
        command.env_remove(name);
    }
    command.spawn()
}

/// The game is gone by now, so the app is about to quit.
fn wait_for_app(mut app: Child) -> io::Result<()> {
    let deadline = Instant::now() + APP_QUIT_TIMEOUT;
    while app.try_wait()?.is_none() {
        if Instant::now() >= deadline {
            app.kill()?;
            app.wait()?;
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }
    Ok(())
}

/// "Stop" in Steam must not end the launcher before the app is closed.
fn forward_signals() {
    extern "C" fn forward(signal: libc::c_int) {
        let pid = GAME_PID.load(Ordering::SeqCst);
        if pid > 0 {
            // SAFETY: `kill` is async-signal-safe
            unsafe { libc::kill(pid, signal) };
        }
    }
    let handler = forward as extern "C" fn(libc::c_int) as libc::sighandler_t;
    for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
        // SAFETY: handler only uses an atomic and `kill`
        unsafe { libc::signal(signal, handler) };
    }
}

fn exit_code(status: ExitStatus) -> u8 {
    let code = status
        .code()
        .unwrap_or_else(|| 128 + status.signal().unwrap_or(0));
    u8::try_from(code).unwrap_or(1)
}
