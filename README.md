# SMWP Web Editor

用浏览器直接读写 Super Mario Worker Project 关卡（`.smwl` / `.mfl` / `.smwlx`）的独立编辑器。
GM8.2 没有 CLI，改关卡、查格式、批量验证都只能开 IDE；这个仓库把「编辑 / 检查 / 转换」拆出来，跑在普通浏览器和 Node 里。

- 纯静态：`index.html` + ES Module，无构建步骤、无第三方依赖。
- 字节级保守：未修改的头部、地形行、物件行原样回写；只有动过的内容才重新编码。
- 自带无头工具：`tools/smwl.mjs` 可在命令行做统计、体检、导出明文和 round-trip 回归。
- 界面：暗色 / 亮色主题（默认跟随系统，可手动切换并记住），简体中文 / English（默认跟随浏览器，可切换并记住）。
- 移动端：≤860px 时左右面板变为抽屉，画布右侧有撤销/重做/适应/缩放的浮动工具条，支持双指缩放与拖动。
- 素材已打包在仓库内，不再依赖 GM82 工程目录。

## 快速开始

在本仓库根目录起一个静态服务器：

```bash
# 在本仓库根目录（index.html 所在目录）执行
python -m http.server 8765 --bind 127.0.0.1
```

打开：

```
http://127.0.0.1:8765/index.html
```

可以用「打开关卡…」或把 `.smwl` 拖进画布。仓库自带测试关卡，可直接带参数载入：

```
http://127.0.0.1:8765/index.html?open=/test/fixtures/gzip.smwl
```

> 必须用 HTTP：`app.js` / `level.js` 是 ES Module，`file://` 下会被浏览器的 CORS 策略拦掉。

## 目录结构

```
index.html
css/app.css
js/
  app.js          编辑器 UI / 画布 / 交互
  level.js        关卡格式解析、序列化、gzip、体检
  items.js        物件图标、编辑器坐标补正、行内参数
  i18n.js         中英文案
  manifest.js     生成文件：方块表 / 精灵表 / 背景表 / 名称
assets/
  sprites/        编辑器用到的精灵库（56 个 bank，含每帧 PNG 与 sprite.txt，均来自 GM82 项目）
  backgrounds/    背景 PNG
source/           manifest 生成用的 GM82 源数据副本
  blocks_palette_data.gml
  background_table_init.gml
  names.md            物品名称对照（从 GM82 AGENTS.md 摘录）
tools/
  build_manifest.py  由 source/ + assets/ 生成 js/manifest.js
  smwl.mjs           无头 CLI
test/
  roundtrip.test.mjs
  fixtures/          plain.smwl / gzip.smwl
img/               SMWP 图标与 favicon
```

## 功能

- 打开：`.smwl`/`.mfl`（自动识别 gzip）、`.smwlx`（明文）；UTF-8 失败时回落 GB18030 解码。
- 背景：按 `background_table_init.gml` 的图层表绘制（多层、平铺、纵向/双向缩放、固定偏移与视差），随关卡背景编号切换。
- 地形：方块面板沿用 SMWP 编辑器的排版——每页 12 列 × 7 行、共 5 页，空格位置保留；直接取 `s_blocks_sheet` 大表的原始格子。左键画、右键擦、Alt+左键吸取。
- 物件：敌人（含喷火枪 49）/ 景物 / 标记 / 奖励，图标直接读 `sprites/` 下的游戏素材；模仿者（景物 42）按方块编号取大表、坦克轮子（44–46）用专用精灵。缩到 35% 以下时给景物/奖励补分类色小方块，避免整关预览时看不见。
- 关卡设置：关卡x/y长度、关卡名称、关卡作者、关卡时间、重力、库巴能量、流体表面高度、关卡背景、背景音乐、附加设置项、`layerord`（水面图层）、`version`（关卡版本）、自动流体目标高度 T1/T2/涨落速度/延迟、7 项天气等级（术语对照 Mario Forever 百科《Super Mario Worker Project/代码列表》）。
- 物件参数：坐标、原始参数串，以及结构化字段（信息砖文本、卷屏速度、流体目标/速度、镜头区域、桥类型、龟壳/刺类型、跳乌龟高度、鱼区域、喷火枪方向等）。
- 撤销 / 重做：绘制一笔、放置/删除/移动物件、改设置都可撤销（Ctrl+Z / Ctrl+Y），按钮与快捷键都会提示操作名。
- 保存：gzip `.smwl`、明文 `.smwlx`、解析后的 JSON。
- 全景图：一键把整关渲染成 PNG；绘制顺序与特殊物件（探照灯轨道、鱼区域、地刺方向、龟壳类型、金飞龟轨道、新运输桥、开关砖颜色、通道连接、强制卷屏等）参考在线 MW 全图生成器，素材全部取 GM82 项目。顶层尺寸 16384、总面积 3200 万像素以内按 1:1 导出，超大关卡自动等比缩小并在提示里给出百分比。入口：顶栏「全景图」按钮或「关卡 → 导出」。是否绘制背景由「编辑器设置 → 显示 → 是否绘制背景」决定；「编辑器设置 → 全景图渲染」可切换绘制实心、绘制强制滚屏元件（默认关闭，仅影响导出的全景图）。
- 检查：缺起始点/通关器、物件越界、同点位重叠、旧版本（≤1712）、未知行等。
- 渲染：最近邻（`imageSmoothingEnabled=false` + CSS `image-rendering: pixelated`），平移量取整到设备像素；「关卡 → 显示」可切换「像素画布（100%，忽略系统 DPI）」，默认开启。

### 操作

| 操作 | 说明 |
|---|---|
| 左键 | 放置当前选中的方块/物件（按住拖动可连续放置） |
| 右键 | 删除鼠标下的物件；没有物件则擦除地形 |
| Alt + 左键 | 吸取鼠标下的方块或物件 |
| 双击物件 | 选中并在右侧「物件」页编辑参数 |
| 中键拖动 / 空格 + 拖动 | 平移视图 |
| 滚轮 | 以鼠标位置为中心缩放 |
| Ctrl+Z / Ctrl+Y | 撤销 / 重做 |
| Ctrl+S | 保存 `.smwl` |
| Delete | 删除当前选中的物件 |
| Esc | 取消选中 |
| G | 显示/隐藏网格 |
| F6 | 显示/隐藏背景（与「编辑器设置 → 显示 → 是否绘制背景」同步） |

## 命令行工具

```bash
# 在仓库根目录执行
node tools/smwl.mjs info test/fixtures/gzip.smwl
node tools/smwl.mjs check test/fixtures/*.smwl
node tools/smwl.mjs dump test/fixtures/plain.smwl
node tools/smwl.mjs text test/fixtures/gzip.smwl > level.smwlx
node tools/smwl.mjs roundtrip .
```

`roundtrip` 会递归扫描目录，逐关卡做「解析 → 序列化」并逐字节比对。

## 测试

```bash
node --test test/roundtrip.test.mjs
```

覆盖：Base62 坐标/方块编解码、明文与 gzip 关卡 round-trip、真实关卡抽样（`test/fixtures/real/` 存在时）、改地形/加物件后重新解析、坐标补正、参数读写、体检。

## 素材与清单

素材来自 SMWP-GM82 工程：

- `assets/sprites/` 只保留编辑器实际用到的 56 个精灵库（方块大表、敌人库、景物库、标记库、奖励库、全景图渲染用的游戏素材等，均取自 GM82 项目）。
- `assets/backgrounds/` 收录背景 PNG（manifest 实际引用 45 张）。
- `source/` 是生成清单所需的 GM82 源数据副本（方块面板、背景图层表、物品名称表）。

更新素材后重新生成清单：

```bash
python tools/build_manifest.py
```

该脚本解析 `source/*.gml` 与 `source/names.md`、读取 `assets/sprites/*/sprite.txt` 与背景图尺寸，输出 `js/manifest.js`（当前：404 个方块编号、56 个精灵库、33 个背景 id / 45 张图、152 个名称）。换素材或改方块面板后必须重跑。

> 注意：`index.html` 里对 `js/manifest.js` 带 `?v=` 查询串。只要 manifest 内容变了（例如新增背景表），必须同时把 `index.html` 里 css/js/manifest 三处 `?v=` 一起改成新值，否则浏览器会继续使用缓存的旧清单，表现为「素材/背景突然不显示」。

> 本仓库的素材是 GM82 工程的打包副本；GM82 侧改动素材后，需要把对应文件重新复制过来并重跑脚本。

## 格式实现对照

| 内容 | GM82 出处 | Web Editor |
|---|---|---|
| 头部 10 行 | `scripts/Load_Script_Masta.gml` / `Save_Script_Main.gml` | `Level.header` / `HEADER_FIELDS` |
| 地形网格 | `Save_Script_Blocks.gml`（2 字符/格） | `decodeBlockPair` / `encodeBlock` |
| Base62 坐标 | `scripts/transA.gml` / `transB.gml` | `decodeCoord` / `encodeCoord` |
| 0/1/2/3 类物件 | `Save_Script_Enemy.gml` / `Save_Script_Rest.gml` | `parseItemLine` / `encodeItemLine` |
| 4 类管道、6 类生成器 | `Save_Script_Passage.gml` / `gen_line_parse.gml` | 解析坐标，未识别的尾部原样保留 |
| 编辑器坐标补正 | `Load_Script_Masta.gml` 与保存脚本的 `objectoffset=0` 分支 | `js/items.js` 的 `OFFSETS` / `toEditor` / `toStored` |
| 尾部 `key=value` | `Save_Script_Main.gml` | 按原顺序保留，改过的行重写 |
| 背景图层 | `background_table_init.gml` / `background_show.gml` | `js/manifest.js` 的 `bgTable` + `drawBackground` |
| 方块面板排列 | `ed_blocks_page_draw.gml`（12×7） | 调色板 `blocks-grid` |

保存顺序与 GM 一致：头部 → `BlocksDataStart` → 网格 → `BlocksEnd` → 物件行 → 设置行。新物件插在第一条设置行之前。

## 界面

- 左上角是 SMWP 游戏图标（取自素材包 `game icon.ico`，见 `img/`）。
- 顶栏按钮使用内联 SVG 图标（新建、打开、保存、明文、JSON、撤销、重做、适应、图库、属性、主题等），不依赖外部图标库；移动端只留图标，桌面端图标 + 文字。
- 右侧「编辑器设置」页：夜间模式、语言切换、显示（是否绘制背景 / 像素画布 / 代码显示），偏好写入 `localStorage`。
- 代码显示（默认关闭，写入 `localStorage`）：关闭时物品名只显示名称；开启时显示「物品名（编号）」，调色板提示、物件面板和状态栏会同步更新。
- 关卡设置中的 7 项天气等级、场景控制元件的天气等级均使用滑条，档位范围与 wiki 一致。
- 移动端（≤860px）：顶栏保留「打开 / 保存 / 图库 / 属性 / 主题 / 语言」；图库与属性从左右滑出，点遮罩关闭；画布右下角浮动条提供撤销/重做/适应/缩放。
- 触屏：单指绘制，双指捏合缩放并平移；`touch-action: none` 防止页面滚动。
- 文案在 `js/i18n.js`，HTML 用 `data-i18n`，脚本一律走 `t('key')`；关卡体检消息也按语言格式化（`formatIssue`）。

## 已知限制

- 背景是按当前视口静态合成的：`xMode=1` 的视差用 `paralax3 ≈ 镜头x/10` 近似（`o_edmain.gml` 的累加规则），云漂移、水波淡入淡出不模拟；动画图层显示第一帧。
- 通道连接（4 类）与生成器（6 类）目前只做「保留 + 显示坐标」，没有可视化向导；改动请用原始行。
- 标记 32/33/34（流体控制元件/场景控制元件/镜头控制元件）只画图标；镜头控制元件（34）会像 GM 编辑器一样画出起点/终点图标和红色区域外框，流体控制元件（32 的 type=2）的区域范围仍不做可视化。
- 没有浏览器内「试玩」：物理/碰撞仍在 GM82 工程里，跨端逐帧一致需要另一套运行时。
- 保存走浏览器下载，得到的是新文件；覆盖原文件需要手动替换。
- ≤1712 的旧关卡读取时按 GB18030 解码，保存统一写成 UTF-8（与 1.8 的行为一致），不会自动改 `version`。
- `.smwp`（加密场景）不是关卡格式，本工具不处理。
- 物品名称来自 `source/names.md` 的中文对照表，英文界面下仍显示中文名称；代码、分类和界面控件已双语。
- 未识别的行（例如未来新增的行首）会原样保留并在「检查」里提示。
