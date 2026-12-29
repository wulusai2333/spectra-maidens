# Dual-License Notice & Art Asset License

Copyright (c) 2026 wulusai2333 (`prism-danmaku`)

This repository is dual-licensed by content type so that the game engine and web client remain free open-source software while character artwork and visual assets remain strictly NonCommercial.

| Scope | Path | License |
| :--- | :--- | :--- |
| **Source Code & Tooling** | `packages/**`, `apps/web/src/**`, `apps/web/index.html`, `tools/**`, `*.ts`, `*.mjs`, `*.css`, `*.json` (excluding art assets below) | **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** — see [LICENSE](./LICENSE) |
| **Art, Visual Assets & Character Sprites/Portraits** | `apps/web/public/assets/**` (compiled pixel sprites, 8-frame animation sheets, transparent WebP portraits, and derivative visual assets) | **Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (`CC BY-NC-SA 4.0`)** |

---

## Asset Provenance & Attribution（美术资产来源与致谢）

- **Runtime Art Pipeline**：仓库内提交的 `apps/web/public/assets/**`（18 角色 × 3 形态共 54 张静态像素精灵、54 张 8 帧动态表与透明 WebP 立绘）均由作者使用 Banana3 生成的原始序列图（本地 `assets-src/characters/sheets` 与 `sheets_transparent_2k`）经由 `tools/` 自动化脚本裁切、像素化与压缩产出。体积庞大的 2K 源图、历史废案及网络参考图均已通过 `.gitignore` 排除在 Git 仓库之外，**不会提交任何网络原图或废案**。
- **Character Design Credits（角色原型致谢）**：角色形象设计参考来源广泛，**主要以 ZipZipPipe 的角色原型设计为主**，并融合了社区同人/拟人设定。由于上游参考原型包含非商用协议限制，本项目**全部美术与视觉资产统一遵循非商用协议 `CC BY-NC-SA 4.0`**，仅限非商业学习、交流与同人二创使用。

---

## Art & Visual Assets — CC BY-NC-SA 4.0

All character illustrations, pixel sprites, animation sheets, portraits, and visual art files under `apps/web/public/assets/` are licensed under the **Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License (CC BY-NC-SA 4.0)**.

### Summary of Terms

You are free to:
- **Share** — copy and redistribute the material in any medium or format.
- **Adapt** — remix, transform, and build upon the material.

Under the following terms:
- **Attribution (BY)** — You must give appropriate credit to `wulusai2333` (`prism-danmaku`) and the upstream character design prototypes (including ZipZipPipe), provide a link to the license, and indicate if changes were made.
- **NonCommercial (NC)** — You may **not** use the material for commercial purposes (including commercial games, paid distribution, ad-monetized mirrors, merchandise, or commercial resale).
- **ShareAlike (SA)** — If you remix, transform, or build upon the material, you must distribute your contributions under the same `CC BY-NC-SA 4.0` license.

Full legal code: <https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode>
