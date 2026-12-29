# 幻想棱镜 · Spectra Maidens（`prism-danmaku`）

> 宣传别名：**《AI 娘弹幕大乱斗》 / LLM Danmaku!**
> 在线游玩：<https://danmaku.wulusai.net/>

![幻想棱镜 · Spectra Maidens 实机弹幕截图（Gemini 紫发猫耳 迎战 200 层隐藏终主糖包）](./docs/screenshots/gameplay-showcase.webp)

一款基于 **TypeScript + WebGL2 + WebAudio** 构建的纵版弹幕游戏，采用严格六轴正交解耦的 Monorepo 架构，将 **特效实验室**、**无尽增量推进 v3** 与 **经典东方 6 面 + 隐藏 Extra 7 面街机挑战** 统一于同一套确定性 60Hz 引擎与渲染底座之上。

---

## 核心特色

### 三大独立玩法板块（入口统一、统计与存档严格隔离）
1. **增量推进 v3（Incremental · `'arcade'`）**
   - **「1 专属主武 + 3 副武槽 + 至多 4 进阶大招槽」** 分层构筑体系：18 位自机各配专属主武，50/100/150/200 层击破大 Boss 解锁进阶大招槽，配合 **频率硬上限 + 溢出射速转伤害**，清透不糊屏且不亏 DPS；
   - **永不退层 & 双轨拾取**：取消血条/护盾，受击叠紊乱与短暂停火恢复；GP 球落底自动 `1.0×` 回收（纯挂机零损失），主动冲顶收点线（PoC）获高倍加成；
   - **50 层起解锁「棱镜重构」转生**，并在 **200 层 / 250 层** 引入双隐藏奇袭 Boss **糖包（十亿日活奶龙真身）** 与 **降智龙（深夜 INT4 量化态）**。
2. **东方 6 面 + 隐藏 Extra 7 面（Touhou STG · `'touhou'`）**
   - 固定数值、**零局外数值碾压**，支持 Easy / Normal / Hard / Lunatic 四档结构难度；
   - 18 位自机全部收紧至 **`±15%` 公平 DPS 门禁**，各具专属可视子机阵型与灵击 Bomb 演出；支持 **10 帧决死（Deathbomb）**、残机/Bomb 碎片合成与分数奖残；
   - 6 面 Q 版 Boss（`doubao` → `glm` → `grok` → `claude` → `gemini` → `gpt`）+ 6 位少女中 Boss + **隐藏 Extra 7 面「深夜降智星海」（降智龙 3 符 + 糖包 5 符，含 1 秒成女假动作终符）**，共 **26 张命名符卡**、37 组覆盖全 18 角色的彩蛋对话（对话期间自动暂停）与 1CC / 续关 / Extra 多结局剧情。
3. **特效实验室（Lab · `'sandbox'`）& 发布版严格隔离**
   - 开发版（`pnpm dev`）默认开启全内容调试、12 武器全开、26 张符卡一键单练与隐藏 Boss 召唤；
   - 发布版（`pnpm build` / `?release=1`）自动隐藏并封禁一切实验室入口，Extra 7 面需通关任意难度 6 面解锁（或连点大厅徽章 5 次开启隐藏测试开关）。

### 引擎、视听与 54 形象生态
- **确定性 60Hz SoA 模拟引擎**（`@danmaku/engine`）：零 GC 热路径、大数运算（`BigNum`）、种子可复现、本地自动存盘与退页即存，内置 **🤖 超级 AI 观战托管（电子斗蛐蛐）**，支持零作弊纯输入微操穿弹缝、激光闪避、冲顶收点与 10 帧绝境决死。
- **WebGL2 程序化 SDF + 54 套 8 帧像素精灵渲染管线**（`@danmaku/render-webgl`）：
  - 18 角色 × 3 档形态（Q 版小怪 / 少女版精英与中 Boss / 成女版旗舰 Boss）全部上岗，画廊升级为「全息战斗图鉴」（语录、小传、六维手感数值条与 Boss 符卡收集联动）。
- **纯程序化 WebAudio 街机音合成器**（`@danmaku/audio`）：18 种节流街机 SFX、4 档动态演进 BGM、Extra 7 面高张力 G# 小调专属变奏、16 复音上限与切后台自动挂起。

---

## 快速开始

环境要求：Node.js `>= 22`、pnpm `11.x`（前端运行与构建不依赖 Python）。

```powershell
pnpm install             # 安装 workspace 依赖
pnpm dev                 # 启动 Vite 开发服（默认 http://127.0.0.1:5173/）
```

### 五道质量门禁命令
```powershell
pnpm check:boundaries    # 架构分层边界检查（core 零领域词 / engine 不依赖 content / 渲染音频只读）
pnpm check:assets        # 全员 18×3 静态精灵 + 54 动态表 + 立绘零断链校验
pnpm typecheck           # 全仓 TypeScript 严格类型检查
pnpm test                # 运行 Vitest 全量自动化单测（14 文件 / 71 用例）
pnpm build               # 生产构建（输出至 apps/web/dist）
pnpm pack:offline        # 打出 ~8MB 绿色免安装离线包（含零依赖 双击开玩.bat，输出至 release/）
```

---

## 仓库结构

```text
├── apps/web/                # Vite + TypeScript Web 交互壳（主大厅、三板块 HUD、全息战斗图鉴与档案）
│   └── public/assets/       # 编译后的运行时像素精灵、8 帧动态表与透明 WebP 立绘（CC BY-NC-SA 4.0）
├── packages/
│   ├── core/                # 纯底层原语（BigNum、确定性 RNG、SlotPool、只读 RenderSnapshot 契约；零领域词）
│   ├── engine/              # 60Hz 确定性模拟世界（world / combat-collision / touhou-director / snapshot-publisher / pickups / prestige）
│   ├── content/             # 声明式内容注册表（18 自机档案、12 武器、26 分支、8 共鸣、敌人与弹幕配方）
│   ├── render-webgl/        # WebGL2 9 层 SDF/光束/54 精灵池渲染器与追踪曲线拖尾缓冲
│   └── audio/               # 纯 WebAudio 街机音效与动态步进音序器 BGM（含 Extra 7 变奏）
├── docs/                    # 事实架构、玩法规格、需求变更履历、宣传指南及 archive/ 历史归档
├── tools/                   # 边界检查、资产校验与像素精灵自动化产线脚本（原始 2K 源图保存在本地 assets-src/，不入库）
├── DESIGN.md                # 文档总入口与事实速览
└── HANDOVER.md              # 最新版本交接与工程守则
```

---

## 许可协议
- 代码许可：`AGPL-3.0-only`（见 [LICENSE](./LICENSE)）
- 角色与美术素材许可：**统一采用非商用协议 `CC BY-NC-SA 4.0`**，原型致谢与来源说明详见 [LICENSE-ASSETS.md](./LICENSE-ASSETS.md)
