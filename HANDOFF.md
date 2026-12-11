# MiniMax Studio Creative 交接

更新：2026-12-11（Asia/Shanghai）。本次完成资料迁移与交接，产品质量和 Agensi 买家验收仍未完成。

## 工作位置与版本

- 主仓库：`/Users/jack/Documents/DevProjects/minimax-studio`。
- 当前分支：`fix/creative-delivery-captions`。创作功能代码基线：`5e59a46947e35c858ea8c51996312b1aa1a35b4f`，版本 `0.3.5`；交接开始时已核对远端同名分支一致。后续文档提交不改变此代码基线。
- Skill 真源：[.agents/skills/minimax-studio-creative](.agents/skills/minimax-studio-creative/SKILL.md)。`.codex/skills/minimax-studio-creative` 与 `.claude/skills/minimax-studio-creative` 指向这里。
- 另有历史 worktree：`/Users/jack/.worktrees/minimax-studio/refactor-20261206`，分支 `chore/refactor-minimax-studio-20261206`，提交 `3329be74eef5891ad52ca1102bb91d24caed0a49`，含未跟踪的 `node_modules`。本次未修改或清理，不应当作当前创作版本。

## 资料迁移

源码原本已在 DevProjects。本次将完整的样片、原始素材、提交包和验证记录集中到 [artifacts/minimax-studio-creative](artifacts/minimax-studio-creative/)。该目录由 Git 忽略，仅存在本机，不会随 clone 或 push 传输。

- 原目录：`/Users/jack/Documents/Codex/2026-11-20/minimax-studio-creative`，现在是指向新位置的兼容链接，旧会话文件链接仍可用。
- 原有 76 个文件，共 25,306,387 字节；迁移前后逐文件 SHA-256 和大小全部一致。原始内容没有改写。
- [迁移清单](artifacts/minimax-studio-creative/migration-20261211.json)；[迁移后重建验证](artifacts/minimax-studio-creative/migration-verification-20261211.json)。历史记录里的旧绝对路径通过兼容链接继续解析。

## 继续工作时使用的产物

以下链接均为本机资料。远端仓库只包含源码和此交接说明。

| 文件或目录 | 用途与边界 |
| --- | --- |
| [quality-rework-20261211](artifacts/minimax-studio-creative/quality-rework-20261211/) | 当前本地重做项目，含 manifest、edit、素材和制作记录 |
| [safe-captions-preview.mp4](artifacts/minimax-studio-creative/quality-rework-20261211/safe-captions-preview.mp4) | 6 秒图片运镜，复用以前真实 MiniMax 图片和普通话音频；不是 Hailuo 视频 |
| [safe-frame-2s.png](artifacts/minimax-studio-creative/quality-rework-20261211/safe-frame-2s.png) | 已检查的中文帧，字幕完整可读；不等于创意验收或试听通过 |
| [editable-handoff.zip](artifacts/minimax-studio-creative/quality-rework-20261211/editable-handoff.zip) | 媒体、SRT、JSON 与制作记录，可通过 helper 重建；不是原生剪辑软件时间线 |
| [minimax-studio-creative-0.3.5.zip](artifacts/minimax-studio-creative/quality-rework-20261211/minimax-studio-creative-0.3.5.zip) | 本地 Skill 分发包，尚未重新提交 Agensi |
| [recipe.md](artifacts/minimax-studio-creative/quality-rework-20261211/planning/recipe.md) | 素材来源与已知设置，未保留的历史 prompt 仍为未知，不能编造 |
| [verification.json](artifacts/minimax-studio-creative/quality-rework-20261211/verification.json) | 上轮验证结果及未验收项 |
| [mmx-token-plan-live](artifacts/minimax-studio-creative/mmx-token-plan-live/) / [health-check-20261120](artifacts/minimax-studio-creative/health-check-20261120/) | 早期真实能力测试及语音问题排查证据，额度和可用模型需重新核对 |

`frame-2s.png`、`mandarin-motion-preview.mp4`、`rebuilt-preview.mp4` 是字幕裁切修复前的产物，保留供追溯，不作为推荐版本。`sample-project`、`first-light-*`、`agensi-first-use-demo.*` 是旧合成演示，不应作为真实模型制作质量的证明。

## 实现与证据

- `caption_mode` 默认 `soft`；新增 `burn`，字幕直接进入画面，按输出尺寸设置竖屏字号和安全边距。保留独立 SRT，烧录版不再附加重复显示的软字幕轨。
- 每个 `narration` 条目的 `volume` 为 0–4，默认 1；`music_volume` 为 0–1，默认 0.20。需要实际听混音才能判断人声清晰度。
- 可分享的声线设置、台词、模型、提示词和参考素材 ID 应写成独立 recipe 文件，声明为依赖后打包；工作 manifest 的任意扩展字段不会自动保留。
- 上轮：43 项 Python 测试、Skill `quick_validate`、严格媒体解码通过；打包解压后重建与修复版 MP4 字节相同。未做新的试听验收。
- 本轮：76 文件迁移哈希全部一致，两个 Skill 兼容入口解析正确；从新路径重建的 MP4 与已检查的修复版字节相同，严格解码通过。本轮没有修改功能代码或调用生成模型。

从仓库根目录零消费复现，输出使用新的临时目录：

```sh
P=artifacts/minimax-studio-creative/quality-rework-20261211
OUT=$(mktemp -d)
python3 .agents/skills/minimax-studio-creative/scripts/render_preview.py "$P" "$OUT/preview.mp4"
python3 .agents/skills/minimax-studio-creative/scripts/package_project.py "$P" "$OUT/delivery.zip" --items edit-zh
python3 -m unittest discover -s tests -v
```

## 外部状态与用户决定

- 目标是打磨有实际价值的多模态工作流与可靠交付。用户对旧样片质量不满意，不能用继续营销代替产品改进。
- 邮件外联已停，之前的 Gmail 跟踪自动化已取消并删除。不要恢复轮询、重建自动化或发送待发草稿；本轮未查看邮箱、发送邮件或修改线上条目。
- [Agensi 条目](https://www.agensi.io/skills/minimax-studio-creative-bilingual-product-videos)，ID `91eb8c46-2646-4e74-8338-781e543efd6e`。最近会话观察为 `v1.1 / Free`，本轮没有刷新平台状态；本地 `0.3.5` 不是线上已提交版本。用户后来明确选择先保留免费版。
- 买家端真实生成、参考输入传递、任务恢复、实际交付文件和扣费未完成闭环验收。本地 Token Plan 测试、夹具测试和图片运镜均不能代替该证据。
- 用户指定其 Token Plan key。恢复生成时按 [MMX 操作契约](.agents/skills/minimax-studio-creative/references/mmx.md) 使用本地 runner 与现有 Keychain 项，先核对账号、地区、额度与模型资格。不要保存密钥或擅自切换计费来源。
- 本次只准备交接，没有新建聊天、合并、重新上架或新增付费任务。在既有授权范围内继续产品工作，不重复索取已给出的授权。

## 接手后的下一步

1. 读取此文、项目 `AGENTS.md` 和 Skill，检查实际 Git 状态及上面的制作记录。不要从旧示例的主观质量或历史额度推断当前结果。
2. 完成一条连贯的真实双语产品作品：共享产品参考和视觉镜头，分别保存语言脚本、配音、字幕和制作设置。逐镜检查产品一致性、字体、字幕与口播时序，并试听实际混音。保持单句返工只影响其必要依赖。
3. 对本地交付包做解压重建，再独立验收已登录 Agensi 买家端：使用实际工具 schema 和参考输入，记录原始任务 ID 并恢复同一任务，取回可播放文件，核对实际扣费。明确调用范围与可用预算，恢复不确定任务后再考虑重试。
4. 用真实可交付结果判断 Skill 的价值和质量；按后续用户目标处理新版提交。保存外部最终状态证据，避免将上传、通过审核或使用量当作生成交付已经通过。
