//! What the app prints, kept in app.log when it would go nowhere: started from
//! its icon it has no terminal.

use crate::server::Dirs;

#[cfg(windows)]
pub fn keep(dirs: &Dirs) -> Result<(), String> {
    use std::os::windows::io::{AsRawHandle, IntoRawHandle};
    use windows_sys::Win32::System::Console::{STD_ERROR_HANDLE, SetStdHandle};
    if !std::io::stderr().as_raw_handle().is_null() {
        return Ok(());
    }
    let log = dirs.new_log("app")?.into_raw_handle();
    // SAFETY: a file handle nothing else owns, open for the life of the process.
    match unsafe { SetStdHandle(STD_ERROR_HANDLE, log) } {
        0 => Err(std::io::Error::last_os_error().to_string()),
        _ => Ok(()),
    }
}

#[cfg(unix)]
pub fn keep(dirs: &Dirs) -> Result<(), String> {
    use std::io::{IsTerminal, stderr};
    use std::os::fd::{AsFd, AsRawFd};
    use std::os::unix::fs::FileTypeExt;
    let now = stderr()
        .as_fd()
        .try_clone_to_owned()
        .and_then(|fd| std::fs::File::from(fd).metadata())
        .map_err(|e| e.to_string())?
        .file_type();
    // /dev/null from Finder, and the system's journal from a Linux desktop.
    if stderr().is_terminal() || !(now.is_char_device() || now.is_socket()) {
        return Ok(());
    }
    let log = dirs.new_log("app")?;
    // SAFETY: both are open; the copy outlives `log`.
    match unsafe { libc::dup2(log.as_raw_fd(), libc::STDERR_FILENO) } {
        -1 => Err(std::io::Error::last_os_error().to_string()),
        _ => Ok(()),
    }
}
