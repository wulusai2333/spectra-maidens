# 项目交接文档（HANDOVER）

> **项目名称**：幻想棱镜 · Spectra Maidens（仓库名 `spectra-maidens`，包空间 `prism-danmaku`）
> **宣传别名**：《AI 娘弹幕大乱斗》 / LLM Danmaku!
> **工作目录**：`F:\Game\Gemini`
> **GitHub 仓库**：<https://github.com/wulusai2333/spectra-maidens>
> **线上部署地址**：<https://danmaku.wulusai.net/>（GitHub Pages 自定义域名，已配置 `apps/web/public/CNAME`）
> **交接时间**：2026-12-30（**v1.0 全面收官、GitHub 开源上线、CI 与 Pages 双绿灯**）
> **下一阶段任务**：**制作并发布宣传视频《AI 娘弹幕大乱斗》 / LLM Danmaku!**（完整分镜与录屏手册见 [docs/promo-video-plan.md](./docs/promo-video-plan.md)）。

---

## 一、快速启动与验收命令

环境要求：Node.js `>= 22`（实测 `v22.19.0`）、pnpm `11.x`（实测 `11.21.0`）、Python `3.14` + `Pillow`（仅本地重建精灵/立绘产线使用，前端运行与构建不依赖 Python）。

```powershell
pnpm install                         # 安装 workspace 依赖
pnpm dev                             # 启动 Vite 开发服（DEV 模式默认全内容可测，录宣传片首选）
pnpm check:boundaries                # 架构分层边界检查（core 零领域词 / engine 不依赖 content / 渲染与音频只读）
pnpm check:assets                    # 全员 18×3 静态精灵 + 54 动态表 + 分形态立绘零断链校验
pnpm typecheck                       # 全仓 TypeScript 严格模式检查（noUncheckedIndexedAccess 开启）
pnpm test                            # 运行 Vitest 全量自动化测试
pnpm build                           # 生产构建（输出 apps/web/dist，相对路径 base: './'，发布版默认锁定实验室）
python tools/extract-first-frames.py # 从本地 assets-src/sheets_transparent_2k/ 无损切出 54 张透明 PNG
python tools/rebuild-roster.py       # 一键全量重建 54 静图 + 54 动态表 + 54 分形态立绘 + pixel-roster.json
```

**当前五道门禁 + 云端 CI/CD 实测状态（全部绿灯）**：
- `pnpm check:boundaries`：**0 violations**
- `pnpm check:assets`：**18 characters, 54 sprites, 18 default + 54 tier portraits, 54 animated sheets, 0 errors**
- `pnpm typecheck`：**0 errors**
- `pnpm test`：**17 test files / 95 tests passed**（含 Lunatic/Extra 7 级 TAS AI 观战代打、18 自机 ±15% 公平 DPS 门禁、1–200 层双 Bot 与视觉密度压测、对话暂停、实验室全员精灵校验、WebGL2 资源恢复、全 AudioNode 音频时间线预算、旧档兼容与原子导入及全部审计回归用例；另提供 `pnpm test:perf` 显式多轮 60Hz 性能基线）
- `pnpm build`：**PASS**（46 modules，生产 JS 约 `150.36 kB` gzip；`pnpm pack:offline` 可一键打出 `7.40 MB` 绿色离线压缩包）
- **GitHub Actions**：`CI`（37s）与 `Deploy GitHub Pages`（31s）均全绿，线上首页及运行时资产返回 `HTTP 200 OK`
- **仓库体积与合规**：`assets-src/`（~380 MB 原始 2K 源图、历史废案、参考网图）与 `__pycache__/` 已写入 `.gitignore` 仅留存本地；入库全仓 Git 对象总计仅 **9.74 MiB**，最大图片 `133.8 KB`；已配齐 20 个 GitHub Topics 与 README 实机封面图；[LICENSE-ASSETS.md](./LICENSE-ASSETS.md) 已声明全部美术资产统一采用 **`CC BY-NC-SA 4.0` 非商用协议**并致谢 **ZipZipPipe** 原型设计。

---

## 二、已完成里程碑全景（Phase 0 ~ Phase 4C + 线上发布）

### 1. 三板块统一架构 & 发布版/开发版严格隔离
- **三板块分流**：**特效实验室（`'sandbox'`）** / **增量推进 v3（`'arcade'`）** / **东方 6 面 + Extra 7 面街机（`'touhou'`）**，存档与生涯统计彻底隔离。
- **开发版 vs 发布版 + 隐藏开关**（`apps/web/src/main.ts`、`apps/web/src/styles.css`）：
  - **开发版（`pnpm dev` / `?dev=1`）**：默认开启 `DEV · 全内容可测`，可直达实验室、Extra 7 面与全部 26 张符卡单练，并支持时间慢放（`0.25×/0.5×`）与一键召唤隐藏 Boss——**非常适合录制宣传视频**。
  - **发布版（`pnpm build` / `?release=1` / 线上 Pages）**：通过 `body[data-release-locked="1"]` + 运行时硬拦截，彻底隐藏并封禁一切实验室入口，主大厅呈对称双列布局；Extra 7 面需通关任意难度 6 面解锁（或**连点主大厅顶部徽章 5 次**开启隐藏测试开关）。

### 2. 增量模式 v3 & 双隐藏奇袭 Boss（200 层糖包 / 250 层降智龙）
- **「1 专属主武 + 3 副武槽 + 至多 4 进阶槽」**：7 把轻盈副武（开局 1 槽，8/20 层解锁第 2/3 槽）+ 5 把重型进阶大招（50/100/150/200 层击破大 Boss 解锁并免费三选一），配合**频率硬上限 + 溢出射速转伤害（最高 `3.2×`）**与低频错峰节拍，清透不糊屏且不亏 DPS。
- **双隐藏 Boss 入驻增量 200+ 层**：`200 层` 登场隐藏终主 **糖包（十亿日活奶龙真身）**（Q 版豆包 + 阶段 IV 1 秒成女假动作瞬切 Q 版），`250 层` 登场隐藏奇袭 **降智龙（深夜 INT4 量化态）**（Q 版 GPT），击破额外奖 **+3 棱镜结晶**与 `1.45×` 里程碑增幅。

### 3. 东方 6 面 + Extra 7 面 · 18 自机全精雕 · 全员剧情与多结局
- **18 位自机全精雕**：全部 18 位自机均配齐专属主武子弹配方（DeepSeek 分裂鲸针、豆包弹跳甜甜圈、千问停顿绽放折扇、Kimi 蛇行共振笛波、Mistral 真·回旋法棍、文心消弹墨韵护壁脉冲等）、被动视觉反馈、专属可视子机阵型与 Bomb Cut-in，东方模式 DPS 收紧至 **`±15%` 公平门禁**。
- **4 档结构难度 + 26 张独立符卡**：Easy/Normal/Hard/Lunatic 严格分层，开场符卡护甲 + Bomb 伤害上限杜绝 Boss 蒸发；4 种 Boss 弹幕原语（反弹、旋瓣、停顿变轨、带真实判定与擦弹的预警激光）；6 面 18 张 + Extra 7 面 8 张（降智龙 3 符 + 糖包 5 符，含 1 秒成女假动作终符）。
- **全 18 角色剧情与多结局**：6 面 + Extra 7 面均配 3–4 句战前对白 + 战后感言 + 37 组覆盖全 18 自机的彩蛋对话；实装 6 面 1CC（18 自机专属尾声）/ 算力续费通关 / Extra 7 面传说制霸多结局剧情。

### 4. 54 形象生态 · 全息战斗图鉴 · Extra 7 专属 BGM
- **54 形象全模式上岗**：不仅东方模式，实验室与增量模式的全部普通怪/靶阵也已统一分配 Q 版（`100..117`）像素精灵、精英分配少女版（`200..217`），彻底告别几何方块。
- **全息战斗图鉴**：画廊升级展示角色签名语录、背景小传、六维手感数值条、增量/东方武装档案及 Boss 符卡收集进度联动。
- **程序化音频**：18 种街机 SFX、4 档动态演进 BGM、Extra 7 面与增量隐藏双 Boss 专属 **G# 小调 168/178 BPM 高张力 BGM 变奏**。

### 5. 历次实机验收清零的全部体验问题（共 9 项）
1. Shift 判定红点与魔法阵严格同心（清零 `visualOffsetY`）。
2. 画廊 8 帧动图像素锁帧防闪烁（`256×128`，`dataset.bgUrl` 脏检查）。
3. DEV 模式符卡收集册「🎯 单练」防 100ms 刷新吞点击（指纹脏检查 + 事件委托）。
4. 对话框与 Cut-in `mask-image` 留白消除光晕硬边穿帮。
5. **东方模式对话期间完全暂停模拟**，取消自动跳过，按 `Z / Enter / Space` 或点击逐句推进且不误放 Bomb。
6. **增量/全局文字与 Cut-in 显示时长全面拉长**（长句飘字 `3.4–6.4s` 慢漂、Boss Cut-in `5.0s`、自机 Cut-in `3.4s`、宣言条 `4.5–5.7s`）。
7. **实验室 & 增量普通怪/精英全员换装 54 像素精灵**，零几何方块。
8. **画廊三形态切换按钮保留当前选中 AI 娘**（不再误跳回当前出战角色 `deepseek`）。
9. **主大厅切人 `◀` / `▶` 紧贴角色头像两侧**，不再被拉远误认为播放键。

---

## 三、核心文件与文档索引

| 模块 | 关键文件路径 | 职责 |
| :--- | :--- | :--- |
| **总入口与事实文档** | `README.md`、`DESIGN.md`、`docs/architecture.md`、`docs/gameplay-spec.md`、`docs/requirements-history.md`、`docs/promo-video-plan.md` | 仓库主页、事实技术与玩法规格、需求变更履历与 **宣传视频分镜/录屏指南**（旧版草案均已归档至 `docs/archive/`） |
| **版权与开源声明** | `LICENSE`、`LICENSE-ASSETS.md` | 代码 `AGPL-3.0-only` + 全部美术资产非商用 `CC BY-NC-SA 4.0`（致谢 ZipZipPipe） |
| **CI/CD 流水线** | `.github/workflows/ci.yml`、`deploy-pages.yml` | 推送 `main` 自动跑五道门禁 + 自动发布 GitHub Pages |
| **只读契约** | `packages/core/src/presentation.ts` | `RenderSnapshot`（严禁出现领域词） |
| **角色与内容** | `packages/content/src/characters.ts`、`bullets.ts`、`enemies.ts`、`weapons.ts`、`synergies.ts` | 18 自机全精雕档案、14 种专属主武弹型、双隐藏 Boss 蓝图、12 武器分层 |
| **东方与主引擎** | `packages/engine/src/touhou-mode.ts`、`touhou-director.ts`、`world.ts`、`director.ts`、`snapshot-publisher.ts` | 4 档难度、26 符卡、37 组彩蛋与多结局、对话暂停、增量 200/250 层隐藏 Boss |
| **WebGL2 与音频** | `packages/render-webgl/src/renderer.ts`、`pixel-roster.ts`、`packages/audio/src/audio-engine.ts` | 54 套 8 帧动态精灵池、相对路径加载、Extra 7 面 G# 小调程序化 BGM |
| **Web 交互壳** | `apps/web/vite.config.ts`、`index.html`、`src/main.ts`、`src/styles.css`、`src/floating-text.ts` | 子路径安全构建（`base: './'`）、全息战斗图鉴、Dev/Release 严格隔离、读字友好时长 |
| **自动化测试** | `packages/*/tests/*.test.ts`、`apps/web/tests/*.test.ts`（**17 文件 / 95 用例**） | 含 `phase4a` / `phase4b` / `phase4c` / `audit-regressions` / `renderer-lifecycle` 完整回归门禁 |

---

## 四、下一阶段交接清单：宣传视频《AI 娘弹幕大乱斗》/ LLM Danmaku!

直接按 [docs/promo-video-plan.md](./docs/promo-video-plan.md) 推进即可，推荐顺序：
1. **启动本地 DEV 录屏环境**：运行 `pnpm dev` 打开本地地址，使用 `1920×1080` 或 `1440×900 @ 60fps` 录制（若录竖屏版直接裁切中间 2:3 战场区）。
2. **按分镜表批量抓取 6 组核心镜头**：
   - Hook：符卡单练 `spell.ex_5`（糖包 1 秒成女切 Q 版终符）；
   - 群像：全息战斗图鉴快速切换高人气角色与三形态动图；
   - 增量爽刷：实验室 `全武器满开` + `200层糖包` + `Space` 超载（顺带录 Mistral 回旋法棍 / DeepSeek 鲸针）；
   - 东方硬核：彩蛋互怼对话 + `spell.s3_1` 红线激光擦弹 + 10 帧决死 Bomb Cut-in；
   - 隐藏高潮：`spell.ex_mid_2` 降智龙 429 限流激光 + 实验室 `0.5×` 慢放升格镜头；
   - 结尾 CTA：切换 `?release=1` 录干净的正式版主大厅定版，叠上线上试玩链接 `https://danmaku.wulusai.net/`。
3. **剪辑与合规提醒**：
   - 可直接使用游戏内原声程序化 BGM，或在设置里拉低 BGM 仅留 SFX 另配外部高燃曲；
   - 封面图可直接复用 `docs/screenshots/gameplay-showcase.webp` 叠加 `apps/web/public/assets/portraits/roster/` 透明立绘（或本机 `assets-src/characters/sheets_transparent_2k/` 超清源图）；
   - 视频简介与片尾务必保留 **非商用说明（`CC BY-NC-SA 4.0`）与 ZipZipPipe 角色原型致谢**。

---

## 五、关键开发避坑铁律（后续如需微调代码务必遵守）

1. **子路径安全铁律**：`apps/web/vite.config.ts` 保持 `base: './'`，新增任何前端资源加载必须走 `assetUrl(...)` 或相对 `assets/...`，严禁硬编码根绝对 `/assets/...`（否则 GitHub Pages 子路径 `/spectra-maidens/` 会 404）。
2. **本地源图隔离铁律**：`assets-src/`（~380 MB）永远保留在 `.gitignore`，只提交 `apps/web/public/assets/` 编译后的小体积运行时产物。
3. **`packages/core` 零领域词铁律**：`tools/check-boundaries.mjs` 拦截一切领域词，快照/槽位保持通用数字编码。
4. **Shift 同心 & 画廊像素锁帧 & 100ms 脏检查铁律**：禁止恢复非零 `visualOffsetY`；`.sheet-anim-box` 保持像素位移 `256px 128px`；弹窗列表必须脏检查防吞点击；`mask-image` 容器留足 `> 2×` 阴影半径的内边距。
5. **发布版隔离铁律**：任何新调试入口必须在 `body[data-release-locked="1"]` 隐藏并在 JS 入口加 `if (!devUnlockActive) return;` 硬拦截；推送 `main` 前执行五道门禁确认全绿。
