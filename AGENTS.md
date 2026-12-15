# AGENTS.md — SMWP Web Editor

## 项目概览

- 纯静态 Web 编辑器：直接读写 Super Mario Worker Project 关卡（`.smwl` / `.mfl` / `.smwlx`），无构建步骤、无第三方依赖；`index.html` + ES Module。
- 主要文件：`js/app.js`（组合根：核心状态/工具、撤销/模态、事件绑定与初始化，并注入子模块依赖；画布绘制、全景图、指针/触摸手势仍在此）、`js/selection.js`、`js/item-pane.js`、`js/settings-panels.js`、`js/media-pickers.js`、`js/canvas-overlays.js`、`js/palette.js`、`js/dialogs.js`、`js/region-tools.js`、`js/water-controls.js`、`js/place-wizard.js`、`js/item-drag.js`、`js/fill-interaction.js`、`js/info-preview.js`、`js/eraser-ui.js`、`js/accurate-move.js`、`js/modes.js`、`js/view-status.js`、`js/sidebar.js`、`js/io.js`、`js/check-pane.js`、`js/navigation.js`、`js/image-cache.js`（以上功能模块职责见 `README.md` 目录结构）、`sw.js`（图片资源 Service Worker 缓存）、`js/level.js`（格式解析、序列化、gzip、体检）、`js/items.js`（图标、坐标补正、行内参数）、`js/touch.js`（触屏意图判定）、`js/stepwizard.js`（分步放置的几何/参数辅助）、`js/platform.js`（移动平台识别）、`js/i18n.js`（中英文案，含移动端 `.touch` 文案）、`js/manifest.js`（生成文件，勿手改）、`css/app.css`、`assets/`（素材）、`source/`（GM82 源数据副本）、`tools/`、`test/`。
- 原版行为基准（**只读，不得修改**）：`../smwp_gm82/Super-Mario-Worker-Project-GM82/`（GameMaker 8.2 工程，v1.8.0-beta.3，`global.version=1715`）。关卡格式与坐标补正以它为准；编辑器交互以它为参考，不要求逐项 1:1 复刻，应按桌面端/移动端 Web 的人性化操作进行调整（见下方「交互设计原则」）。
- 与 GM8 编辑器的功能差距、待办与对齐修正，统一登记在 [`MAINTENANCE.md`](MAINTENANCE.md)。**开工前先读它。**

## 交互设计原则（强制）

- GM82/GM8 源码是行为参考，不是交互上的硬性 1:1 要求；功能与交互应以桌面端和移动端 Web 用户都能方便操作为先。
- 手机端没有鼠标滚轮与悬停。凡通过滚轮、悬停或键盘完成的操作，必须提供触屏可达的等价入口（例如迷你浮动面板、滑条、数字输入、按钮等），不能把滚轮/悬停作为唯一方式。
- 新增或调整功能时，同时考虑桌面端与移动端的可发现性、可达性与误触；GM8 行为与 Web 易用性冲突时优先易用性，并在提交说明与 README 中记录差异。

## Git 操作约束（强制）

- 如果用户没有在本次对话中明确要求 commit 或 push，禁止自行执行 `git commit`、`git push` 或 `git commit --amend`；完成修改后把变更留在工作区，并在交付说明中注明尚未提交。
- 用户只明确要求 commit 时只提交，不要 push；只有明确要求 push 时才推送。

## 维护文档规则（强制）

**每做完一个功能，必须删除 `MAINTENANCE.md` 中已做完的内容。**

- **完成一个条目**（未实现或部分实现）：删除 `MAINTENANCE.md` 中该条目（含子项），并同步更新第 0 节统计与第 2 节功能域表（`未实现/部分实现 -1`、`已实现 +1`，总数不变），在提交信息里写明关闭的条目编号（如 `关闭 EDIT-07`）。
- **只完成一部分**：把条目改写为剩余缺口，或在条目内拆出未完成子项；更新状态与统计（未实现→部分实现时 `未实现 -1`、`部分实现 +1`），**不要删除**。
- **修完对齐修正项（FIX）**：删除该条，`FIX 计数 -1`。
- **决定不做**：把条目从第 4/5 节移到第 7 节「不适用 / 平台遗留 / 非编辑器」并写明理由，同步更新统计。
- 编号一经分配不复用、不重排；删除后编号留空。
- 不允许把已完成条目留在待办里，也不允许只改状态不更新统计。
- 统计口径、条目证据与验收标准都在 `MAINTENANCE.md`；条目里的行号是 2026-12-14 盘点快照的，后续按函数名/关键词检索定位。

## 完成定义（DoD）

一个功能/修正项只有在满足以下条件后才算完成，才能从 `MAINTENANCE.md` 删除：

1. 条目「验收」全部满足；GM8 有明确行为时优先参考并对齐；明显 bug/怪癖或不适配 Web/移动端的交互可做用户友好的调整（需在提交说明与文档中注明）。
2. `node --test test/roundtrip.test.mjs` 通过；`node tools/smwl.mjs roundtrip .` 无 mismatch。涉及新逻辑的补自动化测试。
3. 界面可操作，文案中英齐全（`js/i18n.js`）；用户可见行为变化同步更新 `README.md`（功能 / 操作 / 已知限制）。
4. 改动未破坏未修改内容的字节级回写（round-trip）；保存/打开仍能正确读写规范关卡。
5. 已从 `MAINTENANCE.md` 删除对应条目并更新统计。

## 开发与验证

- 无构建：改完用静态服务器 + 浏览器验证：
  ```bash
  python -m http.server 8765 --bind 127.0.0.1
  # 打开 http://127.0.0.1:8765/index.html
  ```
  ES Module 必须经 HTTP，不能 `file://`。
- 模块拆分约定：从 `app.js` 拆出的界面子模块不反向 import `app.js`；应用级依赖由 `app.js` 组合根通过 `configureX(deps)` 注入，纯逻辑直接 import 对应工具模块。新增/调整拆分时同步更新 README 目录结构与本节。
- 测试与无头工具：
  ```bash
  node --test test/roundtrip.test.mjs
  node tools/smwl.mjs roundtrip .
  node tools/smwl.mjs check test/fixtures   # PowerShell 不展开通配符，传目录
  ```
- **字节级保守**：在规范样本下，未修改的头部、地形行、物件行、尾部设置行应原样回写；只有 dirty 项重新编码（非规范文本、BOM、混合换行等边界见 `MAINTENANCE.md` FIX-11 与 README）。改动格式/序列化逻辑必须跑 roundtrip 测试；不要新增会扩大「非规范文本被规范化」范围的改动。
- 格式与坐标补正以 GM82 源码为准（`Load_Script_*` / `Save_Script_*` / `o_ed*.gml`）；`js/items.js` 的 `OFFSETS` 与 `extraFields` 的 start/len 必须能从源码逐位对上。
- 素材/清单：改动 `assets/` 或 `source/` 后运行 `python tools/build_manifest.py` 重新生成 `js/manifest.js`；并同步 `index.html` 里 css / manifest / app 三处 `?v=` 缓存串（可递增日期字母），否则浏览器会沿用旧清单；改动 `assets/` 或 `img/` 下图片时还要递增 `sw.js` 的 `IMAGE_CACHE_VERSION`，否则已缓存图片会继续使用旧文件。
- 文案：界面文案一律走 `t('key')`，HTML 用 `data-i18n`；新增文案中文、英文都要补（`js/i18n.js`）。关卡体检消息也按语言格式化。
- **浏览器快捷键约束**：不要绑定 `F5`（会刷新页面）；需要 F5 语义的功能（如 VIEW-04 实心显隐）只提供按钮/勾选入口。新增功能键若与浏览器默认行为冲突，需 `preventDefault()` 或改绑其他键，并在 README 操作表说明。
- 用户可见能力变化要同步更新 `README.md` 的「功能 / 已知限制 / 格式实现对照」。
- 编辑器交互难以无头验证时：至少做静态检查 + 现有测试，并在交付说明里写清未验证项；能补自动化测试就补。
- 不要提交调试/临时产物；分析草稿（如 `.gap-analysis/`，已在 `.gitignore`）不入库。

## 当前状态与已知限制

- 功能清单与已知限制见 `README.md`。
- 对 GM8 编辑器的剩余差距见 `MAINTENANCE.md`（**唯一待办清单**；统计数字以该文件第 0 节为准）。
- 盘点快照：2026-12-14 21:20 +08:00 初始；2026-12-14 22:30 收尾完成，功能收尾提交 `561e6ff`（其后为本快照文档提交，HEAD 以 `git log -1` 为准；工作区干净；待办 0，统计见 `MAINTENANCE.md` 第 0 节）。本轮关闭 EDIT-10/11/12/13/14/15、PARAM-02/05/06/08/11/13/16/17/18/20、SET-07；多人联机 NET-01～05 移入第 7 节 X-14（纯静态前端无后端/信令）。磁盘上若出现新的未提交实现，以 `MAINTENANCE.md` 的实际内容为准并同步删除已完成项。
- 并行协作时：一个写入者负责一个文件/范围；修改 `MAINTENANCE.md` 前先同步，避免并发删除冲突。
