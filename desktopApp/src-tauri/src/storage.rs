//! App-owned storage. Migration finishes before any backend or webview opens.
use std::{
    fs, io,
    path::{Path, PathBuf},
};

const PENDING: &str = ".migration-pending.json";
const COMPLETE: &str = ".migration-complete";

pub fn prepare_data_dir(base: &Path, sources: &[PathBuf], smoke: bool) -> io::Result<PathBuf> {
    let target = if smoke {
        base.join("smoke-test")
    } else {
        base.to_path_buf()
    };
    fs::create_dir_all(&target)?;
    if target.join(COMPLETE).exists() {
        return Ok(target);
    }
    let pending = target.join(PENDING);
    let source: PathBuf = if pending.exists() {
        serde_json::from_slice(&fs::read(&pending)?)?
    } else {
        // Existing centralized settings are authoritative. Never import an old
        // profile over an installation already using this location.
        if target.join("settings.json").exists() || target.join("desktop-state.json").exists() {
            return Ok(target);
        }
        let candidates: Vec<_> = sources
            .iter()
            .map(|p| {
                if smoke {
                    p.join("smoke-test")
                } else {
                    p.clone()
                }
            })
            .collect();
        let Some(source) = candidates
            .iter()
            .find(|p| p.join("settings.json").is_file() || p.join("desktop-state.json").is_file())
            .or_else(|| candidates.iter().find(|p| p.is_dir()))
        else {
            return Ok(target);
        };
        fs::write(&pending, serde_json::to_vec(source)?)?;
        source.clone()
    };
    if !source.is_dir() || source == target {
        return Err(io::Error::other(
            "Legacy storage is unavailable for migration",
        ));
    }
    // Copy every app-owned file, including browser sessions and resume data.
    // Keep the source intact. A failure leaves a pending marker for next launch.
    copy_missing(&source, &target, &source, &target).map_err(|error| {
        io::Error::new(error.kind(), format!(
            "Could not migrate BitChord data from {} to {}: {}. Close other BitChord instances and retry; the original data is unchanged.",
            source.display(), target.display(), error
        ))
    })?;
    fs::write(target.join(COMPLETE), b"1")?;
    fs::remove_file(pending)?;
    Ok(target)
}

fn copy_missing(source: &Path, target: &Path, old_root: &Path, new_root: &Path) -> io::Result<()> {
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let name = entry.file_name();
        if source == old_root
            && (name == PENDING || name == COMPLETE || name == ".legacy-credentials-secured")
        {
            continue;
        }
        let from = entry.path();
        let to = target.join(&name);
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            return Err(io::Error::other(format!(
                "Cannot migrate storage link: {}",
                from.display()
            )));
        }
        if kind.is_dir() {
            copy_missing(&from, &to, old_root, new_root)?;
        } else if !to.exists() {
            // Publish only complete copies so an interrupted copy can be retried.
            let temp = to.with_file_name(format!(".{}.migration-tmp", name.to_string_lossy()));
            if source == old_root && name == "media-library.json" {
                let mut library: serde_json::Value = serde_json::from_slice(&fs::read(&from)?)?;
                rebase_library_paths(&mut library, old_root, new_root);
                fs::write(&temp, serde_json::to_vec(&library)?)?;
            } else {
                fs::copy(&from, &temp)?;
            }
            fs::rename(temp, to)?;
        }
    }
    Ok(())
}

fn rebase_library_paths(value: &mut serde_json::Value, old: &Path, new: &Path) {
    match value {
        serde_json::Value::String(s) => {
            if let Ok(relative) = Path::new(s).strip_prefix(old) {
                *s = new.join(relative).to_string_lossy().into_owned();
            }
        }
        serde_json::Value::Array(items) => {
            for item in items {
                rebase_library_paths(item, old, new);
            }
        }
        serde_json::Value::Object(items) => {
            for item in items.values_mut() {
                rebase_library_paths(item, old, new);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("bitchord-storage-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&root).unwrap();
            Self(root)
        }
        fn paths(&self) -> (PathBuf, PathBuf) {
            (self.0.join("legacy"), self.0.join("Jed556/BitChord"))
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn migrates_profile_and_rebases_only_internal_paths() {
        let f = Fixture::new();
        let (old, new) = f.paths();
        fs::create_dir_all(old.join("WebView2/Default")).unwrap();
        fs::create_dir_all(old.join("downloads")).unwrap();
        fs::write(old.join("desktop-state.json"), b"{\"preferences\":{}}").unwrap();
        fs::write(old.join("WebView2/Default/Cookies"), b"cookies").unwrap();
        fs::write(old.join("downloads/song.part"), b"audio").unwrap();
        let external = f.0.join("Music/song.mp3");
        let library = serde_json::json!({"local":[{"path":external}],"jobs":[{"file":{"path":old.join("downloads/song.part")}}]});
        fs::write(
            old.join("media-library.json"),
            serde_json::to_vec(&library).unwrap(),
        )
        .unwrap();
        assert_eq!(prepare_data_dir(&new, &[old.clone()], false).unwrap(), new);
        assert_eq!(
            fs::read(new.join("WebView2/Default/Cookies")).unwrap(),
            b"cookies"
        );
        let migrated: serde_json::Value =
            serde_json::from_slice(&fs::read(new.join("media-library.json")).unwrap()).unwrap();
        assert_eq!(migrated["local"][0]["path"], serde_json::json!(external));
        assert_eq!(
            migrated["jobs"][0]["file"]["path"],
            serde_json::json!(new.join("downloads/song.part"))
        );
        assert!(old.join("downloads/song.part").exists());
        fs::remove_file(new.join("downloads/song.part")).unwrap();
        prepare_data_dir(&new, &[old], false).unwrap();
        assert!(!new.join("downloads/song.part").exists());
    }

    #[test]
    fn existing_settings_are_authoritative() {
        let f = Fixture::new();
        let (old, new) = f.paths();
        fs::create_dir_all(&old).unwrap();
        fs::create_dir_all(&new).unwrap();
        fs::write(old.join("desktop-state.json"), b"old").unwrap();
        fs::write(new.join("desktop-state.json"), b"new").unwrap();
        prepare_data_dir(&new, &[old], false).unwrap();
        assert_eq!(fs::read(new.join("desktop-state.json")).unwrap(), b"new");
    }

    #[test]
    fn settings_json_is_authoritative_and_previous_desktop_directory_migrates() {
        let f = Fixture::new();
        let (old, new) = f.paths();
        fs::create_dir_all(&old).unwrap();
        fs::create_dir_all(&new).unwrap();
        fs::write(old.join("desktop-state.json"), b"old").unwrap();
        fs::write(new.join("settings.json"), b"new").unwrap();
        prepare_data_dir(&new, &[old.clone()], false).unwrap();
        assert!(!new.join("desktop-state.json").exists());
        assert_eq!(fs::read(new.join("settings.json")).unwrap(), b"new");
        fs::remove_file(new.join("settings.json")).unwrap();
        fs::write(old.join("WebView2-profile"), b"profile").unwrap();
        prepare_data_dir(&new, &[old], false).unwrap();
        assert_eq!(fs::read(new.join("WebView2-profile")).unwrap(), b"profile");
    }

    #[test]
    fn fresh_install_and_precreated_destination() {
        let f = Fixture::new();
        let (old, new) = f.paths();
        prepare_data_dir(&new, &[old.clone()], false).unwrap();
        assert!(new.is_dir());
        fs::create_dir_all(old.join("artwork")).unwrap();
        fs::write(old.join("desktop-state.json"), b"{}").unwrap();
        fs::write(old.join("artwork/cover"), b"legacy").unwrap();
        fs::create_dir_all(new.join("artwork")).unwrap();
        fs::write(new.join("artwork/cover"), b"current").unwrap();
        prepare_data_dir(&new, &[old], false).unwrap();
        assert_eq!(fs::read(new.join("desktop-state.json")).unwrap(), b"{}");
        assert_eq!(fs::read(new.join("artwork/cover")).unwrap(), b"current");
    }

    #[test]
    fn retries_failed_migration_even_after_settings_were_copied() {
        let f = Fixture::new();
        let (old, new) = f.paths();
        fs::create_dir_all(old.join("cache")).unwrap();
        fs::create_dir_all(&new).unwrap();
        fs::write(old.join("desktop-state.json"), b"old").unwrap();
        fs::write(old.join("cache/audio"), b"audio").unwrap();
        fs::write(new.join("cache"), b"blocks directory copy").unwrap();
        assert!(prepare_data_dir(&new, &[old.clone()], false).is_err());
        assert!(new.join(PENDING).exists());
        assert!(!new.join(COMPLETE).exists());
        fs::write(new.join("desktop-state.json"), b"already copied").unwrap();
        fs::remove_file(new.join("cache")).unwrap();
        prepare_data_dir(&new, &[old], false).unwrap();
        assert_eq!(fs::read(new.join("cache/audio")).unwrap(), b"audio");
        assert_eq!(
            fs::read(new.join("desktop-state.json")).unwrap(),
            b"already copied"
        );
        assert!(!new.join(PENDING).exists());
    }

    #[test]
    fn smoke_test_never_imports_production_data() {
        let f = Fixture::new();
        let (old, new) = f.paths();
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("desktop-state.json"), b"private").unwrap();
        let smoke = prepare_data_dir(&new, &[old.clone()], true).unwrap();
        assert_eq!(smoke, new.join("smoke-test"));
        assert!(!smoke.join("desktop-state.json").exists());
        fs::create_dir_all(old.join("smoke-test")).unwrap();
        fs::write(old.join("smoke-test/desktop-state.json"), b"test").unwrap();
        prepare_data_dir(&new, &[old], true).unwrap();
        assert_eq!(fs::read(smoke.join("desktop-state.json")).unwrap(), b"test");
    }
}
