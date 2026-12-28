# 项目交接文档（HANDOVER）

> **项目名称**：幻想棱镜 · 增量弹幕（`prism-danmaku`）
> **工作目录**：`F:\Game\Gemini`
> **交接时间**：2026-12-28（美术视觉原型收工更新）
> **当前里程碑状态**：**M0 ~ M4 及进阶打磨全部完成**；本轮已完成 **路线 A · WebGL2 透明线稿精灵通道** 搭建与 **双角色（主角鲸鱼娘 + Boss 白紫龙娘）立绘/精灵基调定稿**，全部门禁检查、测试与构建全绿。
> **架构与设计总入口**：`DESIGN.md` 及 `docs/00` ~ `docs/06`（已同步至最新实现与统一用词规范）。

---

## 一、快速启动与验收命令

环境要求：Node.js `>= 22`（实测 `v22.19.0`）、pnpm `11.x`（实测 `11.21.0`，已在 `pnpm-workspace.yaml` 允许 `esbuild` 构建）。

```bash
pnpm install            # 安装 workspace 依赖
pnpm dev                # 启动 Vite 开发服（默认 http://127.0.0.1:5173/）
pnpm check:boundaries   # 架构分层边界检查（core 零领域词 / engine 不依赖 content / 渲染与音频只读）
pnpm typecheck          # 全仓 TypeScript 严格模式检查（noUncheckedIndexedAccess 开启）
pnpm test               # 运行 Vitest 全量自动化测试
pnpm build              # 生产构建（输出 apps/web/dist）
```

**当前门禁实测状态（全部绿灯）**：
- **全仓直撞词扫描**：**`TOTAL_HITS=0`**
- `pnpm check:boundaries`：**0 violations**
- `pnpm typecheck`：**0 errors**
- `pnpm test`：**5 test files / 27 tests passed**
- `pnpm build`：**PASS**（35 modules，生产包约 `71.25 kB` gzip）

---

## 三点五、本轮收工记录 · 美术与视觉表现升级（2026-12-28）

### 1. 已定稿画风基调
确定采用 **「暗色星穹半透明底壳 + 极简霓虹发光线稿 + 灵魂五官/特征标记实色点亮」** 统一风格：
- **为什么放弃 100% 纯空心透明线稿**：满屏棱镜激光与弹幕会穿透空心轮廓切碎五官，暗色半透明底壳（局内精灵 `~76%–80%`，立绘 `~54%–58%`）既维持星穹极简通透感，又能稳稳压住背后穿过的激光。
- **主角 · Q版鲸鱼娘（参考 `ai-girls/.../chibi-aigengtu-05-chibi-blue-maid.png`）**：
  - 资产：`apps/web/public/assets/sprites/player_whale_sprite.png`（512²）、`apps/web/public/assets/portraits/player_whale_portrait.png`（700×900）。
  - 基调定稿：以**可爱 2 头身 + 利落纯白高光睫毛 + 极简冰蓝线稿眼瞳 + 发光鲸鱼围裙徽章 / 鲸鳍耳 / 左耳蝴蝶结 / 鲸鱼尾**为准（立绘与精灵已统一口径）。
- **Boss · Q版白紫龙娘（参考 `ai-chan-sheets/.../13_GPT娘_Q版白紫龙娘/01_三视图`）**：
  - 资产：`apps/web/public/assets/sprites/boss_dragon_sprite.png`（512²）、`apps/web/public/assets/portraits/boss_dragon_portrait.png`（648×900）。
  - 基调定稿（方向①）：暗紫半透明底壳 + 纯白/淡紫发光线稿 + **原版实色大白眼（深紫睫毛框）+ 微醺腮红 + 粉红张嘴 + 双股晶莹亮蓝口水** + 紫色龙角 / 六环花结发饰与腰饰 / 蝠翼 / 鳞片龙尾。

### 2. 已落地的引擎与渲染改动
- **`packages/core/src/presentation.ts`**：新增纯表现层槽位常量（`SPRITE_NONE` / `SPRITE_AVATAR_A` / `SPRITE_MAJOR_A`）、`InstanceLayerBuffer.spriteIds`（不改动 `INSTANCE_STRIDE=12`，保持零领域词）以及 `AvatarRenderState.tilt / spriteId`。
- **`packages/engine/src/world.ts`**：`publishSnapshot` 发布 `avatar.tilt`、`avatar.spriteId` 及 Boss `unit.spriteIds`。
- **`packages/render-webgl/src/shaders.ts` & `renderer.ts`**：
  - 新增 `SPRITE_VERT` / `SPRITE_FRAG` WebGL2 透明线稿精灵管线，支持纹理加载（未加载时无缝回退原 SDF 几何体）、受击白金闪光、感电蓝光、L6.5 穿透弹幕双通道透显、直立悬浮呼吸与平移微倾角；
  - Shift 精准模式判定点与擦弹环强制绘制在自机精灵顶层（L8.5）；
  - **已修复关键避坑**：竞技场逻辑坐标 `+Y` 向下且 WebGL 默认 `UNPACK_FLIP_Y_WEBGL = 0`，因此 `SPRITE_VERT` 必须使用 `vUv = vec2(aQuad.x * 0.5 + 0.5, aQuad.y * 0.5 + 0.5)`（切勿用 `0.5 - aQuad.y * 0.5` 否则上下倒置）。
- **`apps/web/`**：接入角色纹理预加载、Boss 登场/转阶段透明线稿立绘切入条（`#boss-cutin`）、右侧栏 **「🎨 角色线稿」** 预览标签页（含实寸对比、线稿/几何体切换、暗色底壳/纯空心对比、一键刷白紫龙娘 Boss）。
- 预览对照图留档：`apps/web/public/assets/previews/dragon_3styles_compare.png`、`character_lineart_preview.png`。

### 3. 下一步计划（下次开工直接从这里接续）
1. **角色精灵图部件拆分 & 行动动态化（先以鲸鱼娘 + 白紫龙娘打通标杆）**：
   - 将单张静态精灵拆分为 **层级部件图集/多部件槽位**（如：鲸鱼娘拆出 `本体/头身` + `双鲸鳍耳` + `大鲸鱼尾` + `飘动后发/裙摆`；白紫龙娘拆出 `本体/头身` + `左右蝠翼` + `摆动鳞片龙尾` + `飘动流苏花结` + `可选表情层`）；
   - 在 `renderer.ts` 扩展轻量 **2D 多部件挂点/骨骼微动层**（按移动速度、转向惯性、悬浮相位、施法/破阶段/受击触发摆尾、扇翼、发丝随动、滞后回弹等动态，零额外物理引擎依赖）；
2. **基调与动态验证满意后再批量扩展**：
   - 补齐其余 3 大 Boss（50 / 150 / 200 层，白紫龙娘归位 100 层白紫幻月主）及精英/杂兵极简符号线稿；
   - 推进 Boss 专属秘阵法阵、破阶段 0.15s Hitstop 顿帧与每 50 层星空主题背景切换。

---

## 二、全仓统一用词规范（去撞词口径）

后续新增文案、注释、测试或文档请严格延续以下统一口径，避免直接撞词：
- **项目包名**：`prism-danmaku`
- **重装招牌武器**：**棱镜折射炮**（`weapon.prism_cannon` / 聚能棱镜塔阵 / 棱镜雷暴网）、**高压磁暴炮**（`weapon.arc_cannon` / 高压线圈阵列 / 磁暴连锁风暴）
- **和风绮丽弹幕体系**：**绮梦弹幕海**、**极险擦弹**、**秘仪超载**、**秘阵 I–IV**（`phasePatternNames`）、**太极灵玉环**（`weapon.spirit_orbs`）、**赤白灵符**（`bullet.shrine_talisman`）、**星辉魔女风**、**绯雪双旋樱**、**晦月星河万华幕**；武器分类 `category` 为 `'signature' | 'astral' | 'classic'`。

---

## 三、已完成阶段总览（M0 ~ M4 + 进阶精修）

### 1. M0 · 六轴正交解耦核心骨架
- **`packages/core`**（零领域词内核，受 `tools/check-boundaries.mjs` 自动守护）：
  - `bignum.ts`：规范化十进制大数 `(m, e)`，支持 $10^{359}+$ 无溢出/无 NaN 确定性运算与格式化；
  - `prng.ts`：命名 `xoshiro128**` PRNG 流银行（禁用 `Math.random`），带状态摘要；
  - `pool.ts`：固定容量代际句柄 `SlotPool`（旧句柄拒绝 + 溢出计数）；
  - `ring-buffer.ts`：有界环形队列与按 tick 排序命令队列；
  - `presentation.ts`：只读快照 `RenderSnapshot`（含 `tierLevel` 驱动里程碑 BGM）、15 种 SDF 形状码、7 种光束/丝带类型码（含 `BEAM_RIBBON`）、通用 `CueEvent` DTO（含 `vfx.float_text` 与专属武器 SFX 提示）。
- **`packages/engine`**（正交玩法管线与注册表，不导入 `@danmaku/content`）：
  - `registries.ts`：六轴注册与启动期编译器（字符串 ID 编译为紧凑 `uint16` 索引，热路径零分配）；
  - `tables.ts`：SoA 预分配热池（`BulletTable`、`EnemyTable`、`BeamTable`、`AnchorTable`，含 `resonanceStacks`、`chainPrevHandle`、`satMask`、`satDurability`、`eliteAffix`）；
  - `motions.ts`：9 种弹道运动算子（含 `pause_hover`、`boomerang`、`return_player`）+ **11 种怪物移动轨迹**；
  - `emitters.ts`：8 种和风几何发射器（扇形、多臂双旋、五瓣玫瑰曲线、五角星阵、双翼镜像、平行幕、安全缺口环、彩带流）。

### 2. M1 + M3 · 全 12 系奇观武器 & 8 条跨武器共鸣 & 高光演出
- **全部 12 把武器**（`packages/content/src/weapons.ts`，均支持进化分支位掩码 `branchMask` 永久共存叠加）：
  1. **棱镜折射炮**（3 路全叠加：`棱镜万花网` + `聚能棱镜塔阵` + `曙光轨道折射`；击杀目标原地留 0.6s 悬浮棱镜水晶接力反射；所有射线经 `clipRayEndToArena` 与可见区过滤严格不越界）；
  2. **高压磁暴炮**（3 路全叠加：`磁暴连锁风暴` + `高压线圈阵列`拉电墙 + `超载雷云结界`天雷）；
  3. **星辉脉冲**（青白交错羽幕 + 贯穿分裂疾矢）；
  4. **绯红追猎**（弧尾追踪灵符 + 集束子母花瓣 + 击杀连锁殉爆）；
  5. **苍白奇点**（真实可视引力魔法阵 + 牵引 + 杂兵弹减速 + 白洞终结爆发 + **≥2 奇点自动连结「双星引力潮汐光带」**）；
  6. **绯樱花舞**（3 阶段玫瑰花瓣变奏 + 漫天樱吹雪 + 绯雪双旋樱）；
  7. **星屑万华镜**（七彩五角星阵 + 极光星尘流 + **每 5 轮汇聚轰出全屏纵贯「极彩·究极星芒炮」**）；
  8. **太极灵玉环**（赤白环绕灵玉 + 155px 贴身防线消弹 + 追踪赤白灵符）；
  9. **月刃回旋**（`弦月影分身` 顶点 360° 银月刀波 + `血月共振` 回收穿过自机赋予 3s 射速 +24% / 伤害 +28% 狂潮）；
  10. **棱镜烟花**（`分形礼花` 三次分形瀑布绽放 + `时停凝华` 减速星花环）；
  11. **绝对防壁·圣盾脉冲**（`反击星爆` 贴身消弹转追踪反击星弹 + `共振壁垒` 双环推敌回盾，严格遵守 Boss 出膛 45 tick 免疫消弹）；
  12. **深渊音叉·共振波**（`交响和弦` 渐宽穿透声波叠层音爆 + `终曲余震` 死亡连锁扩散）。
- **全部 8 条跨武器共鸣**（`packages/content/src/synergies.ts`）：
  - `✦ 棱镜雷暴网`、`✦ 樱雪星河`、`✦ 奇点雷暴`、`✦ 灵玉反击阵`、`✦ 坍缩引力井`、`✦ 月华礼花`、`✦ 棱镜天幕`、`✦ 交响黑洞`。

### 3. M2 + 进阶深化 · 18+ 机制怪物生态、随机精英词条与 4 套大 Boss
- **机制深化**（`packages/content/src/enemies.ts`、`packages/engine/src/world.ts`、`packages/engine/src/director.ts`）：
  - **蛇行长龙真·断节分裂**：通过 `chainPrevHandle` 首尾跟随，打断中段后，后半截立即晋升为独立新蛇头并提速分裂游走；
  - **轨道卫士 3 枚实体卫星盾球**：公转渲染 3 枚可见蓝白盾球（`satMask`），可拦截非穿透直射弹并在承受多次拦截后击碎；穿透弹/光束/闪电/AoE 直接绕过；
  - **精英随机强化词条（每 10 层）**：3 原型 2 阶段精英（硬保底存活 ≥ 10s）登场时确定性随机附加 **迅捷光环 / 双倍坚盾 / 反射立场 / 瞬影突袭** 词条；
  - **4 大 4 阶段里程碑 Boss（50 / 100 / 150 / 200 层轮换）**：`50层主宰 · 棱镜炽天使`、`百层领主 · 幻月万华主`、`150层霸主 · 星穹时律主`、`200层终主 · 混沌星渊主`，均严格锁血转阶段 + 无敌秘阵宣言 + 硬保底完整演出 ≥ 60s。

### 4. WebGL2 九层渲染、飘字叠加层与动态街机音频
- **渲染器（`packages/render-webgl`）**：
  - **Screen Blend 光学混合 + 连续可调弹幕/特效存在感**：己方弹幕存在感（`15%–100%`，默认 `100%`）与光束/特效强度（`25%–100%`，默认 `100%`）在拉满时保留原始全亮璀璨观感；向下拖动时联动平滑降低核心白度（`uCoreMix`）、动态压低高密度墨水预算（`inkScale`）与拖尾/辉光强度，自由切换“满屏炫技”与“低干扰清爽”风格；
  - **L6.5 怪物双通道透显**：在玩家弹幕与特效之后再以可调 `30%–80%`（默认 `48%`）叠加绘制带暗描边的清晰怪物层，即使满弹幕叠白也能清楚看清怪物轮廓；敌弹（L7）与自机（L8）永居顶层；
  - **GPU 弯曲渐变丝带拖尾（`BEAM_RIBBON`）** + **可开关选择性辉光（`uBloomBoost`）** + **L4 光束层 `gl.SCISSOR_TEST` 战区硬裁剪**（杜绝射线越界溢到侧翼）；
  - **画质档位（低/中/高）** 自适应调节粒子预算、丝带段数与闪电副弧数；支持 **常显判定点**。
- **合并伤害飘字（`apps/web/src/floating-text.ts`）**：64 槽位池化 Canvas2D 叠加层，展示大额受击、音爆、星芒巨炮、秘阵破阶、蛇龙断节与精英词条（设置页一键开关）。
- **街机 WebAudio 合成器（`packages/audio/src/audio-engine.ts`）**：
  - 12 种程序化街机 SFX（含 `sfx.slash_sweep` 月刃风切、`sfx.burst_chime` 烟花脆爆、`sfx.resonance_ping` 深渊音叉谐振音爆）；
  - 常规推进 / Boss 战双曲自动切换 + 暂停 680Hz 低通滤镜 + **随 50 / 100 / 150+ 层里程碑自动叠加高八度 16 分音符琶音与五度和声副旋律**。

### 5. M3 + M4 · 增量双速闭环、本地存档、UI 减负与触控精修
- **双指数同步与双速验证**：敌人 EHP 与 GP 同步锁定 `1.16^d`；加入 **无伤连胜惯性（Momentum，最高 10 层 / -30% 推进需求）** 与 **极险擦弹 + 380px 贴脸提速**；双 Bot 基准实测纯挂机稳定破 Depth 50 Boss，主动 Shift 擦弹 + 贴脸构筑整体快 `1.70×–1.73×`（常规层快 `~2.0×`）。
- **本地存档与继续游戏（`localStorage`）**：`exportSaveState()` / `importSaveState()` 序列化无尽深度、BigNum GP、12 武器等级与 `branchMask`、进化 Buff/充能、里程碑倍率、连胜、战绩与徽记，每 15 秒 / 进化 / 破层自动存档，标题页自动提供「继续上次无尽进度」。
- **UI 减负与正反馈（`apps/web`）**：
  - 左翼新增 **武器分类快捷筛选（全部 / 招牌 / 绮梦 / 经典）** 与 **无尽自动投资简报 + 攒钱进度条**；
  - 右侧栏精简为核心战况 + 8 共鸣，新增统一 **「📊 战绩与武器 DPS 占比 / 🧪 刷怪实验室 / ⚙ 音效·画质·触控设置」** 三标签轻弹窗；
  - 支持 **进化处理三态（弹窗 / 自动托管 / 手动）** 防挂机卡弹窗、**拖拽/触控灵敏度滑块（`0.6×–2.0×`）** 与移动端 `env(safe-area-inset-*)` 安全区适配；
  - 热路径零 GC `activeEnemy` 紧凑缓存 + 垂直 AABB 早筛，12 武器 Lv30 极限压测 p99 `< 16.67ms`。

---

## 四、后续可选远期扩展（本轮明确延后，按需开启）

以下 3 项已在上一轮确认暂不做，后续有需要时可直接按架构预留接口接入：
1. **存档管理增强**：导出/导入 Base64 存档码、手动清空存档二次确认弹窗。
2. **离线挂机收益结算**：基于 `savedAtMs` 与当前安全层产出估算离线 GP 收益弹窗。
3. **Web Worker 模拟分离**：利用当前 `RenderSnapshot` 单向只读契约将 `GameWorld` 移至 Worker 线程，以备未来冲击 30,000+ 同屏弹幕。

---

## 五、接手开发的关键避坑指南

1. **WebGL2 `float32` 颜色解包陷阱**：
   - `0xffffff`（`16777215`）在 GLSL `float32` 中做 `floor(packed + 0.5)` 会向上舍入到 `16777216` 导致变黑；**必须保持 `shaders.ts` 中 `clamp(floor(packed), 0.0, 16777215.0)` 写法，严禁加 `+ 0.5`**。
2. **GLSL `smoothstep` 参数顺序**：
   - 严禁写 `smoothstep(hi, lo, x)`（D3D11/ANGLE 未定义），一律写 `1.0 - smoothstep(lo, hi, x)`。
3. **防白屏过曝混合模式**：
   - 光束/丝带层、弹幕层、VFX 层统一使用 **Screen Blend（`gl.ONE, gl.ONE_MINUS_SRC_COLOR`）+ 预乘 RGB**，不要退回纯 Additive。
4. **防射线越界铁律**：
   - `beams-and-payloads.ts` 中 `findNearestUnvisitedEnemies` 必须过滤屏外敌机，所有自由角度散射射线必须走 `clipRayEndToArena`，同时保留 `renderer.ts` L4 的 `gl.SCISSOR_TEST` 战区硬裁剪。
5. **防 UI 吞点击铁律**：
   - `apps/web/src/main.ts` 武器与共鸣列表仅启动挂载一次（`weaponRefs` / `synergyRefs`），运行期只原地更新 `textContent` / `classList`；统计弹窗内 DOM 仅在弹窗打开时更新。
6. **Boss 弹幕不可远距堵脸消弹**：
   - 任何带消弹能力的武器仅限自机近身圈调用 `clearHostileBullets(x, y, radius, false)`，保护出膛 45 tick 内的 `BFLAG_BOSS_BULLET`。
7. **WebGL2 透明精灵 UV 朝向陷阱**：
   - 竞技场坐标 `+Y` 向下，纹理上传 `UNPACK_FLIP_Y_WEBGL` 默认为 `0`（图顶在 `v=0`），`SPRITE_VERT` 中 `vUv.y` 必须为 `aQuad.y * 0.5 + 0.5`，切勿反写成 `0.5 - aQuad.y * 0.5`。
8. **门禁回归命令**：
   - 每次改动后运行 `pnpm check:boundaries`、`pnpm typecheck`、`pnpm test`、`pnpm build` 验证边界、确定性、性能与打包零退化。
