/*
 * smwp-level.js —— Super Mario Worker Project 关卡（.smwl / .mfl / .smwlx）读写
 *
 * 格式来源（与 GM82 工程逐行对齐）：
 *   scripts/Load_Script_Main.gml      头部 2 行 + 跳转
 *   scripts/Load_Script_Masta.gml     头部 10 行、BlocksDataStart 网格、物件行、尾部设置
 *   scripts/Save_Script_Main.gml      保存顺序与尾部设置
 *   scripts/Save_Script_Blocks.gml    网格 2 字符/格
 *   scripts/Save_Script_Enemy.gml     0 类物件行（坐标补正）
 *   scripts/Save_Script_Rest.gml      1/2/3 类物件行（坐标补正）
 *   scripts/Save_Script_Passage.gml   4 类管道行
 *   scripts/gen_line_parse.gml        6 类生成器行
 *   scripts/transA.gml / transB.gml   Base62 坐标
 *
 * 设计原则：未修改的内容原样回写（行级 raw），只有 dirty 的物件/网格行才重新编码，
 * 因此 parse -> serialize 对合法关卡是字节级 round-trip。
 */

export const CURRENT_VERSION = 1715;

export const CAT_ENEMY = 0;
export const CAT_SCENERY = 1;
export const CAT_MARK = 2;
export const CAT_BONUS = 3;
export const CAT_PIPE = 4;
export const CAT_GENERATOR = 6;

export const CAT_LABEL = {
  0: '敌人',
  1: '景物',
  2: '标记',
  3: '奖励',
  4: '通道连接',
  6: '生成器',
};

/** blocks_palette_data.gml 使用的 62 进制字符表（0-9 A-Z a-z） */
export const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** 头部 10 行的字段顺序（像素宽、像素高、关卡名、作者、时间、重力、库巴血量、水位、背景、BGM） */
export const HEADER_FIELDS = [
  { key: 'width', label: '关卡宽度', type: 'int' },
  { key: 'height', label: '关卡高度', type: 'int' },
  { key: 'name', label: '关卡名', type: 'text' },
  { key: 'author', label: '作者', type: 'text' },
  { key: 'time', label: '时间', type: 'int' },
  { key: 'gravity', label: '重力', type: 'number' },
  { key: 'bowserHp', label: '库巴血量', type: 'int' },
  { key: 'waterLevel', label: '水位', type: 'int' },
  { key: 'background', label: '背景', type: 'int' },
  { key: 'bgm', label: 'BGM', type: 'int' },
];

/** transA：4 字符坐标 -> 数值。负数写作 "-" + 3 位数字。 */
export function decodeCoord(s) {
  if (s == null) return 0;
  s = String(s);
  if (!s.length) return 0;
  if (s[0] === '-') return -Number(s.slice(1) || 0);
  const pos = LETTERS.indexOf(s[0]);
  if (pos >= 0) return Number(String(pos + 10) + s.slice(1));
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** transB + 补零：数值 -> 4 字符坐标（>=10000 用字母前缀） */
export function encodeCoord(n) {
  n = Math.trunc(Number(n) || 0);
  if (n < 0) {
    const v = Math.min(999, -n);
    return '-' + String(v).padStart(3, '0');
  }
  const v = Math.min(n, 61999);
  if (v <= 9999) return String(v).padStart(4, '0');
  const head = String(v).slice(0, 2);
  const tail = String(v).slice(-3);
  return LETTERS[Number(head) - 10] + tail;
}

/** Load_Script_Masta / Save_Script_Blocks：2 字符 -> 方块编号 */
export function decodeBlockPair(pair) {
  if (!pair || pair.length < 2) return 0;
  const a = BASE62.indexOf(pair[0]);
  const b = BASE62.indexOf(pair[1]);
  if (a < 0 || b < 0) return 0;
  return a * 10 + b;
}

/** 方块编号 -> 2 字符（>=100 用字母 + 个位） */
export function encodeBlock(id) {
  id = Math.trunc(Number(id) || 0);
  if (id <= 0) return '00';
  const hi = Math.floor(id / 10);
  const lo = id % 10;
  if (hi === 0) return '0' + lo;
  return (BASE62[hi] || '0') + lo;
}

function isGzip(bytes) {
  return bytes && bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** gzip 解压（浏览器 DecompressionStream / Node zlib 双通道） */
export async function gunzipBytes(bytes) {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const zlib = await import('node:zlib');
  return new Uint8Array(zlib.gunzipSync(bytes));
}

/** gzip 压缩 */
export async function gzipBytes(bytes) {
  if (typeof CompressionStream !== 'undefined') {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const zlib = await import('node:zlib');
  return new Uint8Array(zlib.gzipSync(bytes));
}

/**
 * 读取关卡文件字节。
 * 旧版（<=1712）关卡正文可能是 GB2312/GBK，按 UTF-8 失败时回落 GB18030。
 * 返回 { text, encoding, gzipped, bytes }
 */
export async function decodeLevelFile(bytes, fileName = '') {
  const gz = isGzip(bytes);
  const raw = gz ? await gunzipBytes(bytes) : bytes;
  let text = '';
  let encoding = 'utf-8';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    text = new TextDecoder('gb18030').decode(raw);
    encoding = 'gb18030';
  }
  return { text, encoding, gzipped: gz, bytes: raw, fileName };
}

/** 序列化后的文本按 UTF-8 编码，再按扩展名决定是否 gzip */
export async function encodeLevelFile(text, { compress = true } = {}) {
  const bytes = new TextEncoder().encode(text);
  if (!compress) return bytes;
  return gzipBytes(bytes);
}

const SETTINGS_INT_KEYS = new Set([
  'modifiedmov', 'rotodisclay', 'layerord', 'lava', 'auto',
  'advswitch', 'fastretry', 'MFbeet', 'celeste', 'pipeout', 'fastpass',
  'huddisplay', 'rainy', 'fallingstars', 'snowy', 'thunder', 'windy',
  'darkness', 'brightness', 'topdeath', 'stunblock',
]);
const SETTINGS_RAW_KEYS = new Set(['T1', 'T2', 'velocity', 'delay', 'lightobject', 'version']);

/** 物件行可解析的最短长度（cat 0-3：1 + 2 + 4 + 4） */
const ITEM_MIN_LEN = 11;

export class Level {
  constructor() {
    this.fileName = '';
    this.encoding = 'utf-8';
    this.newline = '\r\n';
    this.bom = false;
    this.headerRaw = ['0', '0', '', '', '0', '0', '0', '0', '0', '0'];
    this.header = {
      width: 0, height: 0, name: '', author: '', time: 0, gravity: 0,
      bowserHp: 0, waterLevel: 0, background: 0, bgm: 0,
    };
    this.grid = [];
    this.gridWidth = 0;
    this.gridHeight = 0;
    /** 尾部条目：{kind:'item'|'setting'|'raw', ...}，保持原始顺序 */
    this.tail = [];
    this.warnings = [];
    this.items = [];
    this.settings = new Map();
    this.dirty = false;
  }

  get width() { return this.header.width; }
  get height() { return this.header.height; }

  /** 网格单元格数（GM 写 room_width/32+1 列） */
  get cellsX() { return Math.floor(this.width / 32) + 1; }
  get cellsY() { return Math.floor(this.height / 32) + 1; }

  static parse(text, fileName = '') {
    const lv = new Level();
    lv.fileName = fileName;
    if (text.charCodeAt(0) === 0xfeff) {
      lv.bom = true;
      text = text.slice(1);
    }
    lv.newline = text.includes('\r\n') ? '\r\n' : '\n';
    const normalized = text.replace(/\r\n/g, '\n');
    const hasFinalNewline = normalized.endsWith('\n');
    const lines = normalized.split('\n');
    if (hasFinalNewline) lines.pop();
    if (!/^\d+$/.test((lines[0] || '').trim()) || !/^\d+$/.test((lines[1] || '').trim())) {
      throw new Error('不是有效的 SMWP 关卡：前两行应为像素宽/高');
    }
    lv._parseLines(lines);
    lv._hasFinalNewline = hasFinalNewline;
    return lv;
  }

  _parseLines(lines) {
    if (lines.length < 10) this.warnings.push({ key: 'parse.shortHeader' });
    let i = 0;
    for (; i < 10 && i < lines.length; i++) {
      this.headerRaw[i] = lines[i];
      const key = HEADER_FIELDS[i].key;
      const field = HEADER_FIELDS[i];
      if (field.type === 'text') this.header[key] = lines[i];
      else this.header[key] = toNumber(lines[i]);
    }
    if (lines[i] === 'BlocksDataStart') {
      i++;
      const start = i;
      // 正常文件以 BlocksEnd 收尾；容忍缺失（遇到非网格行即认为网格结束）
      while (i < lines.length && lines[i] !== 'BlocksEnd' && isGridRow(lines[i])) i++;
      const rows = lines.slice(start, i);
      this.grid = rows.map((row) => {
        const cells = Math.floor(row.length / 2);
        const out = new Array(cells);
        for (let c = 0; c < cells; c++) out[c] = decodeBlockPair(row.substr(c * 2, 2));
        return out;
      });
      this.gridWidth = this.grid.length ? Math.max(...this.grid.map((r) => r.length)) : 0;
      this.gridHeight = this.grid.length;
      if (i < lines.length && lines[i] === 'BlocksEnd') {
        this.hasBlocksEnd = true;
        i++;
      } else {
        this.hasBlocksEnd = false;
        this.warnings.push({ key: 'parse.noBlocksEnd' });
      }
    } else {
      this.warnings.push({ key: 'parse.noBlocksStart' });
    }
    this._parseTail(lines, i);
  }

  _parseTail(lines, start) {
    for (let i = start; i < lines.length; i++) {
      const line = lines[i];
      if (line === '') {
        this.tail.push({ kind: 'raw', raw: line, lineIndex: i });
        continue;
      }
      const first = line[0];
      const item = parseItemLine(line, i);
      if (item) {
        item.lineIndex = i;
        this.tail.push({ kind: 'item', item });
        this.items.push(item);
        continue;
      }
      const setting = parseSettingLine(line, i);
      if (setting) {
        this.tail.push({ kind: 'setting', setting });
        this.settings.set(setting.key, setting);
        continue;
      }
      this.tail.push({ kind: 'raw', raw: line, lineIndex: i });
      if (first >= '0' && first <= '9') {
        this.warnings.push({ key: 'parse.badLine', vars: { line: i + 1, text: line.slice(0, 32) } });
      }
    }
  }

  /** 网格单元格（越界返回 0） */
  cell(cx, cy) {
    if (cy < 0 || cy >= this.grid.length) return 0;
    const row = this.grid[cy];
    if (!row || cx < 0 || cx >= row.length) return 0;
    return row[cx] | 0;
  }

  setCell(cx, cy, id) {
    if (cy < 0) return false;
    while (this.grid.length <= cy) this.grid.push([]);
    const row = this.grid[cy];
    while (row.length <= cx) row.push(0);
    row[cx] = id | 0;
    this.dirty = true;
    return true;
  }

  addItem(item) {
    item.dirty = true;
    item.isNew = true;
    item.lineIndex = -1;
    this.items.push(item);
    // 新物件插在第一个设置行之前（GM 保存顺序：物件全部先写，末尾才是 key=value）
    let insertAt = this.tail.length;
    for (let i = 0; i < this.tail.length; i++) {
      const entry = this.tail[i];
      if (entry.kind === 'setting') { insertAt = i; break; }
    }
    this.tail.splice(insertAt, 0, { kind: 'item', item });
    this.dirty = true;
    return item;
  }

  removeItem(item) {
    const idx = this.tail.findIndex((e) => e.kind === 'item' && e.item === item);
    if (idx >= 0) this.tail.splice(idx, 1);
    const j = this.items.indexOf(item);
    if (j >= 0) this.items.splice(j, 1);
    this.dirty = true;
  }

  /** 更新设置项；不存在则追加到末尾（保持 GM 的写出顺序） */
  setSetting(key, value) {
    const existing = this.settings.get(key);
    if (existing) {
      existing.value = value;
      existing.dirty = true;
    } else {
      const setting = { key, value, raw: `${key}=${value}`, dirty: true };
      this.settings.set(key, setting);
      this.tail.push({ kind: 'setting', setting });
    }
    this.dirty = true;
  }

  getSetting(key, fallback = 0) {
    const s = this.settings.get(key);
    if (!s) return fallback;
    return toNumber(s.value);
  }

  setHeader(key, value) {
    const idx = HEADER_FIELDS.findIndex((f) => f.key === key);
    if (idx < 0) return;
    this.header[key] = value;
    const field = HEADER_FIELDS[idx];
    this.headerRaw[idx] = field.type === 'text' ? String(value) : String(value);
    if (key === 'width' || key === 'height') this._normalizeGrid();
    this.dirty = true;
  }

  _normalizeGrid() {
    const wantRows = this.cellsY;
    const wantCols = this.cellsX;
    while (this.grid.length < wantRows) this.grid.push([]);
    if (this.grid.length > wantRows) this.grid.length = wantRows;
    for (const row of this.grid) {
      while (row.length < wantCols) row.push(0);
      if (row.length > wantCols) row.length = wantCols;
    }
    this.gridWidth = wantCols;
    this.gridHeight = wantRows;
  }

  /** 生成文本（未修改行原样输出） */
  serialize() {
    const out = [];
    for (let i = 0; i < 10; i++) {
      const field = HEADER_FIELDS[i];
      const v = this.header[field.key];
      if (field.type === 'text') out.push(String(v ?? ''));
      else out.push(numberText(v));
    }
    out.push('BlocksDataStart');
    for (const row of this.grid) {
      let s = '';
      for (let c = 0; c < row.length; c++) s += encodeBlock(row[c]);
      out.push(s);
    }
    if (this.hasBlocksEnd !== false) out.push('BlocksEnd');
    for (const entry of this.tail) {
      if (entry.kind === 'item') {
        const it = entry.item;
        out.push(it.dirty ? encodeItemLine(it) : it.raw);
      } else if (entry.kind === 'setting') {
        const st = entry.setting;
        out.push(st.dirty ? `${st.key}=${st.value}` : st.raw);
      } else {
        out.push(entry.raw);
      }
    }
    let text = out.join(this.newline);
    if (this._hasFinalNewline) text += this.newline;
    return text;
  }

  /** 便于 UI / 导出使用的纯数据视图（物件坐标为存档坐标） */
  toJSON() {
    const counts = {};
    for (const it of this.items) counts[it.cat] = (counts[it.cat] || 0) + 1;
    return {
      file: this.fileName,
      header: { ...this.header },
      settings: Object.fromEntries([...this.settings].map(([k, v]) => [k, v.value])),
      cellsX: this.gridWidth,
      cellsY: this.gridHeight,
      counts,
      items: this.items.map((it) => ({
        cat: it.cat, code: it.code, x: it.x, y: it.y, extra: it.extra,
      })),
    };
  }
}

function numberText(v) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '0';
    return String(v);
  }
  return String(v ?? '');
}

function toNumber(s) {
  const n = Number(String(s).trim());
  return Number.isFinite(n) ? n : 0;
}

/** 解析 0/1/2/3/4/6 类物件或设置行；返回 null 表示不是可识别物件 */
export function parseItemLine(line, lineIndex = -1) {
  const cat = line.charCodeAt(0) - 48;
  if (cat === 0 || cat === 1 || cat === 2 || cat === 3) {
    if (line.length < ITEM_MIN_LEN) return null;
    const code = Number(line.substr(1, 2));
    if (!Number.isFinite(code)) return null;
    return {
      cat,
      code,
      x: decodeCoord(line.substr(3, 4)),
      y: decodeCoord(line.substr(7, 4)),
      extra: line.slice(11),
      raw: line,
      lineIndex,
      dirty: false,
    };
  }
  if (cat === 4) {
    if (line.length < 18) return null;
    return {
      cat: 4,
      code: null,
      x: decodeCoord(line.substr(1, 4)),
      y: decodeCoord(line.substr(5, 4)),
      exitX: decodeCoord(line.substr(9, 4)),
      exitY: decodeCoord(line.substr(13, 4)),
      dirIn: Number(line[17]),
      dirOut: Number(line[18] ?? 0),
      extra: line.slice(19),
      raw: line,
      lineIndex,
      dirty: false,
    };
  }
  if (cat === 6) {
    if (line.length < 18) return null;
    return {
      cat: 6,
      code: Number(line.substr(2, 2)),
      payloadCat: Number(line[1]),
      x: decodeCoord(line.substr(4, 4)),
      y: decodeCoord(line.substr(8, 4)),
      dir: Number(line[12]),
      max: Number(line.substr(13, 3)),
      tier: Number(line[16]),
      screenOnly: Number(line[17]),
      extra: line.slice(18),
      raw: line,
      lineIndex,
      dirty: false,
    };
  }
  return null;
}

function isGridRow(line) {
  if (line.length % 2 !== 0) return false;
  for (let i = 0; i < line.length; i++) {
    if (BASE62.indexOf(line[i]) < 0) return false;
  }
  return true;
}

/** 解析尾部 key=value 设置行（含裸布尔行，如 modifiedmov=1） */
export function parseSettingLine(line) {
  const eq = line.indexOf('=');
  if (eq <= 0) return null;
  const key = line.slice(0, eq);
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key)) return null;
  const value = line.slice(eq + 1);
  return { key, value, raw: line, dirty: false, lineIndex: -1 };
}

/** 物件 -> 行文本（未修改的行不会走到这里） */
export function encodeItemLine(item) {
  if (item.cat === 4) {
    return '4' + encodeCoord(item.x) + encodeCoord(item.y) +
      encodeCoord(item.exitX || 0) + encodeCoord(item.exitY || 0) +
      String(item.dirIn | 0) + String(item.dirOut | 0) + (item.extra || '');
  }
  if (item.cat === 6) {
    return '6' + String(item.payloadCat | 0) + String(item.code | 0).padStart(2, '0') +
      encodeCoord(item.x) + encodeCoord(item.y) +
      String(item.dir | 0) + String(Math.max(0, item.max | 0)).padStart(3, '0') +
      String(item.tier | 0) + String(item.screenOnly | 0) + (item.extra || '');
  }
  return String(item.cat) + String(item.code).padStart(2, '0') +
    encodeCoord(item.x) + encodeCoord(item.y) + (item.extra || '');
}

/** 关卡体检：返回 {errors:[], warns:[], info:[]}，元素为 {key, vars} 结构以便本地化 */
export function validateLevel(level) {
  const errors = [];
  const warns = [];
  const info = [];
  const w = level.width;
  const h = level.height;
  if (!(w > 0)) errors.push({ key: 'check.widthZero' });
  if (!(h > 0)) errors.push({ key: 'check.heightZero' });
  if (w % 32 !== 0) warns.push({ key: 'check.widthNot32', vars: { w } });
  if (h % 32 !== 0) warns.push({ key: 'check.heightNot32', vars: { h } });

  const version = level.settings.has('version') ? Number(level.settings.get('version').value) : null;
  if (version == null) {
    warns.push({ key: 'check.noVersion' });
  } else if (version > CURRENT_VERSION) {
    warns.push({ key: 'check.newerVersion', vars: { v: version, cur: CURRENT_VERSION } });
  } else if (version <= 1712) {
    warns.push({ key: 'check.oldVersion', vars: { v: version } });
  }

  let marker = 0;
  let exit = 0;
  let start = 0;
  const occupied = new Map();
  for (const it of level.items) {
    if (it.cat === 2) {
      if (it.code === 19) { start++; marker++; }
      if (it.code === 17) exit++;
    }
    if (it.x < 0 || it.y < 0) {
      warns.push({ key: 'check.negativeCoord', vars: { cat: it.cat, code: padCode(it.cat, it.code), x: it.x, y: it.y } });
    } else if (it.x > Math.max(w, 32) || it.y > Math.max(h, 32)) {
      warns.push({ key: 'check.outOfBounds', vars: { cat: it.cat, code: padCode(it.cat, it.code), x: it.x, y: it.y } });
    }
    // 同点位但参数不同（如多个探照灯 020 共用圆心、不同半径/角度/速度）是合法的，
    // 只有完整物件（含 extra 参数串）完全一致时才视为重复重叠。
    const key = `${it.cat}|${it.code}|${it.x}|${it.y}|${it.extra || ''}`;
    occupied.set(key, (occupied.get(key) || 0) + 1);
  }
  for (const [key, count] of occupied) {
    if (count > 1) {
      const [cat, code, x, y] = key.split('|');
      warns.push({ key: 'check.overlap', vars: { cat: Number(cat), code: padCode(Number(cat), code), x, y, n: count } });
    }
  }
  if (start === 0) warns.push({ key: 'check.noStart' });
  if (exit === 0) warns.push({ key: 'check.noExit' });

  const counts = {};
  for (const it of level.items) counts[it.cat] = (counts[it.cat] || 0) + 1;
  info.push({ key: 'check.gridInfo', vars: { cw: level.gridWidth, ch: level.gridHeight, w, h } });
  for (const [cat, n] of Object.entries(counts)) {
    info.push({ key: 'check.countCat', vars: { cat: Number(cat), n } });
  }
  info.push({
    key: 'check.blockTotal',
    vars: { n: level.grid.reduce((sum, row) => sum + row.filter((v) => v > 0).length, 0) },
  });
  return { errors, warns, info };
}

const CHECK_I18N = {
  zh: {
    'check.widthZero': '关卡宽度为 0',
    'check.heightZero': '关卡高度为 0',
    'check.widthNot32': '宽度 {w} 不是 32 的整数倍',
    'check.heightNot32': '高度 {h} 不是 32 的整数倍',
    'check.noVersion': '没有 version 字段：按旧版关卡处理（可能为 GB2312 编码）',
    'check.newerVersion': 'version={v} 高于本工程 {cur}，部分特性可能丢失',
    'check.oldVersion': 'version={v} <= 1712：旧版关卡，文本可能为 GB2312',
    'check.negativeCoord': '{catLabel} {code} 坐标含负数 ({x},{y})',
    'check.outOfBounds': '{catLabel} {code} 在关卡范围外 ({x},{y})',
    'check.overlap': '{catLabel} {code} 在 ({x},{y}) 重叠 {n} 个',
    'check.noStart': '缺少起始点（标记 219）',
    'check.noExit': '缺少通关器（标记 217）',
    'check.gridInfo': '网格 {cw} x {ch} 格（{w} x {h} px）',
    'check.countCat': '{catLabel}：{n}',
    'check.blockTotal': '地形方块总数：{n}',
    'parse.shortHeader': '文件不足 10 行，头部不完整',
    'parse.noBlocksStart': '缺少 BlocksDataStart，按无地形关卡处理',
    'parse.noBlocksEnd': '缺少 BlocksEnd',
    'parse.badLine': '无法解析的物件行（第 {line} 行）：{text}',
  },
  en: {
    'check.widthZero': 'Level width is 0',
    'check.heightZero': 'Level height is 0',
    'check.widthNot32': 'Width {w} is not a multiple of 32',
    'check.heightNot32': 'Height {h} is not a multiple of 32',
    'check.noVersion': 'No version field: treated as an old level (possibly GB2312)',
    'check.newerVersion': 'version={v} is newer than this build ({cur}); some features may be lost',
    'check.oldVersion': 'version={v} <= 1712: old level, text may be GB2312',
    'check.negativeCoord': '{catLabel} {code} has a negative coordinate ({x},{y})',
    'check.outOfBounds': '{catLabel} {code} is outside the level ({x},{y})',
    'check.overlap': '{catLabel} {code} overlaps {n} times at ({x},{y})',
    'check.noStart': 'Missing start point (mark 219)',
    'check.noExit': 'Missing level end (mark 217)',
    'check.gridInfo': 'Grid {cw} x {ch} cells ({w} x {h} px)',
    'check.countCat': '{catLabel}: {n}',
    'check.blockTotal': 'Terrain blocks: {n}',
    'parse.shortHeader': 'File has fewer than 10 lines; header is incomplete',
    'parse.noBlocksStart': 'Missing BlocksDataStart; treated as a level without terrain',
    'parse.noBlocksEnd': 'Missing BlocksEnd',
    'parse.badLine': 'Unparsable object line (line {line}): {text}',
  },
};

const CAT_I18N = {
  zh: { 0: '敌人', 1: '景物', 2: '标记', 3: '奖励', 4: '通道连接', 6: '生成器' },
  en: { 0: 'Enemies', 1: 'Scenery', 2: 'Marks', 3: 'Items', 4: 'Pipe connections', 6: 'Generators' },
};

/** {key, vars} -> 本地化文本；也接受直接传入字符串 */
export function formatIssue(issue, lang = 'zh') {
  if (typeof issue === 'string') return issue;
  const table = CHECK_I18N[lang] || CHECK_I18N.zh;
  const tpl = table[issue.key] ?? CHECK_I18N.zh[issue.key] ?? issue.key;
  const vars = { ...(issue.vars || {}) };
  if (vars.cat != null) {
    const cats = CAT_I18N[lang] || CAT_I18N.zh;
    vars.catLabel = cats[vars.cat] || String(vars.cat);
  }
  return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

function padCode(cat, code) {
  if (cat === 4) return '4';
  if (code == null) return '';
  return String(cat) + String(code).padStart(2, '0');
}
