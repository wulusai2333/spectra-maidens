# 01 · 六轴正交解耦游戏框架设计

> 本章是整个项目的架构核心，目标只有一个：**彻底杜绝“万行单体 rules 文件”和“改一个子弹动六个文件”的耦合灾难**，让视觉、移动模式、武器、弹幕阵型、子弹效果、怪物机制真正做到**可热替换、可自由拼装、单文件扩展**。

---

## 1. 核心架构理念：从“写死实体类型”转向“六轴正交配方 + 管线执行”

前作 `danmaku-dod` 的核心问题是把“实体是什么”与“它怎么画、怎么动、怎么发弹、打中怎么结算”硬绑在同一个 `kind` 枚举上。
本作采用 **“数据配方（Recipe）+ 行为注册表（Registry）+ 编译期整数 ID（Compiled ID）+ SoA 批处理管线（Pipeline）”** 模式：

```mermaid
flowchart LR
  subgraph Authoring["内容创作层（纯 TS 数据配方 + 独立小插件）"]
    V["视觉配方\nVisualCatalog"]
    M["移动模式\nMotionRegistry"]
    E["弹幕发射器\nEmitterRegistry"]
    P["子弹载荷/触发\nPayloadRegistry"]
    W["武器/进化/共鸣\nWeaponRegistry"]
    T["怪物机制/AI\nEnemyTraitRegistry"]
  end

  subgraph Compiler["启动编译器（Load-Time Compiler）"]
    C["校验引用 & 编译字符串 ID → 紧凑 uint16 索引\n生成零分配查表数组（热路径禁用 Map/字符串）"]
  end

  subgraph Runtime["固定 60Hz SoA 运行时（Zero-GC Hot Path）"]
    S["Simulation World\nTypedArray 列存池 + 固定 8 阶段 Tick"]
  end

  subgraph Present["表现层（只读单向消费）"]
    R["Render Snapshot + VFX Ring Buffer\n程序化 GPU Instanced Renderer + DOM HUD"]
  end

  V --> C
  M --> C
  E --> C
  P --> C
  W --> C
  T --> C
  C --> S
  S -->|"只读 TypedArray 帧租约 + VFX 提示"| R
```

### 六轴正交解耦矩阵（任意一轴替换，其余五轴零改动）

| 轴 | 职责 | 依赖谁 | 谁不知道它 | 典型扩展方式 |
| --- | --- | --- | --- | --- |
| **Axis 1: Visual（视觉轴）** | 形状 SDF、色板、拖尾、发光、魔法阵、命中粒子、屏幕微震 | 仅 `VisualSpec`（不进模拟逻辑） | 物理、伤害、AI、弹幕逻辑 | 在 `visuals/` 新增一条配置或加一个 SDF Shader 分支 |
| **Axis 2: Motion（行动/轨迹轴）** | 实体的位置/速度/朝向演化（直线、追踪、环绕、曲线、停顿突进、Z字、俯冲、巡逻、引力偏折） | 实体坐标列 + 通用参数槽 `p0..p7` | 武器、伤害、视觉、怪物种类 | 在 `motions/` 注册一个 `MotionOp` 函数 |
| **Axis 3: Emitter（弹幕阵型轴）** | 将“一次开火请求”编排为时空几何弹群（扇形、螺旋、玫瑰曲线、花瓣环、星阵、对称羽翼、多拍连发） | 发射点、朝向、参数槽、召唤子队列 | 具体子弹怎么飞、打中做什么、怎么画 | 在 `emitters/` 注册一个 `EmitterPattern` |
| **Axis 4: Payload（子弹效果轴）** | 子弹在生命周期钩子上的真实规则效果（直伤、穿透、分裂、子发射器、爆炸、链雷、光束持续伤、黑洞吸附、消敌弹） | 命中/定时/死亡上下文 + 命令队列 | 子弹怎么飞、从哪把武器发出、怎么画 | 在 `payloads/` 注册一个 `PayloadBehavior` |
| **Axis 5: Entity / Enemy Trait（机体机制轴）** | 怪物的特殊机制与状态机（护盾、分裂、光环、传送门、激光蓄力、反伤、Boss 多阶段秘阵） | 通用属性/事件钩子 + 命令队列 | 视觉贴图、具体玩家武器 | 在 `traits/` 注册一个 `EnemyTrait` |
| **Axis 6: Growth & Director（成长与导演轴）** | 玩家武器装配、进化路线、跨武器共鸣、GP 自动成长、波次/精英/Boss 节奏编排 | 数值曲线、压力预算、内容标签（Tag） | 具体子弹/怪物的底层实现 | 在 `content/` 配置武器树、共鸣规则与波次剧本 |

---

## 2. 分层依赖架构（7 层单向边界）

```mermaid
flowchart TB
  App["apps/web\nDOM HUD · 输入防粘键 · 沙盒面板 · 存档/设置"]
  RenderPixi["packages/render-webgl (PixiJS v8 / WebGL2)\n9层实例化渲染 · SDF库 · 拖尾 · 魔法阵 · 墨量预算"]
  RenderAPI["packages/render-api\n只读 FrameView 契约 · VisualCatalog · VfxEvent DTO"]
  Content["packages/content\n武器库 · 弹幕库 · 怪物库 · 进化/共鸣 · 波次剧本"]
  Engine["packages/engine\n六大注册表 · 管线执行器 · 战斗/属性/成长/导演模块"]
  Core["packages/core\n60Hz 固定Tick · SoA列存池 · 命令队列 · 命名PRNG · BigNum"]
  Contracts["packages/contracts\n公共 DTO · 句柄 · Session 异步协议"]

  App --> RenderAPI
  App --> RenderPixi
  App -->|"SessionClient (本地/未来Worker)"| Engine
  RenderPixi --> RenderAPI
  Content --> Engine
  Engine --> Core
  Engine --> Contracts
  Core --> Contracts
  RenderAPI --> Contracts
```

**强约束边界（可通过自动化 lint 强制守护）**：
1. `core` **零领域词汇**：不出现 weapon / boss / danmaku / enemy / buff 等名词。
2. `engine` **零具体内容 ID**：不出现“金矛”“樱花弹”“泰坦”等具体名称，只认识注册表接口和通用标签（Tag）。
3. `content` **只做声明与组合**：通过调用 `engine` 的注册接口定义几十种武器/弹幕/怪物/进化/波次，每个内容文件保持 50–250 行。
4. `render-*` **绝对只读**：不能引用 `core` 或 `engine` 的可变世界，只读取 `FrameLease`（Float32 TypedArray）与有界 `VfxEvent` 环形队列。

---

## 3. 核心数据结构：高并发 SoA + 通用参数槽 + 稀疏扩展状态

为了同时满足 **“同屏 20,000+ 弹幕 60FPS”** 和 **“任意扩展新机制”**，数据存储分为 **热池（SoA TypedArray）** 与 **温池（稀疏状态池）** 两级：

### 3.1 热池：固定容量 SoA 列存表（Zero-GC）
所有高频对象（玩家弹幕、敌方弹幕、持续光束/领域、敌人）均使用预分配的 TypedArray 表，禁止在热循环中 `new Object()` 或分配数组：

```ts
/** 子弹热池（玩家弹与敌弹分表，共享同一套列结构与运动管线） */
export interface BulletTableSchema {
  // 空间与物理（f64 模拟，发布快照时降为 f32）
  x: Float64Array;      y: Float64Array;
  prevX: Float64Array;  prevY: Float64Array;  // 用于高速弹扫掠碰撞，防穿模
  vx: Float64Array;     vy: Float64Array;
  angle: Float64Array;  angVel: Float64Array;
  radius: Float32Array;

  // 生命周期与分阶段轨迹
  age: Uint16Array;         // 已存活 tick
  ttl: Uint16Array;         // 最大存活 tick
  phaseIdx: Uint8Array;     // 当前处于轨迹/行为时间轴的第几阶段（经典停顿→变向关键！）
  phaseTicks: Uint16Array;  // 当前阶段已运行 tick

  // 编译后的正交配方 ID（全为整数索引，O(1) 查表！）
  recipeId: Uint16Array;    // 指向 CompiledBulletRecipe
  motionId: Uint16Array;    // 当前阶段运行的 MotionOp ID
  visualId: Uint16Array;    // 渲染器查 VisualCatalog 的视觉 ID
  colorHex: Uint32Array;    // 动态染色（支持彩虹渐变/绮丽七色弹幕！）

  // 战斗与通用参数槽（不同 Motion / Payload 按需解释，无需改表结构）
  dmgMantissa: Float64Array;
  dmgExponent: Int32Array;
  pierceLeft: Uint16Array;
  sourceWeaponId: Uint16Array;
  targetHandle: Float64Array; // 锁定目标的代际句柄（0 表示无）
  flags: Uint32Array;         // 位掩码：已擦弹、穿透、可消敌弹、高亮、暴击等

  // 8 个通用 f32 参数槽（支持任意自定义轨迹/载荷状态：振幅、轨道半径、转向率、蓄力等）
  p0: Float32Array; p1: Float32Array; p2: Float32Array; p3: Float32Array;
  p4: Float32Array; p5: Float32Array; p6: Float32Array; p7: Float32Array;
}
```

> **为什么 `p0..p7` + `phaseIdx` 如此关键？**
> 95% 的和风几何弹幕和武器轨迹（加速、弯弧、正弦波、螺旋轨道、停顿后追踪、回旋镖、引力偏折）都只需要 2–6 个浮点状态！直接落在 `p0..p7` 列里，既不需要为每种子弹改引擎表结构，又能 100% 保持 CPU 缓存命中率与零 GC！

### 3.2 特殊实体表：Beam / Bolt / Field（光束、分形闪电与持续领域表）
前作把激光和闪电强行凑合在单 Quad 静态图元或硬编码 `LANE 1..7` 里，视觉和分叉表现都很差。本作将其重构为 **一等公民 `ZoneBeamTable`**（容量如 4,096），专门为**重装折光分叉激光**与**高压多股分形磁暴闪电**量身定制：
- 支持形态：
  - `prism_beam`（两点/贯穿白炽棱镜光束：自带蓄光耀斑、击中点菱形棱镜爆闪、递归层级 `cascadeDepth`、余晖宽细渐变 `fadeWidth`）；
  - `tesla_bolt`（两点高压分形电弧：自带随机种子 `boltSeed`、每 2 帧高频重采样抖动、主粗雷干 + 多股缠绕副弧 + 沿途分叉毛刺、落点电浆球）；
  - `ray` / `cone`（持续贯穿魔炮 / 扇形扫射光幕）；
  - `circle` / `ring`（持续领域：奇点 / 高压线圈塔 / 魔法阵 / 扩张冲击环）。
- 统一拥有 `warmupTicks`（蓄能闪光/电极电晕前摇）→ `activeTicks`（真实伤害与递归分叉窗口）→ `fadeTicks`（余晖滞留与细化消散），并且**支持任意递归分叉树（1→3→9→27 受上限与衰减保护）**！

### 3.3 温池：低频复杂状态（Sparse State Store）
Boss 多阶段状态机、复杂敌人 AI 记忆、多拍延迟发射器（`ScheduledEmitterJob`）等数量很少（< 500），不强行塞进扁平列，而是使用按实体句柄索引的**池化结构体**，由对应的 Trait/Emitter 模块管理，并实现统一的 `serialize / restore` 接口保证确定性。

---

## 4. 固定 60Hz Tick 管线（8 阶段确定性流转）

每一 tick（16.667ms）严格按以下 8 个阶段顺序执行，**杜绝边遍历边删改引发的崩溃或非确定性**：

| 顺序 | 阶段 | 职责 | 写入权限 |
| --- | --- | --- | --- |
| 1 | `Commit` | 提交外部玩家输入与上一 tick 排队的内部生成/销毁/升级命令 | 内核表结构 |
| 2 | `Prepare` | 属性脏重算（`StatService`）、冷却递减、护盾自动恢复、擦弹倍率衰减、导演预算更新 | 派生状态列 |
| 3 | `Emit & AI` | 玩家武器/子机/秘仪触发 `Emitter`；定时多拍发射作业推进；敌人 AI/Boss 剧本决策 | 发射队列、AI 意图列 |
| 4 | `Motion` | **统一按 `motionId` 批量调度**：推进玩家、敌人、玩家弹幕、敌方弹幕、光束锚点，处理阶段切换（`PhaseTransition`） | 位置/速度/朝向/阶段列 |
| 5 | `Detect` | 空间哈希宽相 + 扫掠圆/线段/区域窄相：产出紧凑 `ContactBatch`（己弹打敌、敌弹打己、**敌弹擦弹 Graze**、消弹脉冲清敌弹） | Contact 缓冲区 |
| 6 | `Resolve` | 稳定排序聚合伤害（`BigNum`），触发 `Payload.onHit / onPierce / onKill`、敌人受击/护盾/Trait 反应、防线破盾清弹 | HP/护盾/死亡标记 + 事实 |
| 7 | `React & Cleanup` | 消费本 tick 事实（击杀→XP/GP/进化充能/共鸣触发/连杀；死亡→`onDeath` 遗言弹或分裂；波次进度推进）；回收死亡与越界实体 | 经济/成长/导演 + 槽位回收 |
| 8 | `Publish` | 将热池压缩写入三缓冲只读快照池（`FrameLease`）并封装有界 `VfxEvent` 队列，供渲染器读取 | 快照池（只读发布） |

---

## 5. 解耦的实战证明：新增内容到底有多简单？

设计好不好，看**常见扩展场景需要改几个文件**：

### 场景 A：新增一种子弹视觉（例如“和风樱花瓣弹”）
- **改动范围**：仅 1 处配置 +（若是全新几何形状）1 段 SDF 函数。
- 在 `packages/content/src/visuals/danmaku-visuals.ts` 添加：
  ```ts
  registerVisual({
    id: 'bullet.sakura_petal',
    layer: 'player_bullet',
    shape: 'petal',           // SDF 库内置：orb/needle/talisman/star/petal/crescent/diamond/ring
    coreColor: 0xfff0f7,
    rimColor: 0xff66b2,
    glowIntensity: 0.85,
    scale: { x: 1.4, y: 0.9 },
    trail: { kind: 'ribbon', length: 6, fade: 0.25 },
    hitVfx: 'vfx.sakura_burst',
  });
  ```
- **模拟层、武器层、碰撞层、HUD 代码改动数 = 0**。

### 场景 B：新增一种弹幕发射阵型（例如“五瓣玫瑰曲线极坐标阵”）
- **改动范围**：仅在 `packages/engine/src/emitters/` 新增 1 个 30 行文件并注册。
- 发射器只负责算出每颗子弹的 `(offsetX, offsetY, angle, speed, delayTicks, colorShift)`，具体射出的是追踪导弹、樱花弹还是折射棱镜，完全由调用它的武器配方决定！

### 场景 C：新增一种怪物移动方式（例如“八字形绕场巡航 + 周期俯冲”）
- **改动范围**：仅在 `packages/engine/src/motions/` 新增 1 个 `MotionOp` 函数（约 25 行），任何怪物蓝图只需把 `locomotion: 'motion.figure8_dive'` 填进去即可复用。

### 场景 D：新增一把全新大招武器（例如“星幻·星屑万华镜”）
- **改动范围**：仅在 `packages/content/src/weapons/` 新增 1 个声明式配方文件：
  - 挂接发射器：`emitter.kaleidoscope_star`（5 臂旋转星阵）
  - 挂接子弹轨迹栈：`[Phase0: 线性扩散 0.35s → Phase1: 悬停闪光 0.15s → Phase2: 弯弧追踪最近敌人]`
  - 挂接子弹载荷：`[payload.direct_damage, payload.on_hit_sub_emit('sub.star_sparks'), payload.on_kill_nova]`
  - 挂接视觉：`visual: 'bullet.star_prism'`
  - **无需修改内核、无需修改渲染器、无需修改 HUD**（HUD 从注册表自动读取名称、图标色、价格、进化树与共鸣条件！）。

---

## 6. 核心工程约束（确保长期不腐化）

1. **禁止“上帝文件”**：单文件规则模块建议不超过 400 行，按职责拆分为独立注册插件。
2. **禁止 HUD / Shader 硬编码玩法编号**：HUD 的武器按钮、进化路线卡片、共鸣状态、Boss 名称全部由 `ContentRegistry` 导出的元数据目录驱动；Shader 只认通用 `VisualSpec` 参数（形状枚举 + 颜色 + 宽高 + 辉光 + 动画参数），绝不认识“第 3 号武器”。
3. **禁止热路径分配**：`Motion`、`Detect`、`Resolve`、`Publish` 四个阶段零临时对象/闭包创建；高密度 VFX 走有界环形池，溢出只按优先级降级表现，绝不卡死帧率或影响判定。
4. **内置 BigNum 贯穿经济与战斗**：伤害、HP、GP、经验统一用 `Num (f64 mantissa, i32 exponent)`，支持 $10^{308}$ 以上轻松增长；冷却、速度、位置、半径通过明确的 `derive*` 函数一次性钳位为有限 `f64`/`i32`。
