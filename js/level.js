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

/** GM8 坐标编码（transB）可表示的范围：-999..61999 */
export const COORD_MIN = -999;
export const COORD_MAX = 61999;

export function isValidCoordValue(v) {
  return Number.isInteger(v) && v >= COORD_MIN && v <= COORD_MAX;
}

/** 关卡尺寸（tiles）范围，GM8 F7 弹窗：X 20..1920，Y 15..1920 */
export const LEVEL_SIZE_LIMITS = {
  minTilesX: 20, maxTilesX: 1920,
  minTilesY: 15, maxTilesY: 1920,
};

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
    // ignoreBOM: true 让 BOM 留在 text 里，由 Level.parse 记录并在序列化时原样写回
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
  } catch {
    text = new TextDecoder('gb18030', { ignoreBOM: true }).decode(raw);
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

/** 新建空关卡的明文模板（GM8 头部 10 行 + 网格 + 尾部设置；lightobject 为 71 位） */
export function blankLevelText(width = 3200, height = 480) {
  const cols = Math.floor(width / 32) + 1;
  const rows = Math.floor(height / 32) + 1;
  const gridRow = '00'.repeat(cols);
  const light = '0'.repeat(71);
  const lines = [
    String(width), String(height), 'New Level', '', '600', '5', '5', '800', '0', '1',
    'BlocksDataStart',
    ...Array.from({ length: rows }, () => gridRow),
    'BlocksEnd',
    'modifiedmov=1', 'rotodisclay=0', 'layerord=2', 'lava=0', 'auto=0',
    'T1=0', 'T2=-64', 'velocity=1', 'delay=0',
    'advswitch=0', 'fastretry=0', 'MFbeet=1', 'celeste=1', 'pipeout=0', 'fastpass=0',
    'huddisplay=0', 'rainy=0', 'fallingstars=0', 'snowy=0', 'thunder=0', 'windy=0',
    'darkness=0', 'brightness=0', `lightobject=${light}`, 'topdeath=0', 'stunblock=0',
    `version=${CURRENT_VERSION}`,
  ];
  return lines.join('\r\n') + '\r\n';
}

const SETTINGS_INT_KEYS = new Set([
  'modifiedmov', 'rotodisclay', 'layerord', 'lava', 'auto',
  'advswitch', 'fastretry', 'MFbeet', 'celeste', 'pipeout', 'fastpass',
  'huddisplay', 'rainy', 'fallingstars', 'snowy', 'thunder', 'windy',
  'darkness', 'brightness', 'topdeath', 'stunblock',
]);
const SETTINGS_RAW_KEYS = new Set(['T1', 'T2', 'velocity', 'delay', 'lightobject', 'version']);

/** 编辑器默认设置（rooms/editor_level/code.gml）；缺失字段按 GM8 规则推断生效值 */
const SETTING_DEFAULTS = {
  modifiedmov: 1, rotodisclay: 0, lava: 0, auto: 0, advswitch: 0, fastretry: 0,
  MFbeet: 1, celeste: 1, pipeout: 0, fastpass: 0, huddisplay: 0,
  rainy: 0, fallingstars: 0, snowy: 0, thunder: 0, windy: 0, darkness: 0, brightness: 0,
  topdeath: 0, stunblock: 0, layerord: 2,
  T1: 0, T2: -64, velocity: 1, delay: 0,
};

/** 物件行可解析的最短长度（cat 0-3：1 + 2 + 4 + 4） */
const ITEM_MIN_LEN = 11;

export class Level {
  constructor() {
    this.fileName = '';
    this.encoding = 'utf-8';
    this.newline = '\r\n';
    this.bom = false;
    this._hasFinalNewline = true;
    this.hasBlocksStart = true;
    this.hasBlocksEnd = true;
    this.headerRaw = ['0', '0', '', '', '0', '0', '0', '0', '0', '0'];
    this.header = {
      width: 0, height: 0, name: '', author: '', time: 0, gravity: 0,
      bowserHp: 0, waterLevel: 0, background: 0, bgm: 0,
    };
    this.grid = [];
    /** 未修改网格行的原始文本（保真） */
    this.gridRaw = [];
    this.gridDirty = new Set();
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

  /**
   * 房间内可摆放方块的列/行数（不含 GM 网格多出的 1 列/1 行边界）。
   * 网格的边界列/行是存储格式的一部分，但方块不允许摆到关卡界外；其他物件仍可越界。
   */
  get blockCols() { return Math.max(0, Math.floor(this.width / 32)); }
  get blockRows() { return Math.max(0, Math.floor(this.height / 32)); }

  /** 方块格是否在关卡房间范围内（界外方块不写入/不摆放；旧档已有界外方块仍可读取与删除） */
  isBlockInside(cx, cy) {
    const x = Math.trunc(Number(cx));
    const y = Math.trunc(Number(cy));
    return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < this.blockCols && y < this.blockRows;
  }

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
      this.hasBlocksStart = true;
      i++;
      const start = i;
      // 正常文件以 BlocksEnd 收尾；容忍缺失（遇到非网格行即认为网格结束）
      while (i < lines.length && lines[i] !== 'BlocksEnd' && isGridRow(lines[i])) i++;
      const rows = lines.slice(start, i);
      this.gridRaw = rows.slice();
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
      this.hasBlocksStart = false;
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
    cx = Math.trunc(Number(cx));
    cy = Math.trunc(Number(cy));
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx < 0 || cy < 0) return false;
    // 极端情况下缺失方块区的无 BlocksDataStart 旧档：一旦写入方块就恢复标准块区
    if (this.hasBlocksStart === false) {
      this.hasBlocksStart = true;
      if (this.hasBlocksEnd === false) this.hasBlocksEnd = true;
    }
    while (this.grid.length <= cy) this.grid.push([]);
    const row = this.grid[cy];
    while (row.length <= cx) row.push(0);
    row[cx] = id | 0;
    this.gridDirty.add(cy);
    this.gridWidth = Math.max(this.gridWidth, ...this.grid.map((r) => r.length));
    this.gridHeight = this.grid.length;
    if (!this.gridWidth) this.gridWidth = row.length;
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
    const eff = this.getEffectiveSetting(key);
    if (eff !== undefined) return eff;
    return fallback;
  }

  /** 按 GM8 Load_Script_Masta.gml 300-372 行的规则计算生效值（不改写原始行） */
  getEffectiveSetting(key) {
    const s = this.settings.get(key);
    const hasVersion = this.settings.has('version');
    const version = hasVersion ? toNumber(this.settings.get('version').value) : null;
    if (key === 'layerord') {
      const raw = s ? toNumber(s.value) : null;
      if (raw === 0 || raw === 1 || raw === 2) return raw;
      if (version == null) return 0;
      if (version < 1500) return 0;
      if (version < 1600) return 1;
      return 2;
    }
    if (key === 'MFbeet' || key === 'fastretry') {
      // version < 1700（或缺失 version）时 GM8 强制为 0，即使文件里写了 1
      if (version == null || version < 1700) return 0;
      if (s) return key === 'MFbeet' ? (toNumber(s.value) === 0 ? 0 : 1) : (toNumber(s.value) ? 1 : 0);
      return key === 'MFbeet' ? 1 : 0;
    }
    if (key === 'celeste') {
      if (!s) return 1;
      return toNumber(s.value) === 0 ? 0 : 1;
    }
    if (s) return toNumber(s.value);
    return key in SETTING_DEFAULTS ? SETTING_DEFAULTS[key] : undefined;
  }

  /** 记录某个设置项当前的值/原始行/位置，供撤销重做使用（深拷贝，不共享对象） */
  captureSetting(key) {
    const entry = this.settings.get(key);
    if (!entry) return { key, exists: false, index: -1 };
    const index = this.tail.findIndex((e) => e.kind === 'setting' && e.setting === entry);
    return { key, exists: true, index, entry: { ...entry } };
  }

  /** 把设置项恢复成 captureSetting 捕获的状态（不存在则移除） */
  restoreSetting(snap) {
    if (!snap) return;
    const key = snap.key;
    const cur = this.settings.get(key);
    if (cur) {
      this.settings.delete(key);
      const i = this.tail.findIndex((e) => e.kind === 'setting' && e.setting === cur);
      if (i >= 0) this.tail.splice(i, 1);
    }
    if (snap.exists) {
      const entry = { ...snap.entry };
      this.settings.set(key, entry);
      const pos = Math.max(0, Math.min(snap.index, this.tail.length));
      this.tail.splice(pos, 0, { kind: 'setting', setting: entry });
    }
    this.dirty = true;
  }

  setHeader(key, value) {
    const idx = HEADER_FIELDS.findIndex((f) => f.key === key);
    if (idx < 0) return false;
    const field = HEADER_FIELDS[idx];
    if (field.type !== 'text') {
      const num = Number(value);
      if (!Number.isFinite(num)) return false;
      if (key === 'width' || key === 'height') {
        if (num < 0) return false;
        value = Math.trunc(num);
      } else {
        value = num;
      }
    }
    this.header[key] = value;
    this.headerRaw[idx] = field.type === 'text' ? String(value) : String(value);
    if (key === 'width' || key === 'height') this._normalizeGrid();
    this.dirty = true;
    return true;
  }

  _normalizeGrid() {
    const wantRows = Math.max(0, this.cellsY);
    const wantCols = Math.max(0, this.cellsX);
    while (this.grid.length < wantRows) this.grid.push([]);
    if (this.grid.length > wantRows) this.grid.length = wantRows;
    for (const row of this.grid) {
      while (row.length < wantCols) row.push(0);
      if (row.length > wantCols) row.length = wantCols;
    }
    this.gridWidth = wantCols;
    this.gridHeight = wantRows;
    // 行/列被裁剪或补齐后，旧的非规范原始行不再适用
    this.gridRaw = [];
    this.gridDirty = new Set(this.grid.map((_, i) => i));
  }

  /** 完整状态快照（用于 F7 尺寸调整等整关级撤销） */
  snapshot() {
    return {
      header: { ...this.header },
      headerRaw: [...this.headerRaw],
      grid: this.grid.map((row) => [...row]),
      gridRaw: [...this.gridRaw],
      gridDirty: [...this.gridDirty],
      gridWidth: this.gridWidth,
      gridHeight: this.gridHeight,
      hasBlocksStart: this.hasBlocksStart,
      hasBlocksEnd: this.hasBlocksEnd,
      _hasFinalNewline: this._hasFinalNewline,
      newline: this.newline,
      bom: this.bom,
      tail: this.tail.map(cloneTailEntry),
      warnings: this.warnings.map(cloneWarning),
      dirty: this.dirty,
    };
  }

  restore(snap) {
    this.header = { ...snap.header };
    this.headerRaw = [...snap.headerRaw];
    this.grid = snap.grid.map((row) => [...row]);
    this.gridRaw = snap.gridRaw ? [...snap.gridRaw] : [];
    this.gridDirty = new Set(snap.gridDirty || []);
    this.gridWidth = snap.gridWidth;
    this.gridHeight = snap.gridHeight;
    this.hasBlocksStart = snap.hasBlocksStart;
    this.hasBlocksEnd = snap.hasBlocksEnd;
    this._hasFinalNewline = snap._hasFinalNewline;
    this.newline = snap.newline;
    this.bom = snap.bom;
    this.tail = snap.tail.map(cloneTailEntry);
    this.items = this.tail.filter((e) => e.kind === 'item').map((e) => e.item);
    this.settings = new Map(this.tail.filter((e) => e.kind === 'setting').map((e) => [e.setting.key, e.setting]));
    this.warnings = snap.warnings.map(cloneWarning);
    this.dirty = snap.dirty;
  }

  /** 生成文本（未修改行原样输出） */
  serialize() {
    const out = [];
    for (let i = 0; i < 10; i++) {
      const field = HEADER_FIELDS[i];
      const v = this.header[field.key];
      const raw = this.headerRaw[i];
      if (raw != null) {
        // 数值字段即使原始写法非规范（0640、5.0）也保留，只要数值没被改动
        if (field.type === 'text') {
          if (String(v ?? '') === raw) { out.push(raw); continue; }
        } else if (Number.isFinite(Number(v)) && toNumber(raw) === Number(v)) {
          out.push(raw);
          continue;
        }
      }
      if (field.type === 'text') out.push(String(v ?? ''));
      else out.push(numberText(v));
    }
    if (this.hasBlocksStart !== false) {
      out.push('BlocksDataStart');
      for (let cy = 0; cy < this.grid.length; cy++) {
        const row = this.grid[cy];
        const raw = this.gridRaw[cy];
        if (raw != null && !this.gridDirty.has(cy)) { out.push(raw); continue; }
        let s = '';
        for (let c = 0; c < row.length; c++) s += encodeBlock(row[c]);
        out.push(s);
      }
      if (this.hasBlocksEnd !== false) out.push('BlocksEnd');
    }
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
    if (this.bom) text = '\ufeff' + text;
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

function cloneTailEntry(entry) {
  if (entry.kind === 'item') return { kind: 'item', item: { ...entry.item } };
  if (entry.kind === 'setting') return { kind: 'setting', setting: { ...entry.setting } };
  return { ...entry };
}

function cloneWarning(w) {
  const out = { ...w };
  if (w.vars) out.vars = { ...w.vars };
  return out;
}

/** 把 extra 中 start 起的 4 字符坐标替换为新值（保持其余尾部原样） */
function patchCoordExtra(extra, start, value) {
  const chars = String(extra || '').split('');
  while (chars.length < start + 4) chars.push('0');
  const text = encodeCoord(value);
  for (let i = 0; i < 4; i++) chars[start + i] = text[i] ?? '0';
  return chars.join('');
}

/**
 * F7 关卡尺寸调整（对齐 GM8 ed_resize_level.gml）。
 * 参数均为 tiles：新宽高与原点平移（正=向右/向下移动内容）。
 * 返回 { widthTiles, heightTiles, shiftX, shiftY, dx, dy, oldWidth, oldHeight, warnings }。
 * 调用前请自行保存 level.snapshot() 以便撤销。
 */
export function resizeLevel(level, { widthTiles, heightTiles, shiftX = 0, shiftY = 0 }) {
  const nx = Math.trunc(Number(widthTiles));
  const ny = Math.trunc(Number(heightTiles));
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) throw new Error('invalid level size');
  const w = Math.min(LEVEL_SIZE_LIMITS.maxTilesX, Math.max(LEVEL_SIZE_LIMITS.minTilesX, nx));
  const h = Math.min(LEVEL_SIZE_LIMITS.maxTilesY, Math.max(LEVEL_SIZE_LIMITS.minTilesY, ny));
  const tx = Math.trunc(Number(shiftX) || 0);
  const ty = Math.trunc(Number(shiftY) || 0);
  const dx = tx * 32;
  const dy = ty * 32;
  const oldWidth = level.width;
  const oldHeight = level.height;
  const newWidth = w * 32;
  const newHeight = h * 32;

  const warnings = [];
  if (tx < 0 || ty < 0 || oldWidth + dx > newWidth || oldHeight + dy > newHeight) {
    warnings.push('resize.warnOutside');
  }
  if (nx !== w || ny !== h) warnings.push('resize.warnClamped');

  // 物件全部随原点平移；区域/端点字段按 GM8 ed_resize_level.gml 逐项联动
  for (const it of level.items) {
    it.x += dx;
    it.y += dy;
    if (it.cat === 0 && (it.code === 40 || it.code === 41)) {
      let extra = it.extra || '';
      const tailX = decodeCoord(extra.slice(0, 4)) + dx;
      const tailY = decodeCoord(extra.slice(4, 8)) + dy;
      extra = patchCoordExtra(extra, 0, tailX);
      extra = patchCoordExtra(extra, 4, tailY);
      it.extra = extra;
    } else if (it.cat === 2 && it.code === 32) {
      let extra = it.extra || '';
      const target = Math.max(decodeCoord(extra.slice(0, 4)) + dy, -64);
      extra = patchCoordExtra(extra, 0, target);
      const type = Number(extra[5]) || 0;
      if (type === 2) {
        const endX = decodeCoord(extra.slice(6, 10)) + dx;
        const endY = decodeCoord(extra.slice(10, 14)) + dy;
        extra = patchCoordExtra(extra, 6, endX);
        extra = patchCoordExtra(extra, 10, endY);
      }
      it.extra = extra;
    } else if (it.cat === 2 && it.code === 33) {
      let extra = it.extra || '';
      const height = decodeCoord(extra.slice(8, 12));
      if (height > -64) {
        extra = patchCoordExtra(extra, 8, Math.max(height + dy, -63));
        it.extra = extra;
      }
    } else if (it.cat === 2 && it.code === 34) {
      let extra = it.extra || '';
      const endX = decodeCoord(extra.slice(0, 4)) + dx;
      const endY = decodeCoord(extra.slice(4, 8)) + dy;
      extra = patchCoordExtra(extra, 0, endX);
      extra = patchCoordExtra(extra, 4, endY);
      it.extra = extra;
    } else if (it.cat === 4) {
      it.exitX = (Number(it.exitX) || 0) + dx;
      it.exitY = (Number(it.exitY) || 0) + dy;
    }
    it.dirty = true;
  }

  // 水位 / 自动流体目标高度（ed_resize_level.gml 32-36 行）
  level.setHeader('waterLevel', (Number(level.header.waterLevel) || 0) + dy);
  if (level.getSetting('auto', 0)) {
    const t1 = Math.max(level.getSetting('T1', 0) + dy, -64);
    level.setSetting('T1', t1);
    const t2 = level.getSetting('T2', -64);
    if (t2 > -64) level.setSetting('T2', Math.max(t2 + dy, -63));
  }

  // 方块网格迁移：新网格 (tilesX+1)*(tilesY+1) 格，按 tile 平移，越界丢弃
  const cols = w + 1;
  const rows = h + 1;
  const newGrid = Array.from({ length: rows }, () => new Array(cols).fill(0));
  const oldGrid = level.grid;
  for (let cy = 0; cy < oldGrid.length; cy++) {
    const dcy = cy + ty;
    if (dcy < 0 || dcy >= rows) continue;
    const src = oldGrid[cy] || [];
    for (let cx = 0; cx < src.length; cx++) {
      const dcx = cx + tx;
      if (dcx < 0 || dcx >= cols) continue;
      newGrid[dcy][dcx] = src[cx] | 0;
    }
  }

  level.setHeader('width', newWidth);
  level.setHeader('height', newHeight);
  level.grid = newGrid;
  level.gridWidth = cols;
  level.gridHeight = rows;
  level.gridRaw = [];
  level.gridDirty = new Set(newGrid.map((_, i) => i));
  level.hasBlocksStart = true;
  level.hasBlocksEnd = true;
  level.dirty = true;

  return {
    widthTiles: w, heightTiles: h, shiftX: tx, shiftY: ty,
    dx, dy, oldWidth, oldHeight,
    newWidth, newHeight, warnings,
  };
}

/** 通道连接（cat 4）在编辑器中的入口坐标：入口朝上（dirIn=1）时文件里的 y 比编辑器 y 大 32 */
export function pipeEditorPos(item) {
  if (!item || item.cat !== 4) return { x: item ? item.x : 0, y: item ? item.y : 0 };
  return { x: item.x, y: item.dirIn === 1 ? item.y - 32 : item.y };
}

/** 反向：编辑器入口 y + 方向 -> 文件写入 y（Save_Script_Passage 的朝上偏移） */
export function pipeStoredY(editorY, dirIn) {
  return dirIn === 1 ? editorY + 32 : editorY;
}

/** GM8 ed_passage_reindex：按编辑器入口坐标 (x, y) 升序排序并以此作为配对编号顺序 */
export function sortedPassages(items) {
  return items
    .filter((it) => it.cat === 4)
    .map((it) => ({ it, pos: pipeEditorPos(it) }))
    .sort((a, b) => a.pos.x - b.pos.x || a.pos.y - b.pos.y || a.it.lineIndex - b.it.lineIndex)
    .map((e) => e.it);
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
    'check.blockTotal': '方块总数：{n}',
    'parse.shortHeader': '文件不足 10 行，头部不完整',
    'parse.noBlocksStart': '缺少 BlocksDataStart，按无方块区关卡处理',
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
    'check.blockTotal': 'Blocks: {n}',
    'parse.shortHeader': 'File has fewer than 10 lines; header is incomplete',
    'parse.noBlocksStart': 'Missing BlocksDataStart; treated as a level without blocks',
    'parse.noBlocksEnd': 'Missing BlocksEnd',
    'parse.badLine': 'Unparsable object line (line {line}): {text}',
  },
};

const CAT_I18N = {
  zh: { 0: '敌人', 1: '景物', 2: '标记', 3: '奖励', 4: '通道连接', 6: '生成器' },
  en: { 0: 'Enemies', 1: 'Scenery', 2: 'Marks', 3: 'Bonus', 4: 'Pipe connections', 6: 'Generators' },
};

/** 代码显示关闭时使用的体检文案（不暴露物品/标记编号） */
const CHECK_NOCODE_I18N = {
  zh: {
    'check.negativeCoord': '{catLabel}坐标含负数 ({x},{y})',
    'check.outOfBounds': '{catLabel}在关卡范围外 ({x},{y})',
    'check.overlap': '{catLabel}在 ({x},{y}) 重叠 {n} 个',
    'check.noStart': '缺少起始点',
    'check.noExit': '缺少通关器',
  },
  en: {
    'check.negativeCoord': '{catLabel} has negative coordinates ({x},{y})',
    'check.outOfBounds': '{catLabel} is outside the level bounds ({x},{y})',
    'check.overlap': '{catLabel} overlaps {n} at ({x},{y})',
    'check.noStart': 'Missing start point',
    'check.noExit': 'Missing level exit',
  },
};

/** {key, vars} -> 本地化文本；也接受直接传入字符串。opts.showCode=false 时省略物品/标记编号 */
export function formatIssue(issue, lang = 'zh', opts = {}) {
  if (typeof issue === 'string') return issue;
  const table = CHECK_I18N[lang] || CHECK_I18N.zh;
  const noCode = CHECK_NOCODE_I18N[lang] || CHECK_NOCODE_I18N.zh;
  const showCode = opts.showCode !== false;
  const baseTpl = table[issue.key] ?? CHECK_I18N.zh[issue.key] ?? issue.key;
  const tpl = (!showCode && noCode[issue.key]) || baseTpl;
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
