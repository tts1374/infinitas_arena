# Tauri updater configuration

The updater settings in [tauri.conf.json](./tauri.conf.json) contain the trusted public key, the Windows install mode, and an empty endpoint list for local development. The frontend resolves its updater target from `VITE_UPDATER_TARGET` or `?updateTarget=...`, defaulting to `windows-x86_64`.

[Release Desktop](../../../.github/workflows/release-desktop.yml) sets this endpoint at build time through `TAURI_CONFIG`:

```text
https://github.com/tts1374/infinitas_arena/releases/latest/download/latest.json
```

Each GitHub Release publishes `app.msi`, `app.msi.sig`, and `latest.json` together. The static manifest includes the contents of `app.msi.sig` and the versioned installer URL `https://github.com/tts1374/infinitas_arena/releases/download/v<version>/app.msi`. Release builds require `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and `CLOUDFLARE_WORKERS_SUBDOMAIN` for the production API URL.

The shipped v2.0.0 and v2.0.1 clients still fetch R2's `channels/stable/latest.json`. After the GitHub public asset check succeeds, the workflow copies the verified manifest to that R2 path. Both feeds point to the same GitHub-hosted installer and use a signature that the shipped clients can verify. The bridge can be removed after `MIN_SUPPORTED_CLIENT_VERSION` is raised to a release that uses the GitHub updater endpoint.

See the [desktop release checklist](../../../docs/release_preflight_checklist.md#41-desktop-updater-release) for the bridge's variables and secrets, dry-run, and retry steps.
