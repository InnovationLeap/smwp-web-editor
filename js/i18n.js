/*
 * i18n.js —— 界面文案（简体中文 / English）
 *
 * 用法：
 *   import { t, setLang, getLang, applyStatic } from './i18n.js';
 *   t('btn.save')            -> 当前语言文案
 *   t('toast.opened', {name: 'a.smwl', fmt: 'gzip', enc: 'UTF-8'})
 *   setLang('en')            -> 切换语言、写入 localStorage、刷新静态文案
 *   HTML 里用 data-i18n / data-i18n-title / data-i18n-placeholder 标记静态文案。
 *
 * 本模块不依赖 DOM 才能被 Node 工具引用；只有 setLang/applyStatic 会碰 document。
 */

const DICT = {
  zh: {
    'app.title': 'SMWP Web Editor',
    'brand.sub': '.smwl / .mfl',

    'btn.new': '新建',
    'btn.open': '打开',
    'btn.save': '保存 .smwl',
    'btn.plain': '明文',
    'btn.json': 'JSON',
    'btn.undo': '撤销',
    'btn.redo': '重做',
    'btn.fit': '适应',
    'btn.panorama': '全景图',
    'btn.grid': '网格',
    'btn.icons': '图标',
    'btn.eraser': '橡皮擦',
    'btn.theme.light': '切换到亮色模式',
    'btn.theme.dark': '切换到暗色模式',
    'btn.lang': 'EN',
    'btn.zoomIn': '放大',
    'btn.zoomOut': '缩小',
    'btn.palette': '图库',
    'btn.props': '属性',
    'sidebar.hideLeft': '收起图库',
    'sidebar.showLeft': '展开图库',
    'sidebar.hideRight': '收起属性栏',
    'sidebar.showRight': '展开属性栏',

    'tab.terrain': '地形',
    'tab.enemy': '敌人',
    'tab.scenery': '景物',
    'tab.mark': '标记',
    'tab.bonus': '奖励',
    'tab.level': '关卡',
    'tab.item': '物件',
    'tab.check': '检查',
    'tab.editor': '编辑器设置',

    'hint.open': '打开一个 .smwl 关卡开始编辑',
    'drop.hint': '松开以读取关卡文件',
    'palette.blockHint': '地形：左键放置 / 右键擦除，Alt+左键吸取',
    'palette.objHint': '{cat}：左键放置 / 右键擦除，Alt+左键吸取',
    'palette.page': '第 {page} / {pages} 页',

    'status.noLevel': '未打开关卡',
    'status.cell': '格 {cx},{cy}',

    'cat.0': '敌人',
    'cat.1': '景物',
    'cat.2': '标记',
    'cat.3': '奖励',
    'cat.4': '通道连接',
    'cat.6': '生成器',

    'toast.opened': '已打开 {name}（{fmt}，{enc}）',
    'toast.openFailed': '读取失败：{msg}',
    'toast.newLevel': '已新建 {w}×{h} 空关卡',
    'toast.saved': '已导出 {name}（{bytes} 字节，{kind}）',
    'toast.json': '已导出 JSON',
    'toast.panoramaRendering': '正在渲染全景图…',
    'toast.panorama': '已导出 {name}（{w}×{h} px）',
    'toast.panoramaScaled': '关卡较大，已按 {percent}% 缩放导出',
    'toast.panoramaFailed': '全景图导出失败：{msg}',
    'toast.noLevel': '还没有打开关卡',
    'toast.undoNothing': '没有可撤销的操作',
    'toast.redoNothing': '没有可重做的操作',
    'toast.undo': '撤销：{label}',
    'toast.redo': '重做：{label}',
    'toast.loadFailed': '无法载入 {url}：{msg}',
    'toast.pickBlock': '已选方块 {label}',
    'toast.pickObj': '已选 {label}',
    'toast.pickedBlock': '吸取方块 {label}',
    'toast.pickedObj': '吸取 {label}',
    'toast.pickEraser': '橡皮擦：点击或拖动删除物件/地形',

    'fmt.gzip': 'gzip',
    'fmt.plain': '明文',
    'enc.utf8': 'UTF-8',
    'enc.gb18030': 'GB18030 解码',

    'level.file': '文件',
    'level.fileLine': '文件：<b>{name}</b>',
    'level.formatLine': '格式：<b>{fmt}</b> · 编码 <b>{enc}</b>',
    'level.sizeLine': '尺寸：<b>{w}×{h}</b> px · 网格 <b>{cw}×{ch}</b>',
    'level.objectsLine': '物件：<b>{list}</b>',
    'level.modifiedLine': '修改：<b>{state}</b>',
    'level.yes': '是',
    'level.no': '否',
    'level.none': '无',
    'level.basic': '基础',
    'level.flags': '附加设置项',
    'level.layer': '水面图层 / 关卡版本',
    'level.fluid': '自动流体 / 天气等级',
    'level.display': '显示',
    'editor.appearance': '外观',
    'editor.darkMode': '夜间模式',
    'editor.language': '语言',
    'editor.drawBackground': '是否绘制背景',
    'editor.drawBackgroundHint': '关闭后画布与导出的 PNG 全景图都不绘制背景，只保留底色（F6 也可切换）',
    'editor.panoramaOptions': '全景图渲染',
    'editor.panoramaOptionsHint': '仅影响导出的 PNG 全景图：',
    'editor.drawSolid': '绘制实心',
    'editor.drawAutoscroll': '绘制强制滚屏元件',
    'level.export': '导出',
    'level.panorama': '导出全景图 PNG',
    'level.panoramaHint': '按关卡原始尺寸渲染整张地图（过大时自动缩小），不含网格与编辑器标记',
    'level.pixelCanvas': '像素画布（100% 分辨率，忽略系统 DPI）',
    'level.pixelCanvasHint': '开启后画布按 CSS 像素渲染并由浏览器按最近邻放大，避免高 DPI 下的模糊',
    'level.showCode': '代码显示',
    'level.showCodeHint': '关闭时物品名只显示名称；开启时显示物品名（编号）',
    'level.versionPlaceholder': '无 version 字段',
    'level.writeVersion': '写入当前版本 {v}',
    'level.layer0': '0：MW4.4式（Classic）',
    'level.layer1': '1：Water Above（1.5）',
    'level.layer2': '2：Modified',
    'level.noLevel': '尚未打开关卡。可拖入 .smwl / .mfl / .smwlx 文件。',

    'field.width': '关卡x长度',
    'field.height': '关卡y长度',
    'field.name': '关卡名称',
    'field.author': '关卡作者',
    'field.time': '关卡时间',
    'field.gravity': '重力',
    'field.bowserHp': '库巴能量',
    'field.waterLevel': '流体表面高度',
    'field.background': '关卡背景',
    'field.bgm': '背景音乐',
    'field.layerord': '水面图层',
    'field.version': '关卡版本',

    'flag.modifiedmov': '防穿墙模式',
    'flag.rotodisclay': '探照灯图层',
    'flag.lava': '流体类型（岩浆）',
    'flag.auto': '自动流体',
    'flag.advswitch': '开关砖高级功能',
    'flag.fastretry': '快速重试',
    'flag.MFbeet': 'MF甜菜',
    'flag.celeste': 'Celeste式阴阳砖',
    'flag.pipeout': '出水管没有无敌时间',
    'flag.fastpass': '快速通关',
    'flag.huddisplay': 'HUD显示',
    'flag.topdeath': '顶部死亡',
    'flag.stunblock': '石盾激活砖块',

    'fluid.T1': '自动流体目标高度1',
    'fluid.T2': '自动流体目标高度2',
    'fluid.velocity': '自动流体涨落速度',
    'fluid.delay': '自动流体延迟',

    'weather.rainy': '天气等级（雨）',
    'weather.fallingstars': '天气等级（流星）',
    'weather.snowy': '天气等级（雪）',
    'weather.thunder': '天气等级（闪电）',
    'weather.windy': '天气等级（风）',
    'weather.darkness': '天气等级（黑暗）',
    'weather.brightness': '天气等级（照明）',

    'item.heading': '{cat} {code}',
    'item.noName': '（无名称）',
    'item.stored': '存档坐标',
    'item.editor': '编辑器坐标',
    'item.position': '位置',
    'item.params': '参数',
    'item.raw': '原始参数串',
    'item.delete': '删除物件',
    'item.center': '居中显示',
    'item.hint': '在关卡里双击物件，或按住 Alt 点击物件，即可编辑它的参数。',

    'xf.jumph': '跳跃高度',
    'xf.shell': '龟壳类型',
    'xf.dir': '方向（0：上；1：下；2：左；3：右）',
    'xf.radius': '半径',
    'xf.startAngle': '起始角度',
    'xf.radarSpeed': '速度',
    'xf.count': '飞龟个数',
    'xf.rotation': '旋转方向（0：逆时针；1：顺时针）',
    'xf.tailX': '区域尾部横坐标',
    'xf.tailY': '区域尾部纵坐标',
    'xf.swimType': '游鱼类型',
    'xf.flyType': '飞鱼类型',
    'xf.cycle': '相位',
    'xf.block': '地面序号',
    'xf.legacyType': '旧档类型',
    'xf.speed': '滚屏速度（单位：0.01像素）',
    'xf.halfOpen': '半开放式强制卷轴（0：普通；1：半开放）',
    'xf.bridgeType': '运输桥类型',
    'xf.bridgeStyle': '运输桥样式',
    'xf.text': '信息砖文本内容',
    'xf.color': '颜色（0：红；1：黄；2：绿；3：青；4：蓝；5：紫；6：黑；7：白）',
    'xf.solidType': '类型（0：半格实心；1：单向实心；2：浮桥实心）',
    'xf.target': '目标高度',
    'xf.velocity': '流体速度',
    'xf.type': '类型（0：可复用；1：一次性；2：区域型）',
    'xf.areaEndX': '区域型右下角横坐标',
    'xf.areaEndY': '区域型右下角纵坐标',
    'xf.bgmChange': '是否更改BGM（0：否；1：是）',
    'xf.bgmId': 'BGM编号',
    'xf.bgpChange': '是否更改BGP（0：否；1：是）',
    'xf.bgpId': 'BGP编号',
    'xf.linked': '是否与镜头控制元件/库巴相连（0：否；1：是）',
    'xf.waterHeight': '水位高度（-064为不更改）',
    'xf.weatherChange': '是否更改Weather（0：否；1：是）',
    'xf.rainy': '天气等级（雨）',
    'xf.fallingstars': '天气等级（流星）',
    'xf.snowy': '天气等级（雪）',
    'xf.thunder': '天气等级（闪电）',
    'xf.windy': '天气等级（风）',
    'xf.darkness': '天气等级（黑暗）',
    'xf.brightness': '天气等级（照明）',
    'xf.camEndX': '区域右下角横坐标',
    'xf.camEndY': '区域右下角纵坐标',

    'check.result': '结果',
    'check.errors': '错误 {n}',
    'check.warnings': '警告 {n}',
    'check.noLevel': '尚未打开关卡。',

    'cmd.paint': '绘制地形',
    'cmd.place': '放置物件',
    'cmd.delete': '删除物件',
    'cmd.erase': '擦除地形',
    'cmd.move': '移动物件',
    'cmd.setting': '设置 {key}',
    'cmd.flag': '切换 {key}',
    'cmd.header': '修改{label}',
    'cmd.field': '修改{label}',
    'cmd.raw': '修改原始参数',

    'ui.ready': '就绪',
  },

  en: {
    'app.title': 'SMWP Web Editor',
    'brand.sub': '.smwl / .mfl',

    'btn.new': 'New',
    'btn.open': 'Open',
    'btn.save': 'Save .smwl',
    'btn.plain': 'Plain',
    'btn.json': 'JSON',
    'btn.undo': 'Undo',
    'btn.redo': 'Redo',
    'btn.fit': 'Fit',
    'btn.panorama': 'Panorama',
    'btn.grid': 'Grid',
    'btn.icons': 'Icons',
    'btn.eraser': 'Eraser',
    'btn.theme.light': 'Switch to light mode',
    'btn.theme.dark': 'Switch to dark mode',
    'btn.lang': '中文',
    'btn.zoomIn': 'Zoom in',
    'btn.zoomOut': 'Zoom out',
    'btn.palette': 'Assets',
    'btn.props': 'Inspector',
    'sidebar.hideLeft': 'Collapse assets panel',
    'sidebar.showLeft': 'Expand assets panel',
    'sidebar.hideRight': 'Collapse inspector',
    'sidebar.showRight': 'Expand inspector',

    'tab.terrain': 'Terrain',
    'tab.enemy': 'Enemies',
    'tab.scenery': 'Scenery',
    'tab.mark': 'Marks',
    'tab.bonus': 'Items',
    'tab.level': 'Level',
    'tab.item': 'Object',
    'tab.check': 'Check',
    'tab.editor': 'Editor settings',

    'hint.open': 'Open a .smwl level to start editing',
    'drop.hint': 'Drop to load the level',
    'palette.blockHint': 'Terrain: left click to place, right click to erase, Alt+click to pick',
    'palette.objHint': '{cat}: left click to place, right click to erase, Alt+click to pick',
    'palette.page': 'Page {page} / {pages}',

    'status.noLevel': 'No level',
    'status.cell': 'cell {cx},{cy}',

    'cat.0': 'Enemies',
    'cat.1': 'Scenery',
    'cat.2': 'Marks',
    'cat.3': 'Items',
    'cat.4': 'Pipe connections',
    'cat.6': 'Generators',

    'toast.opened': 'Opened {name} ({fmt}, {enc})',
    'toast.openFailed': 'Load failed: {msg}',
    'toast.newLevel': 'Created an empty {w}×{h} level',
    'toast.saved': 'Exported {name} ({bytes} bytes, {kind})',
    'toast.json': 'Exported JSON',
    'toast.panoramaRendering': 'Rendering panorama…',
    'toast.panorama': 'Exported {name} ({w}×{h} px)',
    'toast.panoramaScaled': 'Large level, exported at {percent}% scale',
    'toast.panoramaFailed': 'Panorama export failed: {msg}',
    'toast.noLevel': 'No level loaded yet',
    'toast.undoNothing': 'Nothing to undo',
    'toast.redoNothing': 'Nothing to redo',
    'toast.undo': 'Undo: {label}',
    'toast.redo': 'Redo: {label}',
    'toast.loadFailed': 'Cannot load {url}: {msg}',
    'toast.pickBlock': 'Block {label} selected',
    'toast.pickObj': 'Selected {label}',
    'toast.pickedBlock': 'Picked block {label}',
    'toast.pickedObj': 'Picked {label}',
    'toast.pickEraser': 'Eraser: click or drag to remove objects / terrain',

    'fmt.gzip': 'gzip',
    'fmt.plain': 'plain',
    'enc.utf8': 'UTF-8',
    'enc.gb18030': 'GB18030 decoded',

    'level.file': 'File',
    'level.fileLine': 'File: <b>{name}</b>',
    'level.formatLine': 'Format: <b>{fmt}</b> · Encoding <b>{enc}</b>',
    'level.sizeLine': 'Size: <b>{w}×{h}</b> px · Grid <b>{cw}×{ch}</b>',
    'level.objectsLine': 'Objects: <b>{list}</b>',
    'level.modifiedLine': 'Modified: <b>{state}</b>',
    'level.yes': 'yes',
    'level.no': 'no',
    'level.none': 'none',
    'level.basic': 'Basics',
    'level.flags': 'Additional settings',
    'level.layer': 'Water surface layer / Level version',
    'level.fluid': 'Auto fluid / Weather level',
    'level.display': 'Display',
    'editor.appearance': 'Appearance',
    'editor.darkMode': 'Dark mode',
    'editor.language': 'Language',
    'editor.drawBackground': 'Draw background',
    'editor.drawBackgroundHint': 'When off, neither the canvas nor the exported panorama PNG draws the background; only the base color remains (F6 also toggles)',
    'editor.panoramaOptions': 'Panorama rendering',
    'editor.panoramaOptionsHint': 'Affects the exported PNG panorama only:',
    'editor.drawSolid': 'Draw solid blocks',
    'editor.drawAutoscroll': 'Draw auto-scroll markers',
    'level.export': 'Export',
    'level.panorama': 'Export panorama PNG',
    'level.panoramaHint': 'Render the whole level at native size (auto-downscaled when huge), without grid or editor markers',
    'level.pixelCanvas': 'Pixel canvas (100%, ignore system DPI)',
    'level.pixelCanvasHint': 'Render the canvas at CSS resolution and let the browser upscale with nearest-neighbor; avoids blurring on high-DPI screens',
    'level.showCode': 'Show codes',
    'level.showCodeHint': 'Off: item names only; on: item name (code)',
    'level.versionPlaceholder': 'no version field',
    'level.writeVersion': 'Set current version {v}',
    'level.layer0': '0: MW4.4 style (Classic)',
    'level.layer1': '1: Water Above (1.5)',
    'level.layer2': '2: Modified',
    'level.noLevel': 'No level loaded. Drop a .smwl / .mfl / .smwlx file here.',

    'field.width': 'Level x-length',
    'field.height': 'Level y-length',
    'field.name': 'Level name',
    'field.author': 'Level author',
    'field.time': 'Level time',
    'field.gravity': 'Gravity',
    'field.bowserHp': 'Bowser energy',
    'field.waterLevel': 'Fluid surface height',
    'field.background': 'Level background',
    'field.bgm': 'Background music',
    'field.layerord': 'Water surface layer',
    'field.version': 'Level version',

    'flag.modifiedmov': 'Modified Movement',
    'flag.rotodisclay': 'Roto-Disc Layer',
    'flag.lava': 'Fluid Type (Lava)',
    'flag.auto': 'Auto Fluid',
    'flag.advswitch': 'Advanced Switch',
    'flag.fastretry': 'Fast Retry',
    'flag.MFbeet': 'MF Style Beet',
    'flag.celeste': 'Celeste Style Switch',
    'flag.pipeout': 'MF Style Pipe Exit',
    'flag.fastpass': 'Faster Level Pass',
    'flag.huddisplay': 'HUD Display',
    'flag.topdeath': 'Top death',
    'flag.stunblock': 'Thowmp Activate Blocks',

    'fluid.T1': 'Auto fluid target height 1',
    'fluid.T2': 'Auto fluid target height 2',
    'fluid.velocity': 'Auto fluid speed',
    'fluid.delay': 'Auto fluid delay',

    'weather.rainy': 'Weather level (Rain)',
    'weather.fallingstars': 'Weather level (Falling stars)',
    'weather.snowy': 'Weather level (Snow)',
    'weather.thunder': 'Weather level (Lightning)',
    'weather.windy': 'Weather level (Wind)',
    'weather.darkness': 'Weather level (Darkness)',
    'weather.brightness': 'Weather level (Lighting)',

    'item.heading': '{cat} {code}',
    'item.noName': '(no name)',
    'item.stored': 'Stored',
    'item.editor': 'Editor',
    'item.position': 'Position',
    'item.params': 'Parameters',
    'item.raw': 'Raw parameters',
    'item.delete': 'Delete object',
    'item.center': 'Center view',
    'item.hint': 'Double-click an object (or Alt+click) to edit its parameters.',

    'xf.jumph': 'Jump height',
    'xf.shell': 'Koopa shell type',
    'xf.dir': 'Direction (0: up; 1: down; 2: left; 3: right)',
    'xf.radius': 'Radius',
    'xf.startAngle': 'Start angle',
    'xf.radarSpeed': 'Speed',
    'xf.count': 'Number of flying Koopas',
    'xf.rotation': 'Rotation direction (0: counterclockwise; 1: clockwise)',
    'xf.tailX': 'Region tail X',
    'xf.tailY': 'Region tail Y',
    'xf.swimType': 'Swimming fish type',
    'xf.flyType': 'Flying fish type',
    'xf.cycle': 'Phase',
    'xf.block': 'Ground index',
    'xf.legacyType': 'Legacy type',
    'xf.speed': 'Scroll speed (unit: 0.01 px)',
    'xf.halfOpen': 'Semi-open auto scroll (0: normal; 1: semi-open)',
    'xf.bridgeType': 'Transport bridge type',
    'xf.bridgeStyle': 'Transport bridge style',
    'xf.text': 'Message block text',
    'xf.color': 'Color (0: red; 1: yellow; 2: green; 3: cyan; 4: blue; 5: purple; 6: black; 7: white)',
    'xf.solidType': 'Type (0: half-cell solid; 1: one-way solid; 2: floating-bridge solid)',
    'xf.target': 'Target height',
    'xf.velocity': 'Fluid speed',
    'xf.type': 'Type (0: reusable; 1: one-shot; 2: region)',
    'xf.areaEndX': 'Region bottom-right X',
    'xf.areaEndY': 'Region bottom-right Y',
    'xf.bgmChange': 'Change BGM (0: no; 1: yes)',
    'xf.bgmId': 'BGM number',
    'xf.bgpChange': 'Change BGP (0: no; 1: yes)',
    'xf.bgpId': 'BGP number',
    'xf.linked': 'Linked to view control element / Bowser (0: no; 1: yes)',
    'xf.waterHeight': 'Water height (-064 = no change)',
    'xf.weatherChange': 'Change weather (0: no; 1: yes)',
    'xf.rainy': 'Weather level (Rain)',
    'xf.fallingstars': 'Weather level (Falling stars)',
    'xf.snowy': 'Weather level (Snow)',
    'xf.thunder': 'Weather level (Lightning)',
    'xf.windy': 'Weather level (Wind)',
    'xf.darkness': 'Weather level (Darkness)',
    'xf.brightness': 'Weather level (Lighting)',
    'xf.camEndX': 'Region bottom-right X',
    'xf.camEndY': 'Region bottom-right Y',

    'check.result': 'Result',
    'check.errors': 'Errors {n}',
    'check.warnings': 'Warnings {n}',
    'check.noLevel': 'No level loaded.',

    'cmd.paint': 'Paint terrain',
    'cmd.place': 'Place object',
    'cmd.delete': 'Delete object',
    'cmd.erase': 'Erase terrain',
    'cmd.move': 'Move object',
    'cmd.setting': 'Change {key}',
    'cmd.flag': 'Toggle {key}',
    'cmd.header': 'Change {label}',
    'cmd.field': 'Change {label}',
    'cmd.raw': 'Change raw parameters',

    'ui.ready': 'Ready',
  },
};

let current = 'zh';

export function getLang() {
  return current;
}

export function hasLang(lang) {
  return !!DICT[lang];
}

/** 取文案并替换 {name} 占位符 */
export function t(key, vars = {}) {
  const table = DICT[current] || DICT.zh;
  const text = table[key] ?? DICT.zh[key] ?? key;
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

/** 中英文切换；在浏览器里同时刷新 lang 属性与静态文案 */
export function setLang(lang, { persist = true } = {}) {
  current = DICT[lang] ? lang : 'zh';
  if (persist && typeof localStorage !== 'undefined') {
    try { localStorage.setItem('smwp.lang', current); } catch { /* ignore */ }
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'en';
    applyStatic(document);
    document.dispatchEvent(new CustomEvent('langchange', { detail: current }));
  }
  return current;
}

/** 读取已保存的语言；默认跟随浏览器 */
export function initLang() {
  let lang = 'zh';
  if (typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem('smwp.lang');
      if (saved && DICT[saved]) lang = saved;
      else if (navigator.language && !navigator.language.toLowerCase().startsWith('zh')) lang = 'en';
    } catch { /* ignore */ }
  }
  return setLang(lang, { persist: false });
}

/** 把 HTML 中 data-i18n* 标记的节点刷成当前语言 */
export function applyStatic(root = document) {
  if (!root || !root.querySelectorAll) return;
  for (const el of root.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    el.title = t(el.dataset.i18nTitle);
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  }
  for (const el of root.querySelectorAll('[data-i18n-aria]')) {
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
  }
}
