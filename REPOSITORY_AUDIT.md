# Repository audit: current baseline & modular boundary alignment

Reviewed baseline: `v0.3.4` (`main` `8bfe7e95` merged with active refactor branch `chore/refactor-redundancy-minimax-studio-20261128-992cf1e`). This updates the [v0.3.1](https://github.com/Luckycat133/minimax-studio/releases/tag/v0.3.1) (`3fdbb37e`, [#20](https://github.com/Luckycat133/minimax-studio/pull/20)) follow-up to the 2026-07-18 reproducibility findings in [#2](https://github.com/Luckycat133/minimax-studio/issues/2).

| Finding | Current Disposition |
| --- | --- |
| Missing package manifests | Root `package.json` and `package-lock.json` are present for test/browser tooling. The unused historical `server/package.json` and 139-package lockfile were removed in `v0.3.4` (`80a1705`) because both loopback servers use only Node built-ins. |
| No reproducible default Backend Mode | `npm run studio` serves a loopback-only fixture workbench (`server/studio-server.mjs`). Controlled Backend Mode is the default when its versioned `/api/health` handshake matches, and fails closed when unavailable. No provider key or paid service is used. |
| No zero-quota verification | Offline Node/DOM tests (`npm test`) and three loopback Chromium suites (`test:browser`, `test:browser:studio`, `test:browser:legacy`) cover text, image, video, speech, music, lyrics, dialogue production, timeout, cancellation, backoff, and recovery without provider calls. |
| Persistent browser credentials | Direct Mode is an explicit HTTP loopback experiment (`?mode=direct-experiment`); its key lives in page memory only. Existing historical storage values are neither read nor erased by the controlled operation client. |
| Current tree tracks dependencies | Root and server `node_modules` were untracked in `7cbcc4a`; ignore rules prevent recurrence. Historical git trees remain unchanged. |

## CI & Pages publication gate

- `.github/workflows/static.yml` runs on Node 22 with root-only `PUPPETEER_SKIP_DOWNLOAD="true" npm ci` (no `server/` install step) on `main` pull requests, `main` pushes, and pushes to `chore/refactor-redundancy-minimax-studio-20261128-992cf1e`.
- Each CI build executes `npm test`, all three loopback Chromium suites (`npm run test:browser`, `npm run test:browser:studio`, `npm run test:browser:legacy`), `python3 -m unittest discover -s tests -v`, and `python3 scripts/build_pages.py` (packaging the 23 explicitly allowlisted files into `_site`). GitHub Pages deployment runs only on non-PR pushes to `refs/heads/main`.
- `.github/workflows/codeql.yml` scans `javascript-typescript` on `main` and active maintenance branches. The historical [v0.3.0 CI/Pages run](https://github.com/Luckycat133/minimax-studio/actions/runs/45964318622) and [CodeQL run](https://github.com/Luckycat133/minimax-studio/actions/runs/45964318517) remain historical v0.3.0 receipts only.
- The standalone voice-workspace HTML (`npm run build:offline`) remains a separate, network-disabled (`connect-src 'none'`) single-file bundle with SHA-256 inline script/style CSP hashes; it never includes the localhost multimodal service or legacy API clients.

## Controlled Backend Mode recovery (v0.3.1+)

- Real loopback HTTP proxy fixtures inject HTML 429, 502 and 504 responses; polling respects a bounded `Retry-After` or stops automatic retries. An ambiguous submission retains its opaque operation ID and is never retried as a POST.
- An intentionally short chunked WAV response never renders playback or a download. The browser buffers a bounded response, checks declared lengths and WAV chunk/PCM structure, and exposes only verified bytes as a local Blob. Reload and **恢复已有结果** read the same operation without a second generation.
- Chromium instruments the default Controlled Backend Mode during faults and recovery: no `localStorage` writes and no credential-bearing or external requests. Only opaque operation IDs may persist in `sessionStorage`.

Use `npm test` and `npm run test:browser:studio` to replay these checks without a paid API. These are fault-injection results against the controlled fixture system, not an online provider or historical backend acceptance claim.

## Workbench mode & modular responsibility boundaries

- **Routing policy (`js/workbench-mode.js`)**: Owns the single fail-closed mode decision (`CONTROLLED_FIXTURE`, `LEGACY_BACKEND`, `DIRECT_EXPERIMENT`, `UNAVAILABLE`). Redirects, non-JSON responses, or unknown service identities resolve to `UNAVAILABLE` and never fall back to Direct Mode.
- **Session, credentials & dispatch (`js/workbench-session.js`)**: Separates mode status labels, Legacy login/registration validation, Direct memory-only key helpers, Controlled Studio recovery button state, and Legacy vs Direct model generation dispatch from DOM event wiring.
- **Legacy gallery & media normalization (`js/works-gallery.js`)**: Isolates non-destructive **我的作品** type/query filtering, favorite/delete list updates, legacy `POST /api/works` payload construction, stored work parsing, Base64/URL image validation, and verified-WAV vs legacy/direct audio source resolution.
- **Model schemas & parameter validation (`js/models.js`)**: Deduplicates modality option lists, audio parameter builders, and `base_resp` parsers, and owns pure parameter coercion, reset defaults, conditional visibility, and required/`i2i` validation.
- **Backend adapters (`js/backend-api.js` & `js/api.js`)**: `StudioOperationAPI` handles same-origin controlled fixture operations; `BackendAPI` preserves the legacy auth/works/quota facade contract (see [#2](https://github.com/Luckycat133/minimax-studio/issues/2)); `MiniMaxAPI` handles explicit Direct loopback requests.
- **Voice-production state (`js/dialogue-state.mjs` & `js/dialogue.mjs`)**: Separates `localStorage` draft/queue cross-tab conflict guards, interrupted-job `running -> uncertain` recovery transitions, priority queue visibility windowing, CSV/JSON import preview diffing, and provider banner formatting from DOM rendering, while preserving both ES module loading and `scripts/build_offline.py` single-file bundling.

## Dependency & audio-storage cleanup (v0.3.4)

- Audio storage (`js/production-storage.mjs`) shares an in-flight IndexedDB open and releases the connection it owns on version changes or abnormal closure, verified with isolated `fake-indexeddb` concurrency/reopen tests (`tests/production-storage.test.mjs`).
- Production queue batch enqueueing (`js/production-queue.mjs`) indexes active job identities once per batch while preserving insertion order, recovery operation IDs, and explicit retries of terminal jobs.

## Still open, outside this maintenance scope

- The original `server/server.js` and its authentication/works server implementation remain unrecovered ([#2](https://github.com/Luckycat133/minimax-studio/issues/2)). Neither `server/studio-server.mjs` nor `/api/dialogue/*` replaces that historical production service.
- Local fixture and packaging checks do not validate live provider model versions, entitlements, billing, or generation quality.
- Public Git history and past release artifacts remain unchanged. Any historical dependency/data rewrite requires a separately approved backup and history-cleanup plan.
