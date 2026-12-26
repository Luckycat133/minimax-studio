# Changelog

All notable changes to MiniMax Studio are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Version history is reconstructed from the repository's git milestones starting
at `0.1.0`.

## [Unreleased]

### Changed
- Align `server/studio-server.mjs` static asset allowlist (`ASSETS`) with the 29-file Pages allowlist in `scripts/build_pages.py`.
- Re-export `DANGEROUS_KEYS` and `hasDangerousKey` in `server/loopback-http.mjs` from `js/production-core.mjs` for shared loopback prototype-key validation.
- Inject storage access in `BackendAPI` (`js/backend-api.js`) and remove the implicit global `app` fallback on session expiry.
- Harden loopback HTTP `Content-Length` framing, recursive prototype-key checks, `Utils.showToast` timer cleanup, and fail-closed anchors in `scripts/build_offline.py` (`b17fe4f`, `2c4b8f8`, `2311a79`, `655bde7`, `f355fb3`).
- Decompose `js/app.js` into focused modules (`config-panel.js`, `result-viewer.js`, `studio-runner.js`, `workbench-session.js`, `works-gallery.js`), separate `model-adapters.js` from `models.js`, and extract `dialogue-state.mjs`.
- Add `ruff.toml` with pinned `ruff==0.9.10` static checks and sync `AGENTS.md` / reference docs.

## [0.3.4] - 2026-12-02

- Remove the unused historical backend package and lockfile (15 direct dependencies,
  139 installed packages) and its CI installation. Both current loopback services
  continue using only Node built-ins; the legacy auth/works backend remains absent.
- Share in-flight IndexedDB opens across concurrent audio reads and writes. Release
  the actual owned connection on version changes and clear stale cached connections
  after abnormal closure so saved recordings can be reopened.
- Correct the public asset count and remove an obsolete missing-manifest comment.

## [0.3.3] - 2026-11-29

- Omit missing or invalid creation dates instead of displaying `Invalid Date`.
- Legacy My Works now combines type and text filters against the complete fetched collection. Clearing filters restores all remaining works, including entries without a title or prompt.
- Filtering updates only gallery items, preserving input focus and usable controls even when no works match. Favorite, delete, and reopening the gallery retain active filters while refreshing the source on fetch.
- Add loopback Chromium and jsdom regressions for continuous typing, combined/empty filters, favorite/delete, failed updates, and refreshed/empty collections. These checks do not restore or validate the missing historical works backend.

## [0.3.2] - 2026-11-29

- Audio archives reuse the checksum of each shared recording on export and verify each archived file on restore. Direct and backend generation now share the same result renderer.
- The standalone HTML builder creates its output exclusively, including when a dangling symlink or another simultaneous build occupies the destination.

## [0.3.1] - 2026-11-28

- Classify proxy 429/502/504 errors even when their bodies are HTML; bound read-only retries and preserve ambiguous submissions for explicit recovery.
- Refuse truncated WAV responses before attaching playback or download. Recover byte-verified audio by reopening the original operation.
- Exercise the default zero-quota UI through a fault-injecting loopback server and assert no credential or localStorage writes.


## [0.3.0] - 2026-11-27

### Added
- Loopback-only multimodal backend default with deterministic fixtures for text,
  image, video, speech, music and lyrics; operation polling, cancellation and
  download recovery without resubmitting generation.

### Changed
- Direct Mode is explicit, loopback-only and memory-only. Static Pages fail
  closed when the controlled backend is unavailable.
- Clean npm installation and offline multimodal contracts now gate the Pages build.

## [0.2.1] - 2026-11-11

### Changed
- **CI workflow updates**: Bumped GitHub Actions dependencies including `github/codeql-action` and `static.yml` workflow actions (#11, #14).

### Fixed
- **Server dependency security (`f43cad2`)**: Resolved remaining npm audit vulnerabilities in `server/package.json` and `server/package-lock.json`.

### Removed
- **Tracked dependency trees (`7cbcc4a`)**: Untracked root and `server/` `node_modules` directories from Git.

### Docs
- **AI & LLM documentation (GEO) (#15)**: Added `llms.txt` and `llms-full.txt` following the `llmstxt.org` specification and linked them from `README.md` (`4d0f58e`).

## [0.2.0] - 2026-10-25

### Added
- **Game dialogue voice-production workspace (#13)**: Added `dialogue.html`, `css/dialogue.css`, `js/dialogue.mjs`, `js/dialogue-core.mjs`, `js/production-core.mjs`, `js/production-storage.mjs`, and `js/production-queue.mjs` for CSV import, cast voice configuration, WAV take attachment/playback/review, and validated ZIP export (`72fb79d`).
- **Loopback-only guarded speech service (#13)**: Added `server/dialogue-server.mjs` and `server/dialogue-provider.mjs` exposing `/api/dialogue/*` routes with strict CSP, payload limits, and generation disabled by default.
- **Offline HTML bundle & test suites (#13)**: Added `scripts/build_offline.py` for standalone offline voice-workspace builds, expanded `scripts/build_pages.py` allowlist to 17 public assets, and added `node --test`, jsdom DOM, and Puppeteer browser test scripts to `package.json`.
- **Workspace documentation (#13)**: Added `OFFLINE_WORKFLOW.md`, `docs/PROVIDER_INTEGRATION.md`, and `docs/BROWSER_QA_RUNBOOK.md`.

### Changed
- **Project agent rules & maintenance skill (`e061f76`)**: Updated `.agents/SKILLS.md`, `AGENTS.md`, and project-scoped skills including `minimax-studio-maintenance`.

## [0.1.3] - 2026-09-30

### Changed
- **Allowlisted GitHub Pages build (#12)**: Restricted `.github/workflows/static.yml` via `scripts/build_pages.py` and `tests/test_pages_build.py` to package only explicitly reviewed public frontend assets instead of the repository root (`4968a62`).
- **Dependabot configuration (`5796eff`, #10)**: Updated `github/codeql-action` and dropped the npm ecosystem from `.github/dependabot.yml`.

### Fixed
- **Dependency audit remediation (`b514dd3`, `57015cc`)**: Rebuilt root `package.json` and `server/package.json` from lockfiles and resolved high-severity `npm audit` findings.

### Removed
- **Tracked runtime database (`4968a62`, #12)**: Removed tracked `server/data/minimax.db` from the repository and updated `.gitignore`.

## [0.1.2] - 2026-07-28

### Added
- **Security automation**: Added `.github/dependabot.yml` with monthly grouped updates (`f694cf2`, `7dd36bf`) and `.github/workflows/codeql.yml` targeting `javascript-typescript` (`71bb0d9`, `7401eee`).
- **Project documentation & audit**: Added `README.md` (`6854c9f`) and documented reproducibility and backend-source blockers in `docs/archive/repository-audit.md` (`a590119`).

### Changed
- **GitHub Actions updates (#4–#8)**: Bumped `github/codeql-action`, `actions/deploy-pages`, `actions/upload-pages-artifact`, `actions/configure-pages`, and `actions/checkout` (`2af7593`–`8f34d21`).

### Removed
- **Sensitive local files (`b8f0bf6`)**: Added `.gitignore` and untracked `.env` and `:memory:` database artifacts.

## [0.1.1] - 2026-06-27

### Added
- **Project-level agent skills (#1)**: Added `puppeteer-automation` skill across `.agents/skills/`, `.claude/skills/`, and `.codex/skills/` with `skills-lock.json` (`a5fefd9`, `856276f`).
- **Browser test report**: Added `docs/archive/browser-test-report.md` (`f534dbd`).

### Changed
- **Workspace updates**: Updated `js/app.js` and synced local workspace branches (`94255b4`, `2bd49b8`, `b9a7619`).

## [0.1.0] - 2026-05-04

### Added
- **Initial MiniMax Studio static workbench (`68438fb`)**: Created `index.html`, `css/styles.css`, `css/themes.css`, `js/app.js`, `js/api.js`, `js/backend-api.js`, `js/models.js`, `js/templates.js`, `js/utils.js`, and `js/polyfills.js`.
- **GitHub Pages workflow (`1940082`)**: Added `.github/workflows/static.yml` for static site deployment.
