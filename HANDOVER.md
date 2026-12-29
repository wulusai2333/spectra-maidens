# 项目交接文档（HANDOVER）

> **项目名称**：幻想棱镜 · Spectra Maidens（`prism-danmaku`）
> **工作目录**：`F:\Game\Gemini`
> **交接时间**：2026-12-30（Phase 0 ~ Phase 4C 全面收官，五道门禁全绿）
> **当前里程碑状态**：**Phase 0 ~ Phase 4C 全部落成并完成数值、剧情、全息图鉴与双模式终验**（**13 文件 / 64 测试全绿**，具备正式发布条件）。
> **架构与设计总入口**：`DESIGN.md`、`docs/00` ~ `docs/09`（三板块总纲见 `docs/08-three-pillar-game-spec.md`，Phase 4 规格书见 `docs/09-phase4-spec.md`）、东方机制参考 `东方玩法机制.md` 及角色资产索引 `assets-src/characters/README.md`。

---

## 一、快速启动与验收命令

环境要求：Node.js `>= 22`（实测 `v22.19.0`）、pnpm `11.x`（实测 `11.21.0`）、Python `3.14` + `Pillow`（仅本地精灵/立绘产线使用，前端运行与构建不依赖 Python）。

```powershell
pnpm install                         # 安装 workspace 依赖
pnpm dev                             # 启动 Vite 开发服（默认 http://127.0.0.1:5173/，DEV 默认全内容可测）
pnpm check:boundaries                # 架构分层边界检查（core 零领域词 / engine 不依赖 content / 渲染与音频只读）
pnpm check:assets                    # 全员 18×3 静态精灵 + 54 动态表 + 分形态立绘 + 索引文档零断链校验
pnpm typecheck                       # 全仓 TypeScript 严格模式检查（noUncheckedIndexedAccess 开启）
pnpm test                            # 运行 Vitest 全量自动化测试
pnpm build                           # 生产构建（输出 apps/web/dist，发布版默认锁定实验室与隐藏 Extra）
python tools/extract-first-frames.py # 从 sheets_transparent_2k/ 无损切出 54 张第 1 帧透明 PNG 至 q/chibi/adult/
python tools/rebuild-roster.py       # 一键全量重建 54 静图 + 54 动态表 + 54 分形态立绘 + 6 总览图 + pixel-roster.json
```

**当前门禁实测状态（全部绿灯）**：
- `pnpm check:boundaries`：**0 violations**
- `pnpm check:assets`：**18 characters, 54 sprites, 18 default + 54 tier portraits, 54 animated sheets, 123 README links, 0 errors**
- `pnpm typecheck`：**0 errors**
- `pnpm test`：**13 test files / 64 tests passed**（含 `phase4a-loadout-and-characters.test.ts`、`phase4b-boss-ecology-and-difficulty.test.ts`、`phase4c-finale-and-balance.test.ts`、`three-pillar-modes.test.ts`、`audio-engine.test.ts`、`pixel-roster.test.ts`、18 自机 ±15% 公平门禁、1–200 层双 Bot 与视觉密度压测）
- `pnpm build`：**PASS**（45 modules，生产 JS 约 `146.55 kB` gzip）

---

## 二、已完成里程碑全景（Phase 0 ~ Phase 4B）

### 1. 三板块统一架构 & 发布版/开发版严格隔离
- **三板块分流**：**特效实验室（`'sandbox'`）** / **增量推进 v3（`'arcade'`）** / **东方 6 面 + Extra 7 面街机（`'touhou'`）**，存档与生涯统计彻底隔离。
- **开发版 vs 发布版 + 隐藏开关**（`apps/web/src/main.ts`、`apps/web/src/styles.css`）：
  - **开发版（`pnpm dev` / `?dev=1`）**：默认开启 `DEV · 全内容可测`，可直达实验室、Extra 7 面与全部 26 张符卡单练；点击主大厅 `DEV` 徽章或实验室按钮可随时切到「发布版预览 · 锁定」验收隔离效果。
  - **发布版（`pnpm build` / `?release=1`）**：通过 `body[data-release-locked="1"]` + 运行时硬拦截（`switchMode`、`launchSpellPractice`、`openUtilityTab`、`btnRosterSetBoss`），**彻底隐藏并封禁一切实验室入口**（大厅实验室卡片、左侧栏切实验室、右侧栏实验室入口、工具弹窗实验室页签、画廊召唤 Boss、档案单练按钮），同时主大厅自动切换为对称双列布局；Extra 7 面需通关任意难度 6 面解锁（或**连点主大厅顶部徽章 5 次**开启隐藏测试开关）。

### 2. Phase 4A：增量模式 v3 构筑重构 & 18 自机基础框架
- **「1 专属主武 + 3 副武槽 + 至多 4 进阶槽」**：
  - 7 把轻盈副武（开局 1 槽，8 层 / 20 层解锁第 2 / 3 槽）；
  - 5 把重型进阶大招（击破 50 / 100 / 150 / 200 层大 Boss 各解锁 1 槽并弹窗免费挑 1 把），采用低频错峰节拍防止糊屏；
  - **频率硬上限 + 溢出射速转伤害**（`overflowMul ≤ 3.2×`），射速叠满绝不糊屏且不亏 DPS。
- **18 位自机统一注册**（`packages/content/src/characters.ts`）：六大原型（`homing_seeker / prism_lance / precision_needle / storm_axe / petal_cadence / tactical_anchor`），前 6 位标杆角色（`deepseek / gpt / claude / gemini / grok / doubao`）已完成深度手感与增量专属主武雕琢，其余 12 位已配齐完整可玩档案与可视子机阵型。

### 3. Phase 4B：难度结构分层 · 6 面 18 符卡重做 · 隐藏 Extra 7 面 · 54 形象全上岗
- **4 档结构难度分层 + Boss 存活保底**（`packages/engine/src/touhou-mode.ts`、`world.ts`）：
  - 补齐 `tierLevel (0..3)`、`bossHpMul (0.72 / 1.00 / 1.28 / 1.55)`、`spellArmorTicks`、`bombBossDmgCap`；
  - **Lunatic 对标东方正作硬核**（`1.95×` 密度、`1.52×` 射频、`1.34×` 弹速、`1.55×` 血量 + 全层反旋/反弹/停顿变轨/预警激光 + `< 30%` 残血发狂），普通玩家无法无伤过；
  - 全 6 面 Boss 血量重标 + **开场 3–5 秒符卡护甲（25% → 100% 平滑承伤）** + **Bomb 对 Boss 伤害上限**，彻底根治 Boss 3 秒蒸发问题。
- **4 种 Boss 弹幕原语**：
  1. 墙壁反弹弹（`motion.enemy_bounce`：`bullet.enemy_boss_bounce_orb / kunai`）；
  2. 加速旋瓣（`motion.enemy_curve_accel`：`bullet.enemy_boss_curve_petal`）；
  3. 停顿悬停 → 转向/自机狙二次突刺（`bullet.enemy_boss_pause_reaim / pause_turn`）；
  4. **带真实碰撞与激光擦弹的预警激光**（`BEAM_FLAG_HOSTILE_LETHAL`，warmup 期间呈脉冲红/彩预警线，active 期间展开高能光柱并触发 10 帧决死）。
- **6 面 18 张符卡 + 6 位少女中 Boss + 14 组自机×Boss 彩蛋对话**（`packages/engine/src/touhou-director.ts`）：
  - 每张符卡独立多轨时间轴 + 阶段专属位移（`center_anchor / pendulum / bouncy_arc / aggressive_lunge / twin_sway / rage_orbit / figure8`）；
  - 6 面少女中 Boss（Seed / Kimi / 混元 / 千问 / Gemini Pro / DeepSeek）严格低于关底 Boss 压迫感，消除倒挂；
  - 自机释放 Bomb 触发左侧专属角色立绘 Cut-in 与专属灵击宣言。
- **隐藏 Extra 7 面「深夜降智星海」（TAS / 超级高手级无伤试炼）**：
  - **中 Boss · 降智龙（Q 版 GPT · 深夜 INT4 量化态）**：3 张高难独立符卡（`INT4 量化丢失` / `429 限流风暴` / `上下文溢出`）；
  - **关底 Boss · 糖包（Q 版豆包 · 十亿日活奶龙真身）**：5 张极难终极符卡，其中终符 **`终符「假装正经 1 秒 · 宇宙级奶龙大爆发！」`** 开场 1.0 秒切换成女版 `adult` 豆包与黄金预警激光，第 60 帧瞬间切回 Q 版奶龙本体开启终极狂暴弹幕。
- **54 形象三档生态全上岗**：
  - 通过 `rosterSpriteSlot(charId, tier)`（`100..117` Q 版 / `200..217` 少女版 / `300..317` 成女版）异步预加载全部 54 套 8 帧动态表；
  - `renderer.ts` 按 `unitRank` 区分视觉权重：Q 版小怪紧凑无大法阵无残影（仅极淡暗红敌环）、少女精英/中 Boss 配轻量光环、关底/成女大 Boss 保留完整和风法阵与主题残影。

### 4. Phase 4C 收官打磨（18 自机全精雕 · 全员剧情与多结局 · 全息图鉴 · 增量 200+ 隐藏 Boss · Extra BGM）
- **18 自机全员精雕 + 专属主武弹型**（`packages/content/src/bullets.ts`、`characters.ts`）：新增 14 种专属主武配方（DeepSeek 命中分裂微针、豆包墙壁弹跳甜甜圈、千问停顿绽放折扇瓣、Kimi 正弦蛇行长笛波、GLM 狐火樱爆、MiniMax 快门声爆、MiMo 闪追雷兔针、Seedance 抽帧定格光镖、Mistral 真正回旋法棍、Llama 开源击破连环爆、混元扩张三维星环、LongCat 闪送星符、StepFun 折射双翼星矢、文心消弹墨韵护壁脉冲）与被动视觉反馈（连射会心火花、破盾特效飘字），全员东方模式 DPS 收紧至 **`±15%` 公平门禁**。
- **双隐藏 Boss 入驻增量 200+ 层**（`packages/content/src/enemies.ts`、`director.ts`、`world.ts`）：`200 层` 登场隐藏终主 **糖包（十亿日活奶龙真身）**（Q 版豆包出场 + 阶段 IV 1 秒成女严肃假动作切回 Q 版）、`250 层` 登场隐藏奇袭 **降智龙（深夜 INT4 量化态）**（Q 版 GPT），击破额外奖励 **+3 棱镜结晶** 与 `1.45×` 里程碑增幅，并在实验室提供一键召唤按钮。
- **全 18 自机剧情、彩蛋对话与多结局文案**（`packages/engine/src/touhou-mode.ts`、`touhou-director.ts`）：6 面 + Extra 7 面全部升级为 3–4 句战前对白 + 击败战后台词，补齐覆盖全部 18 自机的 37 组专属彩蛋对话，并实装 6 面 1CC（18 自机专属尾声）/ 算力续费通关 / Extra 7 面传说制霸多结局结算剧情。
- **画廊升级为「全息战斗图鉴」+ UI 文案全面校对 + Extra 7 面专属 BGM**（`apps/web/index.html`、`main.ts`、`styles.css`、`packages/audio/src/audio-engine.ts`）：画廊详情新增角色语录、背景小传、六维手感数值条与 Boss 符卡图鉴（实时同步已遭遇/已收取进度）；全面更新大厅/结算/Extra 对话框旧文案；为 Extra 7 面与增量隐藏双 Boss 新增 168/178 BPM G# 小调高张力程序化 BGM 变奏。

### 5. 实机验收清零的 4 个体验 Bug
1. **Shift 模式判定红点与魔法阵不同心**：清零 `pixel-roster.json` / `rebuild-roster.py` / `renderer.ts` 历史遗留 `visualOffsetY: -0.18`，实现角色中心 = 外圈法阵 = Shift 擦弹圈 = 判定红点严格同心。
2. **画廊 8 帧动图闪烁**：将 `.sheet-anim-box` 从百分比位移（`-400%` 导致 3/4 帧空白）改为精确像素锁帧（`background-size: 256px 128px` + `0px → -256px`、`steps(4, end)`）并加 `dataset.bgUrl` 脏检查。
3. **DEV 模式档案「🎯 单练」点击失效**：为 `renderArchiveTab` 增加符卡列表脏检查指纹 `lastSpellArchiveRenderKey` + 容器事件委托，杜绝 `100ms` HUD 刷新中途销毁按钮吞点击。
4. **对话框 & Cut-in 角色光晕硬边穿帮**：给 `mask-image` 立绘容器增加 `26px` / `14px` 内边距留白，并将 `drop-shadow` 收敛至 `8px` 柔和光晕，彻底消除遮罩盒切边。

---

## 三、核心文件索引

| 模块 | 关键文件路径 | 职责 |
| :--- | :--- | :--- |
| **设计总纲** | `docs/08-three-pillar-game-spec.md`、`docs/09-phase4-spec.md`、`DESIGN.md`、`东方玩法机制.md` | 三板块规范、Phase 4 全景路线图与角色/Boss 排班 |
| **只读契约** | `packages/core/src/presentation.ts` | `RenderSnapshot`（严禁出现领域词） |
| **角色与内容** | `packages/content/src/characters.ts`、`bullets.ts`、`enemies.ts`、`weapons.ts`、`synergies.ts` | 18 自机统一档案、5 种 Boss 新弹幕原语、12 武器分层（7 副武 + 5 进阶） |
| **东方与 Extra** | `packages/engine/src/touhou-mode.ts`、`touhou-director.ts` | 4 档结构难度、6 面 18 符卡 + Extra 7 面 8 符卡、多轨弹幕与 Boss 位移、彩蛋对话、54 槽位映射 |
| **主模拟世界** | `packages/engine/src/world.ts`、`combat-collision.ts`、`motions.ts`、`tables.ts`、`snapshot-publisher.ts`、`pickups.ts`、`prestige.ts` | 战斗主循环、反弹/旋瓣运动、预警激光碰撞与擦弹、符卡开场护甲、54 槽位快照打包、存档与遥测 |
| **WebGL2 渲染** | `packages/render-webgl/src/renderer.ts`、`shaders.ts`、`pixel-roster.ts`、`seeker-trails.ts` | 3 阶单位视觉权重、同心 Shift 判定点、浅色受击微光、奖励徽章 SDF、54 套 8 帧动态表渲染 |
| **程序化音频** | `packages/audio/src/audio-engine.ts` | 18 种街机 SFX、4 档动态 BGM、16 复音限流与切后台挂起 |
| **Web 交互壳** | `apps/web/index.html`、`src/main.ts`、`src/styles.css`、`src/input.ts` | 主大厅、Dev/Release 严格隔离、Extra 7 面与 26 符卡单练、Bomb/Boss 双向 Cut-in、8 帧无闪烁画廊 |
| **自动化测试** | `packages/*/tests/*.test.ts`（共 **13 文件 / 64 用例**） | 含 `phase4a`、`phase4b`、`phase4c-finale-and-balance.test.ts` 完整回归与数值平衡门禁 |

---

## 四、后续可选演进方向（Phase 4 已全面收官）

Phase 0 ~ Phase 4C 全部规格目标已 100% 落地且五道门禁全绿。如后续有发布后扩展需求，可从以下方向继续演进：
1. **实机体验与手感微调**：在 `pnpm dev` 与 `pnpm preview`（发布版锁定态）下体验全 18 自机手感、Extra 7 面 BGM 与多结局结算弹窗，按主观体感微调单张符卡安全缝或台词节奏。
2. **线上部署与版本发布**：使用 `apps/web/dist` 部署静态站点，补充版本号与更新日志。

---

## 五、接手开发关键避坑指南

1. **Vite 工作区模块缓存**：`apps/web/vite.config.ts` 必须保留 `optimizeDeps.exclude`（排除全部 `@danmaku/*`）及 `server.fs.allow`。
2. **`packages/core` 零领域词铁律**：`tools/check-boundaries.mjs` 会拦截领域词，所有快照/槽位/Cue 命名保持通用化（54 精灵槽位用纯数字 `100..117 / 200..217 / 300..317` 传递）。
3. **Shift 居中与精灵锚点铁律**：80×80 像素精灵与 4×2 动图产线已全部严格居中，**禁止重新给 `pixel-roster.json` / `rebuild-roster.py` 加非零 `visualOffsetY`**，否则 Shift 判定红点与魔法阵会再次错位。
4. **画廊 CSS 帧动画铁律**：`.sheet-anim-box` 必须使用像素位移（`background-size: 256px 128px`，`0px → -256px`），严禁改回 `-400%` 百分比位移；更新背景图前必须做 `dataset.bgUrl` 脏检查。
5. **弹窗 100ms 轮询防吞点击铁律**：`updateHud` 每 100ms 刷新一次打开中的面板，任何包含可点击按钮的列表（如符卡收集册）必须加**渲染指纹脏检查 + 事件委托**，禁止无条件 `innerHTML = ''`。
6. **`mask-image` 立绘光晕留白铁律**：带 `mask-image` 的立绘容器必须留足大于 `2 × drop-shadow` 半径的 `padding`（当前 `26px` 配 `8px` 光晕），避免光晕触碰遮罩盒切出硬矩形。
7. **发布版隔离铁律**：新增任何调试/作弊/跳过/单练入口，必须在 `body[data-release-locked="1"]` 隐藏并在 JS 入口加 `if (!devUnlockActive) return;` 硬拦截。
8. **奖励令牌 `SDF_FRAG` 与 WebGL2 铁律**：`vExtra >= 9.5`（`10..16`）为正向奖励令牌专用；颜色解包用 `clamp(floor(packed), 0.0, 16777215.0)`；GLSL 禁用 `smoothstep(hi, lo, x)`；受击白闪保持浅度（~14%）。
9. **门禁回归**：每次改动后执行 `pnpm check:boundaries`、`pnpm check:assets`、`pnpm typecheck`、`pnpm test`、`pnpm build` 确认五道全绿。
