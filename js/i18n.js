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
    'btn.open': '打开关卡…',
    'btn.save': '保存 .smwl',
    'btn.plain': '明文',
    'btn.json': 'JSON',
    'btn.undo': '撤销',
    'btn.redo': '重做',
    'btn.fit': '适应',
    'btn.panorama': '全景图',
    'btn.grid': '网格',
    'btn.icons': '图标',
    'btn.theme.light': '切换到亮色模式',
    'btn.theme.dark': '切换到暗色模式',
    'btn.lang': 'EN',
    'btn.zoomIn': '放大',
    'btn.zoomOut': '缩小',
    'btn.palette': '图库',
    'btn.props': '属性',

    'tab.terrain': '地形',
    'tab.enemy': '敌人',
    'tab.scenery': '景物',
    'tab.mark': '标记',
    'tab.bonus': '奖励',
    'tab.level': '关卡',
    'tab.item': '物件',
    'tab.check': '检查',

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
    'cat.4': '管道',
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
    'toast.pickBlock': '已选方块 {id}',
    'toast.pickObj': '已选 {code}{name}',
    'toast.pickedBlock': '吸取方块 {id}',
    'toast.pickedObj': '吸取 {code}',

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
    'level.flags': '开关',
    'level.layer': '图层顺序 / 版本',
    'level.fluid': '流体 / 天气',
    'level.display': '显示',
    'level.export': '导出',
    'level.panorama': '导出全景图 PNG',
    'level.panoramaHint': '按关卡原始尺寸渲染整张地图（过大时自动缩小），不含网格与编辑器标记',
    'level.pixelCanvas': '像素画布（100% 分辨率，忽略系统 DPI）',
    'level.pixelCanvasHint': '开启后画布按 CSS 像素渲染并由浏览器按最近邻放大，避免高 DPI 下的模糊',
    'level.versionPlaceholder': '无 version 字段',
    'level.writeVersion': '写入当前版本 {v}',
    'level.layer0': '0（<1500）',
    'level.layer1': '1（≥1500）',
    'level.layer2': '2（≥1600）',
    'level.noLevel': '尚未打开关卡。可拖入 .smwl / .mfl / .smwlx 文件。',

    'field.width': '关卡宽度',
    'field.height': '关卡高度',
    'field.name': '关卡名',
    'field.author': '作者',
    'field.time': '时间',
    'field.gravity': '重力',
    'field.bowserHp': '库巴血量',
    'field.waterLevel': '水位',
    'field.background': '背景',
    'field.bgm': 'BGM',

    'flag.modifiedmov': '自定义运动',
    'flag.rotodisclay': '探照灯显示',
    'flag.lava': '岩浆关卡',
    'flag.auto': '自动卷屏',
    'flag.advswitch': '高级开关',
    'flag.fastretry': '快速重试',
    'flag.MFbeet': 'MF 甜菜',
    'flag.celeste': '塞莱斯特',
    'flag.pipeout': '管道出屏',
    'flag.fastpass': '快速过关',
    'flag.huddisplay': '显示 HUD',
    'flag.topdeath': '顶部死亡',
    'flag.stunblock': '眩晕砖',

    'fluid.T1': 'T1',
    'fluid.T2': 'T2',
    'fluid.velocity': '流速',
    'fluid.delay': '延迟',

    'weather.rainy': '雨',
    'weather.fallingstars': '流星',
    'weather.snowy': '雪',
    'weather.thunder': '雷',
    'weather.windy': '风',
    'weather.darkness': '变暗',
    'weather.brightness': '变亮',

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
    'xf.spike': '刺类型',
    'xf.endX': '终点 X',
    'xf.endY': '终点 Y',
    'xf.style': '样式',
    'xf.dir': '方向 0上/1下/2左/3右',
    'xf.cycle': '相位',
    'xf.block': '模仿方块编号',
    'xf.legacyType': '旧档类型',
    'xf.speed': '卷屏速度（×0.01px）',
    'xf.orange': '橙色',
    'xf.type': '类型',
    'xf.anime': '样式',
    'xf.text': '信息文本',
    'xf.color': '颜色',
    'xf.ledge': '半实心类型',
    'xf.target': '目标高度',
    'xf.velocity': '速度 0-9',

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
    'btn.open': 'Open…',
    'btn.save': 'Save .smwl',
    'btn.plain': 'Plain',
    'btn.json': 'JSON',
    'btn.undo': 'Undo',
    'btn.redo': 'Redo',
    'btn.fit': 'Fit',
    'btn.panorama': 'Panorama',
    'btn.grid': 'Grid',
    'btn.icons': 'Icons',
    'btn.theme.light': 'Switch to light mode',
    'btn.theme.dark': 'Switch to dark mode',
    'btn.lang': '中文',
    'btn.zoomIn': 'Zoom in',
    'btn.zoomOut': 'Zoom out',
    'btn.palette': 'Assets',
    'btn.props': 'Inspector',

    'tab.terrain': 'Terrain',
    'tab.enemy': 'Enemies',
    'tab.scenery': 'Scenery',
    'tab.mark': 'Marks',
    'tab.bonus': 'Items',
    'tab.level': 'Level',
    'tab.item': 'Object',
    'tab.check': 'Check',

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
    'cat.4': 'Pipes',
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
    'toast.pickBlock': 'Block {id} selected',
    'toast.pickObj': 'Selected {code}{name}',
    'toast.pickedBlock': 'Picked block {id}',
    'toast.pickedObj': 'Picked {code}',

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
    'level.flags': 'Toggles',
    'level.layer': 'Layer order / Version',
    'level.fluid': 'Fluid / Weather',
    'level.display': 'Display',
    'level.export': 'Export',
    'level.panorama': 'Export panorama PNG',
    'level.panoramaHint': 'Render the whole level at native size (auto-downscaled when huge), without grid or editor markers',
    'level.pixelCanvas': 'Pixel canvas (100%, ignore system DPI)',
    'level.pixelCanvasHint': 'Render the canvas at CSS resolution and let the browser upscale with nearest-neighbor; avoids blurring on high-DPI screens',
    'level.versionPlaceholder': 'no version field',
    'level.writeVersion': 'Set current version {v}',
    'level.layer0': '0 (<1500)',
    'level.layer1': '1 (≥1500)',
    'level.layer2': '2 (≥1600)',
    'level.noLevel': 'No level loaded. Drop a .smwl / .mfl / .smwlx file here.',

    'field.width': 'Width',
    'field.height': 'Height',
    'field.name': 'Name',
    'field.author': 'Author',
    'field.time': 'Time',
    'field.gravity': 'Gravity',
    'field.bowserHp': 'Bowser HP',
    'field.waterLevel': 'Water level',
    'field.background': 'Background',
    'field.bgm': 'BGM',

    'flag.modifiedmov': 'Custom movement',
    'flag.rotodisclay': 'Spotlight display',
    'flag.lava': 'Lava level',
    'flag.auto': 'Auto scroll',
    'flag.advswitch': 'Advanced switches',
    'flag.fastretry': 'Fast retry',
    'flag.MFbeet': 'MF beetroot',
    'flag.celeste': 'Celeste',
    'flag.pipeout': 'Pipe exit',
    'flag.fastpass': 'Fast pass',
    'flag.huddisplay': 'Show HUD',
    'flag.topdeath': 'Top death',
    'flag.stunblock': 'Stun block',

    'fluid.T1': 'T1',
    'fluid.T2': 'T2',
    'fluid.velocity': 'Flow speed',
    'fluid.delay': 'Delay',

    'weather.rainy': 'Rain',
    'weather.fallingstars': 'Falling stars',
    'weather.snowy': 'Snow',
    'weather.thunder': 'Thunder',
    'weather.windy': 'Wind',
    'weather.darkness': 'Darkness',
    'weather.brightness': 'Brightness',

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
    'xf.shell': 'Shell type',
    'xf.spike': 'Spike type',
    'xf.endX': 'End X',
    'xf.endY': 'End Y',
    'xf.style': 'Style',
    'xf.dir': 'Direction 0 up / 1 down / 2 left / 3 right',
    'xf.cycle': 'Phase',
    'xf.block': 'Imitated block ID',
    'xf.legacyType': 'Legacy type',
    'xf.speed': 'Scroll speed (×0.01px)',
    'xf.orange': 'Orange',
    'xf.type': 'Type',
    'xf.anime': 'Style',
    'xf.text': 'Message text',
    'xf.color': 'Color',
    'xf.ledge': 'Half-solid type',
    'xf.target': 'Target height',
    'xf.velocity': 'Speed 0-9',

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
