# Project skills

Use the matching project skill in `.agents/skills/` first. Add specialists only as needed. Follow the user and repository rules.

| Skill | Use here for |
|---|---|
| `minimax-studio-creative` | Use MiniMax MMX with a subscription key or Agensi, and create, revise, and deliver shared media projects |
| `minimax-studio-maintenance` | Voice-production workspace (`dialogue.html`), loopback speech service (`server/dialogue-server.mjs`), packaging scripts (`build_pages.py`, `build_offline.py`), `node --test` / Puppeteer verification, and legacy workbench boundaries |
| `puppeteer-automation` | Existing Puppeteer browser automation workflow (`tests/dialogue.browser.mjs`, `tests/legacy.browser.mjs`) |
| [github-actions](skills/github-actions/SKILL.md) | Static Pages publishing (`.github/workflows/static.yml`) and CodeQL security workflows |
| `ui-ux-pro-max` (global) | Searchable UI/UX design, accessibility, and interface guidance via global skill (`~/.gemini/config/skills/ui-ux-pro-max`) |

Keep reusable local knowledge here. Link clients to the maintained source, never an archived copy. Start with focused checks.

## Bundled GitHub Actions references

The community `github-actions` 1.0.0 skill card uses an older `artifact/`
layout. Keep that source unchanged; use these existing sibling documents:
[setup](skills/github-actions/setup.md),
[workflow patterns](skills/github-actions/workflow-patterns.md),
[security](skills/github-actions/security-model.md),
[debugging](skills/github-actions/debugging-playbook.md),
[releases](skills/github-actions/release-patterns.md), and
[performance](skills/github-actions/performance-tuning.md).
The [Skill entry](skills/github-actions/SKILL.md) also lists the correct paths.
