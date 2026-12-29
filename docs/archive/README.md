# 历史归档文档索引（Archive）

> **说明**：本目录存放项目从早期构想到 Phase 4 演进过程中产生的**历史设计稿、阶段规划与参考笔记**。由于项目在开发期间经历了多次重大方向调整（详见 [需求变更履历](../requirements-history.md)），以下文档中的部分方案与当前实际代码存在明显差异，**仅作历史演进溯源参考，不作为当前实现依据**。
>
> 当前与代码完全一致的事实文档请查阅：
> - [DESIGN.md](../../DESIGN.md)（总入口）
> - [docs/architecture.md](../architecture.md)（事实技术架构、渲染与音频规格）
> - [docs/gameplay-spec.md](../gameplay-spec.md)（事实玩法规则、三板块与内容清单）
> - [docs/requirements-history.md](../requirements-history.md)（简明需求变更履历）
> - [HANDOVER.md](../../HANDOVER.md)（当前交接与工程守则）

---

## 归档文件清单

| 归档文档 | 原始阶段 | 主要过时/被替代原因 |
| :--- | :---: | :--- |
| [00-overview-and-pillars.md](./00-overview-and-pillars.md) | v1.0 早期立项 | 基于前作 `danmaku-dod` 的纯几何无美术单模式设想；现已演进为三板块 + 54 套 AI 娘像素精灵生态 |
| [01-architecture-and-decoupling.md](./01-architecture-and-decoupling.md) | v1.0 架构草案 | 原定 PixiJS v8 + 7 层拆包（`render-api` / `contracts`）；实际落地为零依赖原生 WebGL2 + 5 包 Monorepo |
| [02-danmaku-and-weapon-engine.md](./02-danmaku-and-weapon-engine.md) | v1.0 武器草案 | 原定 12 武器扁平解锁与旧运动/发射器列表；现已重构为 18 自机专属主武 + 3 副武 + 4 进阶大招槽 + 频率硬上限 |
| [03-enemy-choreography-and-pacing.md](./03-enemy-choreography-and-pacing.md) | v1.0 节奏草案 | 原定“HP + 自动护盾 + 破盾清弹 + 无损退层”与无美术几何怪；现已取消血盾与退层，改用受击紊乱/停火与 54 精灵上岗 |
| [04-visual-vfx-and-ui-spec.md](./04-visual-vfx-and-ui-spec.md) | v1.0 视觉草案 | 原定零贴图纯 SDF + 单模式血盾 HUD；现为原生 WebGL2 + 54×8 帧像素精灵表 + 三板块分流 HUD 与发布版实验室隔离 |
| [05-roadmap-and-implementation-plan.md](./05-roadmap-and-implementation-plan.md) | v1.0 路线图 | M0–M4 初始排期与已废弃决策（含不存在的 `packages/testkit` 与 PixiJS v8），已被 Phase 0–4C 全面完成替代 |
| [06-audio-and-bgm-spec.md](./06-audio-and-bgm-spec.md) | v1.0 音频草案 | 原定 9 种 SFX 与 2 首 BGM；实际已扩展至 18 种节流 SFX、4 档动态演进 BGM 与 Extra 7 面 G# 小调变奏 |
| [07-sprite-rig-spec.md](./07-sprite-rig-spec.md) | 中期分件方案 | 原定双角色 1024×1024 多部件弹簧图集；实际转向 18×3 预渲染 8 帧像素精灵表，`sprite-rig` 仅保留 `fallback_only` 兼容层 |
| [08-three-pillar-game-spec.md](./08-three-pillar-game-spec.md) | Phase 0–3 规划 | Phase 4 前的三板块蓝图（旧模式 ID `'lab'`/`'incremental'`、旧难度倍率、仅 6 面 18 符卡未含 Extra 7 面） |
| [09-phase4-spec.md](./09-phase4-spec.md) | Phase 4 规划 | Phase 4A–4C 实施前规格书，部分实施细节（发布版隔离、250 层降智龙、37 组彩蛋、自动暂停对话等）已在终版补齐 |
| [东方玩法机制.md](./东方玩法机制.md) | 早期调研笔记 | 东方 Project 正作残机/决死/火力/奖残机制的原始外部调研摘录 |
