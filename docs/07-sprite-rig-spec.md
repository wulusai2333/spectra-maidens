# 07 — 角色多部件挂点与 2D 轻量微动效规格（Sprite Rig Spec）

> **契约文件**：`apps/web/public/assets/sprites/rig-manifest.json`（`schemaVersion: 1`）  
> **全员像素精灵清单**：`apps/web/public/assets/sprites/pixel-roster.json`（`schemaVersion: 3`，18 角色 × Q 版 / 少女版 / 成女版，原图与本地索引见 `assets-src/characters/README.md`）  
> **适用范围**：`packages/render-webgl` 表现层扩展与美术分件图集（Texture Atlas）规范  
> **架构约束**：`packages/core` 继续保持 **零业务领域词**，仅通过 `SPRITE_AVATAR_A (1)` / `SPRITE_MAJOR_A (2)` 等中性槽位 ID 通信；`packages/render-webgl` 不引入任何外部物理引擎或 `@danmaku/engine` / `@danmaku/content` 依赖。

---

## 1. 设计目标与零破坏降级策略

当前 `WebGLDanmakuRenderer` 通过 `loadSpriteTexture(slotId, url)` 加载整张透明 PNG，并在 `drawAvatarSprite` / `drawUnitSprites` 中以单个 Quad 绘制。为实现“零 Spine / 零 Live2D 依赖的 2D 分件活体微动效”且不破坏现有主线，本契约采用 **双态自动降级（`atlas_rig_with_fallback`）**：

1. **有图集时（`atlasTexture` 加载成功）**：按 `parts[]` 的 `zOrder` 从低到高依次解算父子挂点矩阵与阻尼弹簧滞后角，复用同一张 1024×1024 Atlas 纹理分件绘制。
2. **未分件或 404 时（当前状态）**：自动回退至 `fallbackTexture`（现有 `player_whale_sprite.png` / `boss_dragon_sprite.png`）并沿用原单 Quad 渲染逻辑；若两张纹理均未就绪，继续无缝回退到程序化 SDF。

---

## 2. 坐标系、UV 与枢轴（Pivot）约定

严格对齐现有 `packages/render-webgl/src/shaders.ts`（`SPRITE_VERT`）与 `HANDOVER.md` §5 避坑清单：

| 维度 | 约定 | 说明 |
| :--- | :--- | :--- |
| 战场坐标 | `+X` 向右，`+Y` 向下 | 与 `ARENA_WIDTH = 900, ARENA_HEIGHT = 1350` 一致 |
| 纹理 UV | `UNPACK_FLIP_Y_WEBGL = 0`，左上角 `(0, 0)`，右下角 `(1, 1)` | 严禁翻转 `v` 轴 |
| 旋转方向 | 弧度制（`rad`），正值顺时针 | 与 `SPRITE_VERT` 中 `cos/sin` 旋转矩阵一致 |
| 挂点尺度 | 归一化到 `baseSize = 2 * halfH` | 自机 `halfH = 48`（`baseSize = 96`）；Boss `halfH = baseHalf * 1.32` |
| 部件枢轴 `pivot` | 部件局部 UV `[px, py] ∈ [0, 1]` | 例如左蝠翼根部 `[0.84, 0.46]`、鲸鱼尾根部 `[0.34, 0.52]` |
| 图集安全边距 | `gutterPx >= 16`（推荐 `24–32px`） | `renderer.ts` 开启了 `LINEAR_MIPMAP_LINEAR`，防 Mipmap 串色 |

### 2.1 `SPRITE_VERT` 最小增量改动（仅 +1 个 uniform）

在 `packages/render-webgl/src/shaders.ts` 的 `SPRITE_VERT` 中新增 `uniform vec4 uUvRect;`（`[u0, v0, uW, vH]`，单图回退时传 `(0, 0, 1, 1)`）与枢轴偏移 `uniform vec2 uPivot;`（`[px, py]`，单图回退时传 `(0.5, 0.5)`）：

```glsl
uniform vec4 uRect;    // pivotWorldX, pivotWorldY, partWidth, partHeight (in arena space)
uniform vec2 uPivot;   // [px, py] in [0..1] (0.5, 0.5 for centered fallback)
uniform vec4 uUvRect;  // [u0, v0, uW, vH] in [0..1]
uniform float uRotation;

void main() {
  vec2 unit = aQuad * 0.5 + 0.5;                 // 0..1, top-left = (0, 0)
  vUv = uUvRect.xy + unit * uUvRect.zw;
  vec2 local = (unit - uPivot) * uRect.zw;       // rotate strictly around pivot!
  float c = cos(uRotation);
  float s = sin(uRotation);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 world = uRect.xy + rotated;
  ...
}
```

> **注意**：若保留旧调用 `drawSingleSprite(cx, cy, halfW, halfH, ...)`，传入 `uRect = (cx, cy, halfW * 2.0, halfH * 2.0)`、`uPivot = (0.5, 0.5)`、`uUvRect = (0, 0, 1, 1)` 即 100% 像素级等价。

---

## 3. 零物理引擎 2D 层级运动解算（Renderer 内部纯表现态）

渲染器为每个活跃实体（自机 `avatar` 与 `units` 中挂有 Rig 的 Boss/精英）在表现层维护一份轻量 `RigRuntimeState`（按 `entityKey` 索引，Entity 消失超过 1s 自动回收，不污染 `packages/core` 或 `packages/engine`）：

### 3.1 运动输入信号（全部从现有 `RenderSnapshot` 推导，无需改协议）

- **速度 `(vx, vy)`**：由连续两帧渲染快照位置差分 + 低通滤波得到 `vx = (x - prevX) / dt`，用于驱动后发/尾巴/流苏的惯性甩动。
- **倾角 `tilt`**：自机直接取 `snap.avatar.tilt`；Boss 取 `clamp(vx * 0.0004, -0.18, 0.18)`。
- **状态标签（Reaction Flags）**：
  - `focus`：`snap.avatar.focusActive`
  - `overdrive`：`snap.avatar.overdriveActive`
  - `hit`：自机 `av.invulnFrac > 0`；单位 `coreHex === 0x3b4861`（与 `renderer.ts` 现行受击判据一致）
  - `shock`：单位 `coreHex === 0x172554`
  - `cast` / `phaseBreak`：可先由 `snap.majorEncounterActive` + 屏幕震动/高能光束或后续 `RenderSnapshot` 新增的 1 个表现位驱动。

### 3.2 阻尼弹簧 + 相位正弦解算公式（每部件 ~10 次浮点运算）

对每个部件 $i$（限制 `dt = Math.min(dtSec, defaults.maxSpringDtSec)` 防切后台爆震）：

1. **目标惯性角**：
   $$\theta_{\text{target}} = \text{clamp}\big(v_x \cdot g_{vx} + v_y \cdot g_{vy} + \text{tilt} \cdot g_{\text{tilt}} + \theta_{\text{offset}},\; -\theta_{\max},\; +\theta_{\max}\big)$$
2. **半隐式欧拉阻尼弹簧（维护 `springAngle` 与 `springVel`）**：
   $$\alpha = k \cdot (\theta_{\text{target}} - \theta_{\text{spring}}) - c \cdot \omega_{\text{spring}}$$
   $$\omega_{\text{spring}} \mathrel{+}= \alpha \cdot dt, \quad \theta_{\text{spring}} \mathrel{+}= \omega_{\text{spring}} \cdot dt$$
   触发 `rotImpulseRad`（如受击/破阶段）时，一次性叠加到 $\omega_{\text{spring}}$。
3. **周期呼吸与摆动**：
   $$\phi = 2\pi \cdot f_{\text{idle}} \cdot s_{\text{freq}} \cdot t + \phi_0$$
   $$\theta_{\text{local}} = \theta_{\text{spring}} + A_{\text{rot}} \cdot s_{\text{amp}} \cdot \sin(\phi)$$
   $$s_x = (1 + A_{sx} \cdot \sin(\phi)) \cdot m_{sx}, \quad s_y = (1 + A_{sy} \cdot \sin(\phi)) \cdot m_{sy}$$
4. **父子正向运动学（FK，最多 2 层：`torso` → 附属部件）**：
   - 根节点（`parent === null`）：位置 `(rootX, rootY + bobY)`，旋转 `rootRot = theta_local`。
   - 子节点（`parent === "torso"`）：将 `attach * baseSize` 按父节点 `parentRot` 与 `(parentSx, parentSy)` 旋转缩放后叠加到父节点世界枢轴，世界旋转为 `parentRot + theta_local`。
5. **排序与绘制**：按 `parts` 的 `zOrder` 升序绘制（`rig-manifest.json` 已按升序预排），同一 Rig 共享一次 `gl.bindTexture` 与公共 uniform 绑定，仅逐部件更新 `uRect` / `uPivot` / `uUvRect` / `uRotation`。

---

## 4. 首批标杆角色图集分件规范（1024×1024 PNG）

美术/脚本在导出 `*_atlas.png` 时，必须遵守以下像素格子（均已预留 `>= 24px` 透明间隙，避免 Mipmap 渗色），并保持「暗色星穹半透明底壳（76%–80%）+ 极简霓虹发光线稿 + 灵魂五官实色点亮」锁定画风：

### 4.1 鲸鱼娘 `player_whale_atlas.png`（`slotId: 1` / `SPRITE_AVATAR_A`）

| 部件 `id` | `zOrder` | 图集像素区域 `[x, y, w, h]` | 枢轴 `pivot` | 分件绘制要点 |
| :--- | :---: | :---: | :---: | :--- |
| `hair_back` | `-30` | `[16, 528, 480, 480]` | `(0.50, 0.24)` | 后发与裙摆底层，顶部留出与头部重叠的 10% 遮挡余量防撕裂 |
| `tail` | `-20` | `[528, 16, 480, 480]` | `(0.34, 0.52)` | 大鲸鱼尾，尾根画圆润闭合端盖，避免大角度摆动露缝 |
| `torso` | `0` | `[16, 16, 480, 480]` | `(0.50, 0.52)` | 2头身本体、纯白高光睫毛、冰蓝线稿眼瞳、发光鲸鱼围裙徽章 |
| `ear_l` | `+10` | `[528, 528, 224, 224]` | `(0.74, 0.72)` | 左鲸鳍耳 + 左耳发光蝴蝶结，根部位于右下角 `(0.74, 0.72)` |
| `ear_r` | `+10` | `[784, 528, 224, 224]` | `(0.26, 0.72)` | 右鲸鳍耳，根部位于左下角 `(0.26, 0.72)` |

### 4.2 白紫龙娘 `boss_dragon_atlas.png`（`slotId: 2` / `SPRITE_MAJOR_A`）

| 部件 `id` | `zOrder` | 图集像素区域 `[x, y, w, h]` | 枢轴 `pivot` | 分件绘制要点 |
| :--- | :---: | :---: | :---: | :--- |
| `tail` | `-30` | `[528, 16, 480, 320]` | `(0.22, 0.55)` | 鳞片龙尾，尾根延伸至枢轴内侧防甩尾穿帮 |
| `wing_l` | `-20` | `[16, 528, 320, 352]` | `(0.84, 0.46)` | 左蝠翼，翼根锚定在右侧中上 |
| `wing_r` | `-20` | `[368, 528, 320, 352]` | `(0.16, 0.46)` | 右蝠翼，与左蝠翼严格镜像对称 |
| `ribbon_back` | `-10` | `[720, 528, 288, 352]` | `(0.50, 0.16)` | 飘动流苏与腰饰飘带，顶部锚点藏于腰部后方 |
| `torso` | `0` | `[16, 16, 480, 480]` | `(0.50, 0.52)` | 本体头身、紫色龙角、六环花结发饰主体 |
| `face_overlay` (`optional`) | `+20` | `idle [528,368,144,128]` / `hit [696,368,144,128]` / `cast [864,368,144,128]` | `(0.50, 0.50)` | 可选独立表情贴片（实色大白眼/微醺腮红/双股口水）；若直接画在 `torso` 上，留全透明即可 |

---

## 5. Anti 侧接入清单（验收门禁）

1. 在 `packages/render-webgl/src/` 新增 `sprite-rig.ts`（解析 `rig-manifest.json`、管理 `RigRuntimeState` 与阻尼弹簧解算），零外部依赖。
2. 扩展 `shaders.ts` 中 `SPRITE_VERT` 支持 `uPivot` 与 `uUvRect`（保留单图默认参数兼容性）。
3. 在 `renderer.ts` 增加 `loadRigManifest(url: string)`，启动时由 `apps/web/src/main.ts` 加载 `/assets/sprites/rig-manifest.json`；存在图集时走多部件绘制，缺失时无感降级到 `fallbackTexture`。
4. 保持 `L6.5` 双通道敌机显影、`L8.5` Shift 判定点置顶与 `uHitFlash` / `uShock` / `uBackdropScale` 行为不变。
5. 完成后通过全量门禁：`pnpm check:boundaries`、`pnpm typecheck`、`pnpm test`、`pnpm build`。
