# Agent entry

Read `README.md` and `.agents/SKILLS.md` before substantive work. Use the project-local Skill whose trigger matches the task. Preserve existing work, keep changes scoped, and run focused checks proportional to the change.

## Repository entry points & boundaries

- **Voice-production workspace (active candidate)**: `dialogue.html`, `css/dialogue.css`, `css/components.css`, `js/dialogue.mjs`, `js/dialogue-core.mjs`, `js/dialogue-state.mjs`, `js/production-core.mjs`, `js/production-storage.mjs`, `js/production-queue.mjs`.
- **Loopback speech & fixture services**: `server/dialogue-server.mjs`, `server/dialogue-provider.mjs` (`/api/dialogue/*`, generation disabled by default), `server/studio-server.mjs` (zero-quota multimodal fixtures), and shared `server/loopback-http.mjs`.
- **Packaging scripts**: `scripts/build_pages.py` (29-file explicit public allowlist into fresh `_site/`) and `scripts/build_offline.py` (standalone offline voice-workspace HTML).
- **Multimodal workbench**: `index.html`, `js/app.js`, `js/workbench-generation.js`, `js/workbench-mode.js`, `js/workbench-session.js`, `js/works-gallery.js`, `js/config-panel.js`, `js/result-viewer.js`, `js/studio-runner.js`, `js/model-adapters.js`, `js/models.js`, `js/api.js`, `js/backend-api.js`, `js/templates.js`, `js/utils.js`. Legacy auth/works routes (from the removed Express server) and the separate `/api/dialogue/*` are not part of the controlled fixture contract.
- **Safety boundary**: Never trigger live paid MiniMax API calls or expose real API keys (`server/.env`, `minimax_api_key`, `server/data/minimax.db`) unless explicitly authorized.

## Verification commands

| Scope | Command |
|---|---|
| All `tests/*.test.mjs` files, including jsdom | `npm test` |
| Voice workspace jsdom tests only | `npm run test:dom` |
| Puppeteer voice-workspace browser flow | `npm run test:browser` |
| Puppeteer legacy workbench loopback fixture | `npm run test:browser:legacy` |
| Python packaging, offline build & creative tests | `python3 -m unittest discover -s tests -v` |
| Python lint & static checks (CI) | `uvx ruff==0.9.10 check scripts tests .agents/skills/minimax-studio-creative/scripts` |
| Allowlisted Pages artifact build (`_site/`) | `npm run build` |
| Standalone offline voice HTML build | `npm run build:offline` |
| Controlled fixture backend | `npm run studio` |
| Full browser verification for controlled fixtures | `npm run test:browser:studio` |
| Local voice workspace server | `npm run dialogue` |
