use hyper::body::Bytes;
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};

const HTML: &str = "overlay.html";
const MANIFEST: &str = "asset-manifest.json";
const WORKER: &str = include_str!("../../../src/features/overlay/overlay-worker.js");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Chunk {
    file: String,
    #[serde(default)]
    css: Vec<String>,
    #[serde(default)]
    imports: Vec<String>,
    #[serde(default)]
    dynamic_imports: Vec<String>,
}

pub struct OverlayAssets {
    files: BTreeMap<String, Bytes>,
    pub revision: String,
}

impl OverlayAssets {
    pub fn load(app: &tauri::App) -> Result<Self, String> {
        let resolver = app.asset_resolver();
        Self::from_build(|path| {
            // Bundled resolution can fall back to index.html for a missing key.
            // With a dev URL and custom protocol disabled, it reads the dist directory.
            if cfg!(not(feature = "custom-protocol")) && app.config().build.dev_url.is_some()
                || resolver
                    .iter()
                    .any(|(key, _)| key.trim_start_matches('/') == path)
            {
                return resolver
                    .get(path.into())
                    .map(|asset| Bytes::from(asset.bytes));
            }
            None
        })
    }

    pub(super) fn from_build(read: impl Fn(&str) -> Option<Bytes>) -> Result<Self, String> {
        let required = |path: &str| read(path).ok_or_else(|| format!("Missing OBS asset: {path}"));
        let manifest: HashMap<String, Chunk> =
            serde_json::from_slice(&required(MANIFEST)?).map_err(|error| error.to_string())?;
        let mut files = BTreeMap::from([("/overlay".into(), required(HTML)?)]);
        let mut visited = HashSet::new();
        let mut pending = vec![HTML];
        while let Some(key) = pending.pop() {
            if !visited.insert(key) {
                continue;
            }
            let chunk = manifest
                .get(key)
                .ok_or_else(|| format!("Missing OBS entry: {key}"))?;
            for path in std::iter::once(&chunk.file).chain(&chunk.css) {
                if !is_static_asset(path) {
                    return Err("Invalid OBS asset path.".into());
                }
                files.insert(format!("/{path}"), required(path)?);
            }
            pending.extend(
                chunk
                    .imports
                    .iter()
                    .chain(&chunk.dynamic_imports)
                    .map(String::as_str),
            );
        }

        let mut fingerprint = DefaultHasher::new();
        files.hash(&mut fingerprint);
        WORKER.hash(&mut fingerprint);
        let revision = format!("{:016x}", fingerprint.finish());
        let paths =
            serde_json::to_string(&files.keys().collect::<Vec<_>>()).expect("paths serialize");
        files.insert(
            "/overlay-worker.js".into(),
            Bytes::from(format!(
                "const revision = '{revision}';\nconst paths = {paths};\n{WORKER}"
            )),
        );
        Ok(Self { files, revision })
    }

    pub fn get(&self, path: &str) -> Option<(&'static str, Bytes)> {
        let bytes = self.files.get(path)?;
        let mime = if path == "/overlay" {
            "text/html; charset=utf-8"
        } else if path.ends_with(".css") {
            "text/css; charset=utf-8"
        } else {
            "text/javascript; charset=utf-8"
        };
        Some((mime, bytes.clone()))
    }
}

fn is_static_asset(path: &str) -> bool {
    path.strip_prefix("assets/").is_some_and(|filename| {
        (filename.ends_with(".js") || filename.ends_with(".css"))
            && filename
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b".-_".contains(&byte))
    })
}
