---
name: minimax-studio-maintenance
description: Maintain, debug, build, and verify MiniMax Studio's game dialogue voice-production workspace, loopback-only speech service, static/offline packaging scripts, and legacy multimodal workbench boundaries.
---

# MiniMax Studio Maintenance

Check the current tree before acting on historical audit claims. This repository
contains two strictly separated surfaces:

1. **Voice-production workspace (active candidate)**: `dialogue.html`,
   `css/dialogue.css`, `js/dialogue.mjs`, `js/dialogue-core.mjs`,
   `js/dialogue-state.mjs`, `js/production-core.mjs`, `js/production-storage.mjs`,
   `js/production-queue.mjs`, served locally by the loopback-only speech
   service (`server/dialogue-server.mjs`, `server/dialogue-provider.mjs`,
   `server/loopback-http.mjs`).
2. **Legacy multimodal workbench (maintenance mode)**: `index.html`,
   `css/styles.css`, `css/themes.css`, `js/app.js`, `js/workbench-mode.js`,
   `js/workbench-session.js`, `js/works-gallery.js`, `js/config-panel.js`,
   `js/result-viewer.js`, `js/studio-runner.js`, `js/workbench-generation.js`, `js/model-adapters.js`,
   `js/api.js`, `js/backend-api.js`, `js/models.js`, `js/templates.js`,
   `js/utils.js`, `js/polyfills.js`. See [references/legacy-media.md](references/legacy-media.md)
   when working on legacy Direct Mode, Backend Mode, or media retry/download flows.

A skill or documentation update does not activate deployment or authorize paid
MiniMax generation.

## Build and test entry points

- The table in [AGENTS.md](../../../AGENTS.md) lists the project commands. Run `npm test` for all unit and DOM suites. For a focused voice workspace DOM check, use `npm run test:dom`.
- For Chromium, use `npm run test:browser` for voice recording and standalone HTML, `npm run test:browser:legacy` for the legacy UI, and `npm run test:browser:studio` for the controlled multimodal service and its proxy recovery flow.
- Start the voice workspace with `npm run dialogue`. Its loopback `/api/dialogue/*` service requires explicit enablement and a budget for live speech. Start the multimodal workbench with `npm run studio` for local fixtures. The historical `server/server.js` auth/works backend remains absent.
- `npm run build` packages the exact `PUBLIC_FILES` allowlist in `scripts/build_pages.py` into a fresh `_site/`. Run `python3 -m unittest discover -s tests -v` after changing public assets, the standalone HTML builder or the creative helpers.
- `npm run build:offline` creates the standalone HTML. To select another fresh filename, run `python3 scripts/build_offline.py <output.html>`.

## Verification & safety rules

- **Synthetic / loopback first**: Run `npm test`,
  `npm run test:browser`, `npm run test:browser:legacy`, `npm run test:browser:studio`, and
  `python3 -m unittest discover -s tests -v` using synthetic WAV fixtures and
  loopback mocks. Never trigger live paid MiniMax requests unless explicitly
  authorized for that scope and cost.
- **Credential & user-data hygiene**: Saved browser credentials
  (`minimax_api_key`), `server/.env`, and any local `server/data/minimax.db` are
  user data, not fixtures. Never print, copy, or embed keys into scripts,
  screenshots, reports, or offline/Pages builds.
- **Honest status reporting**: Report the exact commands executed and pass/fail
  evidence. Synthetic/loopback browser passes do not establish live MiniMax
  entitlement, audio quality, billing behavior, or deployed Pages verification.
- **Legacy workbench details**: Load [references/legacy-media.md](references/legacy-media.md)
  before modifying `index.html`, `js/app.js`, `js/api.js`, `js/backend-api.js`,
  or `js/models.js`.
