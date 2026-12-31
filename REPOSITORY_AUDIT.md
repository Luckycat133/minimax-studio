# Repository audit: current baseline & modular boundary alignment

Reviewed on 2026-12-31 against `dev/2026-12-15` (package version `0.3.4`). The November [fixture release](https://github.com/Luckycat133/minimax-studio/releases/tag/v0.3.1) addressed reproducibility; it did **not** recover the original production service in [issue #2](https://github.com/Luckycat133/minimax-studio/issues/2).

| Finding | Current Disposition |
| --- | --- |
| Missing package manifests | Root `package.json` and `package-lock.json` are present for test/browser tooling. The unused historical `server/package.json` and 139-package lockfile were removed in `v0.3.4` (`80a1705`) because both loopback servers use only Node built-ins. |
| No reproducible default Backend Mode | `npm run studio` serves a loopback-only fixture workbench (`server/studio-server.mjs`). Controlled Backend Mode is the default when its versioned `/api/health` handshake matches, and fails closed when unavailable. No provider key or paid service is used. |
| No zero-quota verification | Offline Node/DOM tests (`npm test`) and three loopback Chromium suites (`test:browser`, `test:browser:studio`, `test:browser:legacy`) cover text, image, video, speech, music, lyrics, dialogue production, timeout, cancellation, backoff, and recovery without provider calls. |
| Persistent browser credentials | Direct Mode is an explicit HTTP loopback experiment (`?mode=direct-experiment`); its key lives in page memory only. Only the legacy session loads historical login tokens. Denied storage does not prevent Direct or Controlled boot; the latter can still recover by GET on the same page. Legacy login falls back to page memory if storage fails, with best-effort removal of both keys on a partial write. |
| Current tree tracks dependencies | Read-only history check on the development branch: 3,531 dependency paths immediately before the removal, zero immediately after, zero tracked now. `git check-ignore --no-index node_modules/probe server/node_modules/probe` matches both. Historical dependency objects remain reachable; no rewrite or backup was performed. |

## CI & Pages publication gate

- `.github/workflows/static.yml` runs on Node 22 with root-only `PUPPETEER_SKIP_DOWNLOAD="true" npm ci` (no `server/` install step) on `main` pull requests, `main` pushes, and pushes to `chore/refactor-redundancy-minimax-studio-20261128-992cf1e`.
- Each CI build executes `npm test`, all three loopback Chromium suites (`npm run test:browser`, `npm run test:browser:studio`, `npm run test:browser:legacy`), `python3 -m unittest discover -s tests -v`, and `python3 scripts/build_pages.py` (packaging the 27 explicitly allowlisted files into `_site`). GitHub Pages deployment runs only on non-PR pushes to `refs/heads/main`.
- `.github/workflows/codeql.yml` scans `javascript-typescript` on `main` and active maintenance branches. The historical [v0.3.0 CI/Pages run](https://github.com/Luckycat133/minimax-studio/actions/runs/45964318622) and [CodeQL run](https://github.com/Luckycat133/minimax-studio/actions/runs/45964318517) remain historical v0.3.0 receipts only.
- The standalone voice-workspace HTML (`npm run build:offline`) remains a separate, network-disabled (`connect-src 'none'`) single-file bundle with SHA-256 inline script/style CSP hashes and opaque-origin `file://` storage fallbacks; it never includes the localhost multimodal service or legacy API clients.

## Controlled Backend Mode recovery (v0.3.1+)

- Real loopback HTTP proxy fixtures inject HTML 429, 502 and 504 responses; polling respects a bounded `Retry-After` or stops automatic retries. An ambiguous submission retains its opaque operation ID and is never retried as a POST.
- An intentionally short chunked WAV response never renders playback or a download. The browser buffers a bounded response, checks declared lengths and WAV chunk/PCM structure, and exposes only verified bytes as a local Blob. Reload and **恢复已有结果** read the same operation without a second generation.
- A 404 for a new submission does not discard an unrelated completed operation. A delayed cancellation failure cannot replace a completed result already presented for that operation. If a refresh of the **currently displayed, verified** WAV finds the remote operation expired, its handle is dropped but the existing local download still works until the page or result changes.
- All successful operation replies are checked for exact ID, known modality, and permitted status; polling retains a known modality while in memory, and DELETE accepts only a terminal acknowledgement. Mismatched responses leave the original operation recoverable, without replaying POST.
- Chromium instruments the default Controlled Backend Mode during faults and recovery: no `localStorage` writes and no credential-bearing or external requests. Only opaque operation IDs may persist in `sessionStorage`.

Use `npm test` and `npm run test:browser:studio` to replay these checks without a paid API. These are fault-injection results against the controlled fixture system, not an online provider or historical backend acceptance claim.

## Workbench mode & modular responsibility boundaries

- **Top-level coordinator (`js/app.js`)**: Thin coordination shell binding DOM elements, theme preference, account-change cleanup, and cross-controller callbacks. Departure from a legacy account resets its editor, including hidden fields and pending reference uploads; signing in preserves drafts entered while signed out.
- **Routing policy (`js/workbench-mode.js`)**: Owns the single fail-closed mode decision (`CONTROLLED_FIXTURE`, `LEGACY_BACKEND`, `DIRECT_EXPERIMENT`, `UNAVAILABLE`). Redirects, non-JSON responses, or unknown service identities resolve to `UNAVAILABLE` and never fall back to Direct Mode.
- **Session, credentials & dispatch (`js/workbench-session.js`)**: Owns `WorkbenchSessionController`, mode status labels, Legacy login/registration validation and logout-in-flight locking (with re-entrancy lock and strict Legacy mode isolation), Direct memory-only key helpers, Controlled Studio recovery button state, and Legacy vs Direct model generation dispatch.
- **Legacy gallery & media normalization (`js/works-gallery.js`)**: Owns `WorksGalleryController` (with out-of-order response sequence guards, captured account identity/session generation across reads and mutations, CSP-safe filter/search listeners, and Legacy mode isolation), legacy `POST /api/works` payload construction, stored work parsing, Base64/URL image validation, and verified-WAV vs legacy/direct audio source resolution.
- **Dynamic parameter panel (`js/config-panel.js`)**: Owns `ConfigPanelController`, conditional field visibility linkage, character-counter states, synchronous lyrics-to-music field transfer, and race-safe/MIME-whitelisted reference image uploads.
- **Result preview & Blob lifecycle (`js/result-viewer.js`)**: Owns `ResultViewer` and `BlobUrlRegistry`, immediately revoking `blob:` URLs on error, reset, or replacement, enforcing safe URL schemes on Lightbox previews, owning verified audio preview identity and refresh-error presentation, and clearing old media, quota, lightbox and remembered lyrics on Legacy account changes.
- **Controlled Studio runner (`js/studio-runner.js`)**: Owns `StudioOperationRunner` (poll, cancel/completion race arbitration, operation-scoped 404 handle cleanup, and button locking) and `runWithLoadingOverlay`. The separate `runProviderGeneration` path captures the originating session and model, rechecks the account after dispatch and quota refresh, and leaves provider work-saving out of the top-level coordinator.
- **Model schemas & adapters (`js/models.js` & `js/model-adapters.js`)**: Separates compact declarative `MODEL_CONFIGS` / `ERROR_CODES` tables (`js/models.js`) from pure request builders, response parsers, numeric coercers, and required/`i2i`/`lyrics` validators (`js/model-adapters.js`).
- **Backend adapters & loopback HTTP helpers (`js/backend-api.js`, `js/api.js`, `server/loopback-http.mjs`)**: `StudioOperationAPI` handles same-origin controlled fixture operations; `BackendAPI` preserves the legacy auth/works/quota facade contract (see [#2](https://github.com/Luckycat133/minimax-studio/issues/2)); `MiniMaxAPI` handles explicit Direct loopback requests; `server/loopback-http.mjs` centralizes loopback Host/Origin checks, bounded UTF-8 JSON parsing, and symlink-safe static serving across `server/studio-server.mjs` and `server/dialogue-server.mjs`.
- **Voice-production state (`js/dialogue-state.mjs` & `js/dialogue.mjs`)**: Separates `localStorage` draft/queue cross-tab conflict guards, interrupted-job `running -> uncertain` recovery transitions, priority queue visibility windowing, CSV/JSON import preview diffing, and provider banner formatting from DOM rendering, while preserving both ES module loading and `scripts/build_offline.py` single-file bundling.

## Dependency & audio-storage cleanup (v0.3.4)

- Audio storage (`js/production-storage.mjs`) shares an in-flight IndexedDB open and releases the connection it owns on version changes or abnormal closure, verified with isolated `fake-indexeddb` concurrency/reopen tests (`tests/production-storage.test.mjs`).
- Production queue batch enqueueing (`js/production-queue.mjs`) indexes active job identities once per batch while preserving insertion order, recovery operation IDs, and explicit retries of terminal jobs.

## Still open, outside this maintenance scope

- A path-history check on this development branch finds no tracked revision of `server/server.js`; this is not evidence about uninspected backups or other refs. The original `server/server.js` and its authentication/works server implementation remain unrecovered ([#2](https://github.com/Luckycat133/minimax-studio/issues/2)). Neither `server/studio-server.mjs` nor `/api/dialogue/*` replaces that historical production service.
- Local fixture and packaging checks do not validate live provider model versions, entitlements, billing, or generation quality.
- Public Git history and past release artifacts remain unchanged. Any historical dependency/data rewrite requires a separately approved backup and history-cleanup plan.
