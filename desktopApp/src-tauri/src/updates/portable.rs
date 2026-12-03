//! The portable ZIP ships one application binary. Only replace that file, retaining
//! the running filename and anything the user added.
use std::fs;
use std::io::{self, Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::NamedTempFile;
use uuid::Uuid;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};

pub const TARGET: &str = "windows-x86_64-portable";
const HANDOFF: &str = "BITCHORD_PORTABLE_UPDATE_HANDOFF";
const MAX_BINARY: u64 = 1024 * 1024 * 1024;

fn exe_directory(exe: &Path) -> io::Result<&Path> {
    exe.parent()
        .ok_or_else(|| io::Error::other("Missing portable executable directory"))
}

fn stage(bytes: &[u8], dir: &Path) -> Result<NamedTempFile, String> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let index = archive
        .index_for_name("BitChord.exe")
        .or_else(|| archive.index_for_name("./BitChord.exe"))
        .ok_or("The portable ZIP is missing BitChord.exe.")?;
    let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
    if !entry.is_file() || entry.is_symlink() || !(2..=MAX_BINARY).contains(&entry.size()) {
        return Err("Invalid executable in the portable ZIP.".into());
    }
    let mut staged = NamedTempFile::new_in(dir).map_err(|e| {
        format!(
            "Cannot stage the portable update. Move BitChord to a writable folder and retry: {e}"
        )
    })?;
    let mut magic = [0; 2];
    entry.read_exact(&mut magic).map_err(|e| e.to_string())?;
    if &magic != b"MZ" {
        return Err("The portable package does not contain a Windows executable.".into());
    }
    let size = entry.size();
    staged.write_all(&magic).map_err(|e| e.to_string())?;
    let copied = io::copy(&mut entry.take(size - 1), &mut staged).map_err(|e| e.to_string())?;
    if copied != size - 2 {
        return Err("The portable executable size does not match its ZIP entry.".into());
    }
    staged.as_file().sync_all().map_err(|e| e.to_string())?;
    Ok(staged)
}

fn backup_path(dir: &Path, token: Uuid) -> PathBuf {
    dir.join(format!(".bitchord-update-{token}.bak"))
}

fn replace_and_launch(
    exe: &Path,
    staged: NamedTempFile,
    launch: impl FnOnce(Uuid) -> io::Result<()>,
) -> Result<(), String> {
    let dir = exe_directory(exe).map_err(|e| e.to_string())?;
    let token = Uuid::new_v4();
    let backup = backup_path(dir, token);
    fs::rename(exe, &backup)
        .map_err(|e| format!("Cannot move the running portable executable: {e}"))?;
    // Closing the new file's write handle is required before CreateProcess.
    let result = staged
        .persist_noclobber(exe)
        .map(drop)
        .map_err(|e| e.error)
        .and_then(|()| launch(token));
    if let Err(error) = result {
        fs::rename(&backup, exe).map_err(|restore| {
            format!(
                "Update failed ({error}). Recover the previous executable from {}: {restore}",
                backup.display()
            )
        })?;
        return Err(format!(
            "Portable update failed. The previous executable was restored: {error}"
        ));
    }
    Ok(())
}

fn launch_successor(exe: &Path, token: Uuid) -> io::Result<()> {
    Command::new(exe)
        .args(std::env::args_os().skip(1))
        .current_dir(exe_directory(exe)?)
        .env(HANDOFF, format!("{}:{token}", std::process::id()))
        .spawn()
        .map(|_| ())
}

pub fn install(
    app: &tauri::AppHandle,
    verified_bytes: &[u8],
    progress: &tauri::ipc::Channel<super::UpdateProgress>,
) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe_directory(&exe).map_err(|e| e.to_string())?;
    let staged = stage(verified_bytes, dir)?;
    super::report(progress, "installing", 70.0);
    replace_and_launch(&exe, staged, |token| launch_successor(&exe, token))?;
    super::report(progress, "restarting", super::RESUME_PROGRESS as f64);
    app.cleanup_before_exit();
    std::process::exit(0);
}

pub fn finish_handoff() {
    let Ok(value) = std::env::var(HANDOFF) else {
        return;
    };
    std::env::remove_var(HANDOFF);
    let Some((pid, token)) = value.split_once(':') else {
        return;
    };
    let (Ok(pid), Ok(token)) = (pid.parse::<u32>(), Uuid::parse_str(token)) else {
        return;
    };
    if pid == 0 || pid == std::process::id() {
        return;
    }
    // Wait before registering the single-instance plugin or it can redirect this
    // launch to the exiting instance. The old image is locked until it exits.
    unsafe {
        if let Ok(handle) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            WaitForSingleObject(handle, 30_000);
            let _ = CloseHandle(handle);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let _ = fs::remove_file(backup_path(dir, token));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn portable_executable_updates_and_relaunches_under_its_original_name() {
        const CHILD: &str = "BITCHORD_TEST_PORTABLE_SWAP";
        if std::env::var_os(CHILD).is_some() {
            let exe = std::env::current_exe().unwrap();
            let dir = exe.parent().unwrap();
            if std::env::var_os(HANDOFF).is_some() {
                finish_handoff();
                assert!(!fs::read_dir(dir)
                    .unwrap()
                    .flatten()
                    .any(|entry| entry.file_name().to_string_lossy().ends_with(".bak")));
                fs::write(dir.join("finished"), b"ok").unwrap();
            } else {
                let bytes = fs::read(dir.join("release.zip")).unwrap();
                let staged = stage(&bytes, dir).unwrap();
                replace_and_launch(&exe, staged, |token| launch_successor(&exe, token)).unwrap();
            }
            return;
        }

        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let current = std::env::current_exe().unwrap();
        let exe = dir.join("My Music Player.exe");
        fs::copy(&current, &exe).unwrap();
        fs::write(dir.join("playlist.txt"), b"keep").unwrap();
        let mut archive = zip::ZipWriter::new(fs::File::create(dir.join("release.zip")).unwrap());
        archive
            .start_file(
                "./BitChord.exe",
                zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Stored),
            )
            .unwrap();
        io::copy(&mut fs::File::open(current).unwrap(), &mut archive).unwrap();
        drop(archive.finish().unwrap());
        let status = Command::new(&exe)
            .args(["--exact", "updates::portable::tests::portable_executable_updates_and_relaunches_under_its_original_name"])
            .env(CHILD, "1").status().unwrap();
        assert!(status.success());
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(40);
        while !dir.join("finished").exists() {
            assert!(
                std::time::Instant::now() < deadline,
                "Updated portable process did not finish"
            );
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        assert_eq!(fs::read(dir.join("playlist.txt")).unwrap(), b"keep");
    }

    #[test]
    fn failed_launch_restores_the_original_filename_and_contents() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("My BitChord.exe");
        fs::write(&exe, b"original").unwrap();
        let mut staged = NamedTempFile::new_in(dir.path()).unwrap();
        staged.write_all(b"replacement").unwrap();
        let error = replace_and_launch(&exe, staged, |_| {
            assert_eq!(fs::read(&exe)?, b"replacement");
            Err(io::Error::other("test launch failure"))
        })
        .unwrap_err();
        assert!(error.contains("restored"));
        assert_eq!(fs::read(exe).unwrap(), b"original");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
