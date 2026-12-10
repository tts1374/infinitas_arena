use std::{
    env,
    path::{Path, PathBuf},
};

pub(crate) fn path_key(path: &Path) -> String {
    let normalized = path
        .canonicalize()
        .unwrap_or_else(|_| resolve_path_from_ancestor(path))
        .to_string_lossy()
        .replace('/', "\\");

    normalized
        .strip_prefix("\\\\?\\UNC\\")
        .map(|remainder| format!("\\\\{remainder}"))
        .or_else(|| normalized.strip_prefix("\\\\?\\").map(str::to_string))
        .unwrap_or(normalized)
        .to_lowercase()
}

fn resolve_path_from_ancestor(path: &Path) -> PathBuf {
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        env::current_dir()
            .map(|current_dir| current_dir.join(path))
            .unwrap_or_else(|_| path.to_path_buf())
    };

    for ancestor in absolute.ancestors().skip(1) {
        let Ok(canonical) = ancestor.canonicalize() else {
            continue;
        };
        if canonical.is_dir() {
            let suffix = absolute
                .strip_prefix(ancestor)
                .expect("ancestor is a prefix of the path");
            return canonical.join(suffix);
        }
    }

    absolute
}

#[cfg(test)]
mod tests {
    use super::path_key;
    use std::{
        env, fs,
        path::{Path, PathBuf},
        time::{SystemTime, UNIX_EPOCH},
    };

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = env::temp_dir().join(format!("path-key-{}-{nanos}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn missing_relative_path_matches_absolute_path() {
        let relative = Path::new("MissingPathKeyDirectory/MissingFile.JSON");
        let absolute = env::current_dir().unwrap().join(relative);

        assert!(path_key(relative).ends_with("\\missingpathkeydirectory\\missingfile.json"));
        assert_eq!(path_key(relative), path_key(&absolute));
    }

    #[cfg(any(windows, unix))]
    #[test]
    fn missing_files_under_directory_alias_keep_their_keys_after_creation() {
        let root = TempDir::new();
        let target = root.0.join("target-dir");
        let alias = root.0.join("alias-dir");
        fs::create_dir(&target).unwrap();

        #[cfg(windows)]
        {
            // A junction works on Windows CI without enabling Developer Mode.
            let output = std::process::Command::new("cmd.exe")
                .args(["/D", "/C", "mklink", "/J", "alias-dir", "target-dir"])
                .current_dir(&root.0)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "mklink failed: {}",
                String::from_utf8_lossy(&output.stderr)
            );
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&target, &alias).unwrap();

        for suffix in ["Score.JSON", "Missing/Nested/Score.JSON"] {
            let aliased_file = alias.join(suffix);
            let target_file = target.join(suffix);
            assert!(!aliased_file.exists());
            let before = path_key(&aliased_file);

            fs::create_dir_all(target_file.parent().unwrap()).unwrap();
            fs::write(&target_file, "{}").unwrap();

            assert_eq!(before, path_key(&aliased_file));
            assert_eq!(before, path_key(&target_file));
        }
    }
}
