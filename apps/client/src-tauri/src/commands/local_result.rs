use std::{
    env,
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use tauri::{AppHandle, Manager};

use crate::models::{SaveLocalResultRequest, SaveLocalResultResponse};

const RESULT_DIRECTORY_NAME: &str = "room-results";
const INSTANCE_ID_ENV_KEY: &str = "INFINITAS_INSTANCE_ID";
const REPLACE_RETRY_ATTEMPTS: usize = 5;
const REPLACE_RETRY_DELAY_MS: u64 = 25;

static ATOMIC_WRITE_SEQ: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
pub fn save_local_result_json(
    app: AppHandle,
    request: SaveLocalResultRequest,
) -> Result<SaveLocalResultResponse, String> {
    let base_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Failed to resolve app local data directory: {error}"))?;

    let result_dir = build_result_directory(&base_dir);
    fs::create_dir_all(&result_dir)
        .map_err(|error| format!("Failed to create result directory: {error}"))?;

    let file_path = result_dir.join(build_result_file_name(&request));
    write_json_atomic(&file_path, &request.json_text, "result")?;

    Ok(SaveLocalResultResponse {
        file_path: file_path.to_string_lossy().into_owned(),
    })
}

fn build_result_directory(base_dir: &Path) -> PathBuf {
    let result_dir = base_dir.join(RESULT_DIRECTORY_NAME);
    let Ok(instance_id) = env::var(INSTANCE_ID_ENV_KEY) else {
        return result_dir;
    };

    let trimmed = instance_id.trim();
    if trimmed.is_empty() {
        return result_dir;
    }

    result_dir.join(sanitize_file_component(trimmed))
}

fn build_result_file_name(request: &SaveLocalResultRequest) -> String {
    let room_id = sanitize_file_component(&request.room_id);
    let created_at = sanitize_file_component(
        request
            .created_at
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .unwrap_or("unspecified"),
    );

    format!("{created_at}-{room_id}.json")
}

fn sanitize_file_component(value: &str) -> String {
    let sanitized: String = value
        .chars()
        .map(|character| match character {
            'a'..='z' | 'A'..='Z' | '0'..='9' => character,
            _ => '-',
        })
        .collect();

    let trimmed = sanitized.trim_matches('-');
    if trimmed.is_empty() {
        "result".to_string()
    } else {
        trimmed.to_string()
    }
}

pub(super) fn write_json_atomic(
    file_path: &Path,
    json_text: &str,
    label: &str,
) -> Result<(), String> {
    let temp_path = build_sibling_path(file_path, "tmp");
    let normalized = json_text.replace("\r\n", "\n");

    let write_result = (|| -> io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(normalized.as_bytes())?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(error) = write_result {
        let _ = fs::remove_file(&temp_path);
        return Err(format!("Failed to write temp {label} file: {error}"));
    }

    replace_file_with_backup(&temp_path, file_path, label, rename_with_retry)
}

fn replace_file_with_backup<F>(
    temp_path: &Path,
    file_path: &Path,
    label: &str,
    mut finalize_rename: F,
) -> Result<(), String>
where
    F: FnMut(&Path, &Path) -> io::Result<()>,
{
    let mut backup_path: Option<PathBuf> = None;
    if file_path.exists() {
        let candidate_backup = build_sibling_path(file_path, "bak");
        if let Err(error) = rename_with_retry(file_path, &candidate_backup) {
            let _ = fs::remove_file(temp_path);
            return Err(format!("Failed to back up existing {label} file: {error}"));
        }
        backup_path = Some(candidate_backup);
    }

    if let Err(error) = finalize_rename(temp_path, file_path) {
        let _ = fs::remove_file(temp_path);
        if let Some(ref backup) = backup_path {
            if let Err(rollback_error) = rename_with_retry(backup, file_path) {
                return Err(format!(
                    "Failed to finalize {label} file: {error} (rollback failed: {rollback_error})"
                ));
            }
        }
        return Err(format!("Failed to finalize {label} file: {error}"));
    }

    if let Some(backup) = backup_path {
        let _ = fs::remove_file(&backup);
    }

    Ok(())
}

fn is_transient_lock_error(error: &io::Error) -> bool {
    matches!(error.raw_os_error(), Some(32) | Some(33))
        || error.kind() == io::ErrorKind::PermissionDenied
}

fn rename_with_retry(from: &Path, to: &Path) -> io::Result<()> {
    let mut last_error: Option<io::Error> = None;
    for attempt in 0..REPLACE_RETRY_ATTEMPTS {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(error) if is_transient_lock_error(&error) && attempt + 1 < REPLACE_RETRY_ATTEMPTS => {
                last_error = Some(error);
                thread::sleep(Duration::from_millis(
                    REPLACE_RETRY_DELAY_MS * (attempt as u64 + 1),
                ));
            }
            Err(error) => return Err(error),
        }
    }

    Err(last_error.unwrap_or_else(|| io::Error::new(io::ErrorKind::Other, "rename failed")))
}

fn build_sibling_path(file_path: &Path, suffix: &str) -> PathBuf {
    let file_name = file_path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("result.json");
    let seq = ATOMIC_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);

    file_path.with_file_name(format!(
        "{file_name}.{suffix}.{}.{timestamp}.{seq}",
        std::process::id()
    ))
}

#[cfg(test)]
mod tests {
    use super::{is_transient_lock_error, replace_file_with_backup, write_json_atomic};
    use std::{
        fs,
        io,
        time::{SystemTime, UNIX_EPOCH},
    };

    fn make_temp_dir(name: &str) -> std::path::PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "infinitas-local-result-{name}-{}-{unique}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn write_json_atomic_replaces_existing_file_and_cleans_up_siblings() {
        let dir = make_temp_dir("replace");
        let target = dir.join("room-1.json");

        write_json_atomic(&target, "{\"v\":1}\r\n", "result").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"v\":1}\n");

        write_json_atomic(&target, "{\"v\":2}\r\n", "result").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"v\":2}\n");

        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["room-1.json".to_string()]);

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn replace_file_with_backup_restores_original_on_finalize_failure() {
        let dir = make_temp_dir("rollback");
        let target = dir.join("room-1.json");
        let temp = dir.join("room-1.json.tmp");
        fs::write(&target, "{\"v\":1}\n").unwrap();
        fs::write(&temp, "{\"v\":2}\n").unwrap();

        let result = replace_file_with_backup(&temp, &target, "result", |_from, _to| {
            Err(io::Error::new(io::ErrorKind::PermissionDenied, "simulated lock"))
        });

        assert!(result.is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"v\":1}\n");
        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["room-1.json".to_string()]);

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn is_transient_lock_error_recognizes_sharing_and_lock_violations() {
        assert!(is_transient_lock_error(&io::Error::from_raw_os_error(32)));
        assert!(is_transient_lock_error(&io::Error::from_raw_os_error(33)));
        assert!(is_transient_lock_error(&io::Error::new(
            io::ErrorKind::PermissionDenied,
            "locked",
        )));
        assert!(!is_transient_lock_error(&io::Error::new(
            io::ErrorKind::NotFound,
            "missing",
        )));
    }
}
