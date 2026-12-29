# 技术架构、渲染与音频规格（Factual Architecture Spec）

> **状态**：已按当前代码库逐项核对（v1.0，2026-12-30）。  
> **核心技术栈**：TypeScript `5.8`（严格模式、`noUncheckedIndexedAccess`）+ `pnpm 11` Workspace + `Vite 6` + `Vitest 3` + **零第三方图形/音频依赖的原生 WebGL2 & WebAudio**。

---

## 1. Monorepo 包结构与单向依赖边界

项目由 **5 个 Workspace 包 + 1 个 Web 交互壳**构成，所有边界规则由 [`tools/check-boundaries.mjs`](../tools/check-boundaries.mjs) 在本地与 CI 强制校验：

```mermaid
flowchart TB
  Web["apps/web (@danmaku/web)\nVite 壳 · 主大厅 · 三板块 HUD · 图鉴/档案 · 本地持久化 · 发布版隔离"]
  Render["packages/render-webgl (@danmaku/render-webgl)\n原生 WebGL2 9层渲染器 · 18种SDF · 光束/分形雷 · 54套8帧精灵池"]
  Audio["packages/audio (@danmaku/audio)\n纯 WebAudio 合成器 · 18种SFX · 4档动态BGM + Extra变奏"]
  Content["packages/content (@danmaku/content)\n声明式内容注册表（18自机 / 12武器 / 26分支 / 8共鸣 / 23敌人 / 46弹型 / 45视觉）"]
  Engine["packages/engine (@danmaku/engine)\n60Hz 确定性 SoA 模拟引擎 · 8发射器 · 22运动算子 · 三模式导演 · 拾取/转生"]
  Core["packages/core (@danmaku/core)\n零领域词底层原语（BigNum / PRNG / SlotPool / RingBuffer / RenderSnapshot 契约）"]

  Web --> Render
  Web --> Audio
  Web --> Content
  Web --> Engine
  Web --> Core
  Render --> Core
  Audio --> Core
  Content --> Engine
  Content --> Core
  Engine --> Core
```

### 自动化架构边界铁律（`pnpm check:boundaries`）
1. **`packages/core` 零领域词**：禁止导入任何其他 `@danmaku/*` 包，且源码中禁止出现 `weapon / enemy / boss / prism / tesla / sakura / graze / synergy / overdrive / danmaku` 等业务词；所有渲染与音效通信仅通过中性编号（`RenderSnapshot`、`CueEvent`、`SPRITE_*` 槽位 ID）传递。
2. **`packages/engine` 零内容耦合**：禁止导入 `@danmaku/content`、`@danmaku/render-webgl`、`@danmaku/audio`；所有武器、角色、敌人、视觉与子弹配方均在启动时由外部注入 `ContentRegistry` 并编译为紧凑整数索引（`CompiledCatalog`）。
3. **`packages/render-webgl` 与 `packages/audio` 严格只读**：禁止导入 `@danmaku/engine` 或 `@danmaku/content`，彼此亦不互引，仅单向消费 `RenderSnapshot` 与 `CueEvent[]`。

---

## 2. 60Hz 确定性模拟引擎（`@danmaku/engine`）

### 2.1 核心模块一览
| 模块文件 | 职责 |
| :--- | :--- |
| `packages/engine/src/world.ts` | 主模拟世界 `GameWorld`（60Hz 固定步长 `FIXED_DT = 1/60`、三模式协调、武器开火/频率红线/溢出转伤、受击紊乱与停火、存档序列化与迁移） |
| `packages/engine/src/tables.ts` | SoA TypedArray 热池（`BulletTable`、`EnemyTable`、`BeamTable`、`FieldTable`），零 GC 热路径 |
| `packages/engine/src/registries.ts` | 六轴正交注册表 `ContentRegistry` 与启动期整数 ID 编译器 `CompiledCatalog` |
| `packages/engine/src/emitters.ts` | **8 种内置几何弹幕发射器**（`aimed_fan`、`multi_spiral`、`rose_petal`、`star_polygon`、`wing_mirror`、`curtain_wall`、`ring_wave`、`ribbon_stream`），玩家与 Boss 共用 |
| `packages/engine/src/motions.ts` | **22 种内置运动算子**（11 种弹幕轨迹含分阶段停顿/追踪/回旋/壁面反弹 + 11 种敌机轨迹） |
| `packages/engine/src/beams-and-payloads.ts` | 多级棱镜折射光网、高压分形磁暴雷弧、奇点引力域、圣盾冲击波与子弹载荷触发 |
| `packages/engine/src/combat-collision.ts` | 碰撞判定、擦弹（Graze）、伤害聚合（`BigNum`）与清弹结算 |
| `packages/engine/src/director.ts` | 增量模式五拍波次导演（`breath` / `escalate` / `climax` / `elite_gate` / `boss_showdown`）与 50/100/150/200/250/300 层 6-Boss 轮换 |
| `packages/engine/src/touhou-mode.ts` | 东方 6 面 + Extra 7 面静态剧本、4 档难度配置、26 张符卡目录、37 组彩蛋对话、多结局文案与槽位映射 `rosterSpriteSlot()` |
| `packages/engine/src/touhou-director.ts` | 东方道中/中 Boss/关底 Boss 状态机、4 种 Boss 弹幕原语（反弹、旋瓣、停顿变轨、预警激光）与共享拾取步进 |
| `packages/engine/src/pickups.ts` | 共享 `PickupTable`（7 种掉落物、底部自动回吸 vs 跌出销毁、顶部收点线 PoC `y = ARENA_HEIGHT * 0.25`） |
| `packages/engine/src/prestige.ts` | 增量模式专属「棱镜重构」轻度转生公式与 5 项永久升级（严禁渗入东方模式） |
| `packages/engine/src/snapshot-publisher.ts` | 将模拟状态打包为只读 `RenderSnapshot` 供 WebGL2 与音频层消费 |

### 2.2 内容注册规模（`@danmaku/content`）
- **角色档案**（`characters.ts`）：`18` 位自机（6 大原型、18 套东方数值/子机/Bomb + 18 套增量专属主武器 + 全息图鉴六维/小传/语录）。
- **武器体系**（`weapons.ts`）：`12` 把通用武器（`7` 把副武 + `5` 把进阶重装大招）、`26` 条进化分支。
- **跨武器共鸣**（`synergies.ts`）：`8` 条声明式共鸣（双武器达到 3 级自动永久激活）。
- **敌人蓝图**（`enemies.ts`）：`23` 种蓝图（13 种常规机制怪 + 3 种精英 + 4 位常规里程碑 Boss + 2 位隐藏奇袭 Boss 糖包/降智龙 + 1 个实验室晶柱靶）。
- **子弹与视觉**（`bullets.ts` / `visuals.ts`）：`46` 种弹幕配方（含 `14` 种角色专属主武弹型 `bullet.sig_*`）与 `45` 套视觉配方。

---

## 3. 原生 WebGL2 渲染管线（`@danmaku/render-webgl`）

项目**未引入 PixiJS 或其他外部渲染引擎**，完全采用自研 WebGL2 实例化管线（`WebGLDanmakuRenderer`）。

### 3.1 视口与 9 层可读性渲染顺序
- **逻辑战场**：统一 `900 × 1350`（2:3 竖屏核心战区），确保手机竖屏与宽屏桌面下所有轨迹、弹缝、擦弹判定与种子 100% 确定性一致。
- **全屏无缝渲染**：画布全屏铺满浏览器窗口，核心战区外侧无缝延展动态星海与结界边界线；宽屏下左右 HUD 停靠侧翼星空，不遮挡核心战场。
- **核心渲染契约**：
  - SDF 实例化层：`INSTANCE_STRIDE = 12` floats/instance，支持 **`18` 种程序化 SDF 几何形状**（`SHAPE_ORB = 0` .. `SHAPE_ROSETTE = 17`）。
  - 光束/雷弧/领域层：`BEAM_STRIDE = 16` floats/beam，支持 **`7` 种光束与领域原语**（`BEAM_REFRACT` 棱镜折射、`BEAM_FRACTAL_ARC` 每 2 帧重采样分形雷、`BEAM_COLUMN`、`BEAM_AURA_CIRCLE`、`BEAM_PULSE_RING`、`BEAM_TELEGRAPH`、`BEAM_RIBBON`）。
  - 严格分层顺序：深空背景 → 底层法阵/预警线 → 敌机（像素精灵/SDF）→ 玩家光束与分形雷 → 玩家弹幕与曲线拖尾（`SeekerTrailBuffer`，受动态墨量与玩家透明度调节）→ 战斗粒子（`VfxPool`，位于敌弹之下）→ **高对比敌方弹幕** → 自机、子机与 **Shift 判定红点/擦弹圈（严格同心，`visualOffsetY = 0`）** → 轻度辉光与受限屏幕脉冲。

### 3.2 54 套 8 帧像素精灵管线与遗留 Rig 兼容层
- **现行主力方案（`pixel-roster.ts` + `pixel-roster.json` v3）**：
  - 18 位角色 × 3 档形态（`q` / `chibi` / `adult`），通过确定性中性槽位编码映射到渲染器：`100..117`（Q 版）、`200..217`（少女版）、`300..317`（成女版）。
  - 每个形态配备静态像素精灵、**`4×2` 8 帧动态精灵表**（上排 4 帧待机、下排 4 帧侧飞并自动水平镜像）与透明 WebP 立绘。
  - 所有模式（东方、增量、实验室）的普通怪、精英、中 Boss 与旗舰 Boss 均已接入像素精灵渲染。
- **遗留多部件 Rig 兼容层（`sprite-rig.ts` + `rig-manifest.json`）**：
  - 保留了早期的 2D 阻尼弹簧 FK 多部件解算器与单测（7 个用例），`rig-manifest.json` 处于 `renderMode: "fallback_only"` 状态（未打包多部件 Atlas 图集，仅作向后兼容与单图回退）。

---

## 4. 纯 WebAudio 程序化音频引擎（`@danmaku/audio`）

零外部音频文件，纯浏览器原生 `AudioContext` 实时合成（`ArcadeAudioEngine`）：

- **防破音与总线保护**：
  - 独立 SFX 压缩器 + Master 轻限幅器（防止高密度弹幕下 SFX 把 BGM 压抽吸）；
  - 全局 **`16` 复音上限（`maxSfxVoices = 16`）** + 同类 SFX 冷却节流（`38ms ~ 600ms`）；
  - 监听 `document.visibilitychange`，切后台自动 `suspend()`，切回自动 `resume()`。
- **18 种街机 SFX**：
  - 武器与核心交互：`sfx.refract_beam`、`sfx.fractal_arc`、`sfx.shot_pulse`、`sfx.slash_sweep`、`sfx.burst_chime`、`sfx.resonance_ping`、`sfx.brush`（擦弹）、`sfx.kill_pop`、`sfx.shield_nova`、`sfx.upgrade_chime`、`sfx.major_warning`、`sfx.overdrive_burst`；
  - 拾取、停火与东方街机专用：`sfx.pickup_collect`、`sfx.miss_burst`（被弹）、`sfx.extend_fanfare`（1UP）、`sfx.countdown_tick`（符卡读秒）、`sfx.ceasefire_alert`（停火警报）、`sfx.spell_bonus`（收符成功）。
- **动态步进音序器 BGM（32 步循环）**：
  - **常规推进曲**：`144 BPM · D 小调`，随深度/阶段分为 **`4` 档动态演进**（Tier 0 基础双轨 → Tier 1 `50+` 激活 16 分高音琶音 → Tier 2 `100+` 叠加五度和声 → Tier 3 `150+` 叠加八度铃音与全速鼓组）；
  - **常规 Boss 战**：`164 BPM · F# 小调`；
  - **Extra 7 面 / 增量双隐藏 Boss 专属变奏**：**`168 BPM`（道中）/ `178 BPM`（Boss）· G# 小调**高张力变奏；
  - **暂停/弹窗滤镜**：自动将 BGM 低通滤波降至 `680Hz` 且音量降至 `45%`。

---

## 5. 美术资产产线、部署与质量门禁

### 5.1 资产产线（`tools/`）
- 原始 2K 源图与中间废案仅保存在本地 `assets-src/`（已写入 `.gitignore`，不入库）；
- `python tools/extract-first-frames.py`：从本地 `assets-src/characters/sheets_transparent_2k/` 无损切出 54 张首帧透明 PNG；
- `python tools/rebuild-roster.py`（调用 `pixelize-sprite.py` / `pixelize-sheet.py`）：一键重建 `apps/web/public/assets/` 下的 54 静图 + 54 动图 + 18 默认/54 分形态 WebP 立绘 + `pixel-roster.json`。

### 5.2 子路径安全与自定义域名部署
- `apps/web/vite.config.ts` 固定 `base: './'`（开发服默认 `http://127.0.0.1:5173/`）；
- 前端所有动态资源路径均经 `assetUrl(...)` 包装，确保无论是部署于自定义根域名 `https://danmaku.wulusai.net/`（`apps/web/public/CNAME`）还是子路径 `/spectra-maidens/` 均零 404；
- `.github/workflows/ci.yml` 与 `deploy-pages.yml` 在推送 `main` 时自动执行五道质量门禁并发布 GitHub Pages。

### 5.3 五道质量门禁命令
| 命令 | 校验内容 |
| :--- | :--- |
| `pnpm check:boundaries` | 分层依赖与 `packages/core` 零领域词校验 |
| `pnpm check:assets` | `pixel-roster.json`（18 角色 / 54 精灵 / 54 动图 / 立绘）与 `rig-manifest.json` 零断链校验 |
| `pnpm typecheck` | 全仓 TypeScript 严格类型检查 |
| `pnpm test` | Vitest 全量自动化回归（当前 `14` 文件 / `71` 用例，含确定性双跑、Lunatic/Extra 7 超级 AI 观战代打、18 自机 ±15% DPS 门禁、1–200 层双 Bot 压测与性能压测） |
| `pnpm build` | Vite 生产构建（输出 `apps/web/dist`） |
