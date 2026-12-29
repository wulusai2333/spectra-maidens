# 幻想棱镜 · Spectra Maidens — 设计文档总入口

> **项目定位**：18 位大模型 AI 娘 × 原生 WebGL2 程序化弹幕 × **增量推进 v3 / 东方 6+1 面街机 / 特效实验室** 三板块统一引擎（`prism-danmaku`）  
> **在线游玩**：<https://danmaku.wulusai.net/>  
> **文档状态**：v1.0 体检对齐版（2026-12-30 — 已核对全仓代码，过时早期设计稿已统一迁入 [`docs/archive/`](./docs/archive/README.md)）

---

## 文档导航（仅保留与现行代码一致的事实文档）

| 文档 | 核心内容 |
| :--- | :--- |
| [README.md](./README.md) | 仓库主页、核心特色、快速启动、五道质量门禁与目录概览 |
| [docs/architecture.md](./docs/architecture.md) | **事实技术架构**：5 包 Monorepo 边界、60Hz SoA 模拟引擎、原生 WebGL2 9 层与 54×8 帧像素精灵管线、18 SFX / 4 档动态 WebAudio BGM、资产产线与 CI/CD |
| [docs/gameplay-spec.md](./docs/gameplay-spec.md) | **事实玩法与内容规格**：三板块与 Dev/Release 隔离、共享掉落物/PoC、增量 v3（1 主+3 副+4 进阶、频率硬上限、永不退层停火与棱镜重构）、东方 6+1 面（4 难度、26 符卡、37 彩蛋、多结局）、18 自机与操作键位 |
| [docs/requirements-history.md](./docs/requirements-history.md) | **简明需求变更履历**：记录项目从最初设想到 v1.0 上线的 5 次关键架构与玩法转向 |
| [docs/promo-video-plan.md](./docs/promo-video-plan.md) | **宣传视频策划与录屏手册**：《AI 娘弹幕大乱斗》/ LLM Danmaku! 分镜脚本、30s 竖屏快剪与本地 DEV 录屏指南 |
| [HANDOVER.md](./HANDOVER.md) | **交接与工程守则**：质量门禁状态、已知体验修复记录、宣传片推进清单与开发避坑铁律 |
| [LICENSE-ASSETS.md](./LICENSE-ASSETS.md) | **双协议与美术声明**：代码 `AGPL-3.0-only`、美术资产 `CC BY-NC-SA 4.0` 与 ZipZipPipe 原型致谢 |
| [docs/archive/README.md](./docs/archive/README.md) | **历史归档区**：已废弃的早期 v1.0 / 中期方案文档（`00`–`09` 与东方机制调研笔记），仅供溯源 |

---

## 核心工程与玩法事实速览

1. **严格单向边界的 5 包原生架构**
   - `packages/core`（零领域词）← `packages/engine`（零具体内容 ID）← `packages/content`（声明式内容注册表）；`packages/render-webgl`（零 PixiJS、纯原生 WebGL2）与 `packages/audio`（纯 WebAudio）绝对只读，由 `pnpm check:boundaries` 自动化守护。
2. **三板块隔离，同一确定性底座**
   - **增量推进 v3（`'arcade'`）**：1 专属主武 + 3 副武槽 + 4 Boss 进阶槽（50/100/150/200 层解锁）+ 频率硬上限与溢出转伤（最高 `3.2×`）；无血条/护盾、永不退层，受击叠紊乱与 `3.0s` 停火恢复；50 层起解锁棱镜重构转生，200/250 层迎战隐藏 Boss 糖包与降智龙。
   - **东方 6+1 面街机（`'touhou'`）**：固定数值、零局外碾压，4 档结构难度，18 自机 ±15% 公平 DPS 门禁，10 帧决死，26 张命名符卡，37 组自动暂停彩蛋对话与 1CC/续关/Extra 多结局。
   - **特效实验室（`'sandbox'`）**：开发版全开、发布版硬隔离（连点大厅徽章 5 次可切隐藏测试开关），零污染正式存档与战绩。
3. **54 形象全生态上岗 & 18 街机音效**
   - 18 位 AI 娘 × 3 档形态（Q / 少女 / 成女）共 54 套 8 帧像素精灵表与透明 WebP 立绘全面覆盖三大模式；配合 18 种节流街机 SFX、4 档动态演进 BGM 与 Extra 7 面 G# 小调专属变奏。
