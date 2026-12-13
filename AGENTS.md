# MiniMax Studio
Read [README](README.md) and select a [project skill](.agents/SKILLS.md). Keep existing work intact. Use focused checks.
- Voice candidate: dialogue.html, css/dialogue.css, js/dialogue*.mjs and js/production*.mjs. server/dialogue-{server,provider}.mjs handle /api/dialogue/* with generation off by default.
- Legacy workbench: index.html, js/app.js and js/workbench-*.js. server/studio-server.mjs provides zero-quota fixtures. Both servers use server/loopback-http.mjs. Legacy Express auth/works and voice routes fall outside the fixture contract.
- scripts/build_pages.py builds a clean _site/ from the explicit allowlist. scripts/build_offline.py produces the standalone voice HTML.
- No live paid calls without explicit authorization. Protect server/.env, minimax_api_key and server/data/minimax.db.

## Verification commands

| Scope | Command |
|---|---|
| All `tests/*.test.mjs` files, including jsdom | `npm test` |
| Voice workspace jsdom tests only | `npm run test:dom` |
| Puppeteer voice-workspace browser flow | `npm run test:browser` |
| Puppeteer legacy workbench loopback fixture | `npm run test:browser:legacy` |
| Python packaging, offline build & creative tests | `python3 -m unittest discover -s tests -v` |
| Allowlisted Pages artifact build (`_site/`) | `npm run build` |
| Standalone offline voice HTML build | `npm run build:offline` |
| Controlled fixture backend | `npm run studio` |
| Full browser verification for controlled fixtures | `npm run test:browser:studio` |
| Local voice workspace server | `npm run dialogue` |
