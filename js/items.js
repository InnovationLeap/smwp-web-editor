/*
 * items.js —— 物件图标、编辑器坐标补正、行内参数（extra）的读写
 *
 * 坐标补正来源：
 *   Load_Script_Masta.gml  （保存坐标 -> 编辑器坐标）
 *   Save_Script_Enemy.gml / Save_Script_Rest.gml （编辑器坐标 -> 保存坐标）
 * 约定：editor = stored - loadDx / loadDy；stored = editor + loadDx / loadDy。
 *
 * 行内参数来源：Load_Script_Masta.gml + Save_Script_*.gml 的 string_copy 位置。
 */

import { decodeCoord, encodeCoord, isValidCoordValue, COORD_MIN, COORD_MAX } from './level.js';

/** 可作为「普通物件」放置的类别/编号校验（cat 4 通道连接需专用向导与字段，不能走通用放置） */
export function isValidPlaceableObject(cat, code) {
  if (![0, 1, 2, 3].includes(cat)) return false;
  if (!Number.isInteger(code) || code <= 0) return false;
  // 标记：只允许当前 GM8 面板可放置的 17–20、22–34；1–16、21 等旧档编号只读保留
  if (cat === 2) return (code >= 17 && code <= 20) || (code >= 22 && code <= 34);
  return true;
}

/** 编辑器坐标补正：cat -> code -> [loadDx, loadDy]；未列出的物件为 [0,0] */
const OFFSETS = {
  0: {
    1: [16, 16], 31: [16, 16], 32: [16, 16],
    2: [14, 14], 3: [14, 14], 34: [14, 14], 38: [14, 14],
    4: [15, 17], 33: [15, 17], 35: [15, 17],
    5: [17, 15], 25: [17, 18],
    10: [15, 8], 48: [15, 8],
    12: [16, 17], 13: [16, 17], 14: [16, 17], 15: [16, 17],
    19: [17, 10], 27: [17, 10],
    21: [14, 0],
    6: [16, 0], 8: [16, 0], 9: [16, 0], 23: [16, 0],
    44: [16, 0], 45: [16, 0], 46: [16, 0], 47: [16, 0],
    7: [16, -1],
  },
  1: { 19: [-1, 0], 20: [-1, 0], 21: [-1, 0] },
  2: { 17: [-32, 0], 19: [16, 32] },
};

export function loadOffset(cat, code) {
  const table = OFFSETS[cat];
  if (!table) return [0, 0];
  return table[code] || [0, 0];
}

/**
 * GM82 编辑器在 ObjOffset = YES（所见即所得）下绘制物件时的额外位移。
 * 来源：o_edenemyblock.gml 的 Draw 事件 —— 倒向食人花 7 画在 y+32+18，
 * 9/45/47 画在 y+32+19；其余物件与 ObjOffset = NO 时都没有额外位移。
 * 注意：这是绘制偏移，不是坐标补正（OFFSETS）；调色板图标不走这里。
 */
export function editorWysiwygShift(cat, code) {
  if (cat !== 0) return [0, 0];
  if (code === 7) return [0, 18];
  if (code === 9 || code === 45 || code === 47) return [0, 19];
  return [0, 0];
}

/** ObjOffset=YES 时 GM82 摆放时会吸附到最近纵向网格线的敌人编号（o_edmain.gml 3000–3053） */
const WYSIWYG_SNAP_ENEMIES = new Set([6, 7, 8, 9, 23, 44, 45, 46, 47]);

export function isWysiwygGridSnapItem(cat, code) {
  return cat === 0 && WYSIWYG_SNAP_ENEMIES.has(code);
}

/**
 * 在格子 (cx, cy) 上点击摆放物件时的编辑器坐标。
 * GM82 在 ObjOffset=YES 且物件为 6/7/8/9/23/44/45/46/47 时，
 * 落点 editorX = floor((mouseX - 16) / 32) * 32 + 16、editorY = cy * 32；
 * 即鼠标在格右半时 item 的 x 落在该格右边线（存档 x 为 32 的倍数），左半时落在左边线。
 * 没有指针细坐标（程序化落点）时按右边界处理。其余情况仍为格左上角。
 */
export function placementEditorPos(cat, code, cx, cy, mouseWorldX, objOffsetOn) {
  const cellX = cx * 32;
  const cellY = cy * 32;
  // 强制卷轴（标记 23）在 GM82 o_edmain.gml 1707–1724 中无论是 ObjOffset 开关都按鼠标半格吸附：
  // ed_place_marker(23, floor((mouse_x-16)/32)*32+16, floor(mouse_y/32)*32)
  const scrollSnap = cat === 2 && code === 23;
  if ((!objOffsetOn || !isWysiwygGridSnapItem(cat, code)) && !scrollSnap) return [cellX, cellY];
  if (Number.isFinite(mouseWorldX)) {
    const local = mouseWorldX - Math.floor(mouseWorldX / 32) * 32;
    return [local < 16 ? cellX - 16 : cellX + 16, cellY];
  }
  return [cellX + 16, cellY];
}

/** SET-06 ObjOffset（GM8 Game Config）：true = YES 套用坐标补正（默认），false = NO 不补正 */
let objectOffsetCorrected = true;

export function setObjectOffsetCorrection(on) {
  objectOffsetCorrected = !!on;
}

export function isObjectOffsetCorrected() {
  return objectOffsetCorrected;
}

/** 保存坐标 -> 编辑器坐标 */
export function toEditor(cat, code, x, y) {
  if (!objectOffsetCorrected) return [x, y];
  const [dx, dy] = loadOffset(cat, code);
  return [x - dx, y - dy];
}

/** 编辑器坐标 -> 保存坐标 */
export function toStored(cat, code, x, y) {
  if (!objectOffsetCorrected) return [x, y];
  const [dx, dy] = loadOffset(cat, code);
  return [x + dx, y + dy];
}

/** 编辑器位置换算成保存坐标后，是否仍能被 GM8 的四字符坐标完整保存（-999..61999）。 */
export function isValidObjectPlacement(cat, code, editorX, editorY) {
  const [sx, sy] = toStored(cat, code, editorX, editorY);
  return isValidCoordValue(sx) && isValidCoordValue(sy);
}

/** 当前工具是否为方块或模仿者（决定是否显示「模仿者」切换按钮）。 */
export function shouldShowImitatorToggle(tool) {
  if (!tool || typeof tool !== 'object') return false;
  if (tool.kind === 'block') return true;
  return tool.kind === 'object' && tool.cat === 1 && tool.code === 42;
}

/**
 * 物件越界时，返回应标明在编辑器坐标系中的可保存范围边界（未越界的轴为 null）。
 * 启用 ObjOffset 补正时边界按当前物件的保存坐标补正量换算，因此在画布上会随物件类型略有偏移。
 */
export function storageLimitGuideLines(cat, code, editorX, editorY) {
  const [dx, dy] = toStored(cat, code, 0, 0);
  const storedX = editorX + dx;
  const storedY = editorY + dy;
  const x = storedX < COORD_MIN ? COORD_MIN - dx : storedX > COORD_MAX ? COORD_MAX - dx : null;
  const y = storedY < COORD_MIN ? COORD_MIN - dy : storedY > COORD_MAX ? COORD_MAX - dy : null;
  return { x, y };
}

/** 三位物品编号（0 类 -> 001，4 类 -> 4） */
export function codeLabel(cat, code) {
  if (cat === 4) return '4';
  if (cat === 6) return '6';
  return String(cat) + String(code ?? 0).padStart(2, '0');
}

export function itemName(cat, code) {
  const M = globalThis.SMWP_MANIFEST;
  const key = codeLabel(cat, code);
  return (M && M.names && M.names[key]) || '';
}

/**
 * 图标描述：{bank, frame, ax, ay, alpha}
 * ax/ay 是 GM 绘制代码里的补正（draw_sprite(bank, frame, x+ax, y+ay)），
 * 实际贴图左上角 = x + ax - originX, y + ay - originY。
 */
export function iconFor(cat, code, opts = {}) {
  const M = globalThis.SMWP_MANIFEST || {};
  const banks = M.banks || {};
  const has = (name) => !!banks[name];
  const color = Math.max(0, Math.min(7, Number(opts.color) || 0));
  const assist = !!opts.assist;
  if (cat === 0) {
    const dir = Math.max(0, Math.min(3, Number(opts.dir ?? 0) || 0));
    const shell = Math.max(0, Math.min(11, Number(opts.shell ?? 0) || 0));
    // 调色板专用：GM82 给金乌龟用干净的独立预览精灵，避免旧 bank 帧的残影把内容包围盒拉高、图标偏位
    if (code === 38 && opts.palette && has('s_troopagold')) {
      return { bank: 's_troopagold', frame: 1, ax: 16, ay: 32 };
    }
    if (code === 17) {
      const bank = ['s_groundpiranhaup', 's_groundpiranhadown', 's_groundpiranhaleft', 's_groundpiranharight'][dir];
      if (has(bank)) return { bank, frame: 2, ax: 16, ay: 16 };
    }
    if (code === 22) {
      const bank = ['s_spike', 's_spike2', 's_spike3', 's_spike4'][dir];
      if (has(bank)) return { bank, frame: 0, ax: 0, ay: 0 };
    }
    if (code === 37) {
      const bank = ['s_mfc', 's_mfc2', 's_mfc3', 's_mfc4'][dir];
      if (has(bank)) return { bank, frame: 0, ax: 0, ay: 0 };
    }
    if (code === 43) {
      const table = [
        ['s_troopashell', 0], ['s_troopashell', 1],
        ['s_trooparedshell', 0], ['s_trooparedshell', 1],
        ['s_troopablueshell', 0], ['s_troopablueshell', 3],
        ['s_troopashellgold', 0], ['s_troopashellgold', 1],
        ['s_buzzyshell', 0], ['s_buzzyshell', 1],
        ['s_spinyshell', 0], ['s_spinyshell', 1],
      ];
      const [bank, frame] = table[shell];
      if (has(bank)) return { bank, frame, ax: 16, ay: 16 };
    }
    if (code === 49) {
      const bank = opts.cycle ? 's_flameguncycleb' : 's_flamegun';
      if (has(bank)) return { bank, frame: 0, ax: 0, ay: 0 };
      if (has('s_flamegun')) return { bank: 's_flamegun', frame: 0, ax: 0, ay: 0 };
    }
    if (has('s_enemiesbank')) return { bank: 's_enemiesbank', frame: Math.max(0, code - 1), ax: 16, ay: 32 };
  }
  if (cat === 1) {
    if (code >= 44 && code <= 46 && has('s_tankwheel')) {
      return { bank: 's_tankwheel', frame: (code - 44) * 3, ax: 16, ay: 32 };
    }
    if (has('s_sceneriesbank')) return { bank: 's_sceneriesbank', frame: Math.max(0, code - 1), ax: 0, ay: 0 };
  }
  if (cat === 2) {
    if (code === 27 && has('s_pointblock6')) return { bank: 's_pointblock6', frame: color + (assist ? 8 : 0), ax: 0, ay: 0, alpha: 1 };
    if (code === 28 && has('s_yinyang')) return { bank: 's_yinyang', frame: 2 * color + 1 + (assist ? 16 : 0), ax: 0, ay: 0, alpha: 1 };
    if (code === 29 && has('s_yinyang')) return { bank: 's_yinyang', frame: 2 * color + (assist ? 16 : 0), ax: 0, ay: 0, alpha: 1 };
    if (code >= 1 && code <= 16 && has('s_markersbank')) {
      return { bank: 's_markersbank', frame: code, ax: 0, ay: 0 };
    }
    // 半实心/特殊实心（31）：s_ledge 有 3 帧（0 半格实心 / 1 单向实心 / 2 浮桥实心），
    // GM82 o_edmarkerblock.gml 用 ledge_type 选帧；调色板与画布都必须跟随类型切换。
    if (code === 31 && has('s_ledge')) {
      const type = Math.max(0, Math.min(2, Math.trunc(Number(opts.solidType)) || 0));
      return { bank: 's_ledge', frame: type, ax: 0, ay: 0, alpha: 0.45 };
    }
    // 流体控制 32：类型 0/1（可复用/一次性）是 s_waterchanger 砖块（熔岩时用 +2 红帧）；
    // 类型 2（区域型）的起点是区域标识 s_waterbegin（终点 s_waterend 由区域叠加层绘制）
    if (code === 32) {
      const fluidType = Math.max(0, Math.min(2, Math.trunc(Number(opts.fluidType ?? opts.type)) || 0));
      if (fluidType === 2 && has('s_waterbegin')) {
        return { bank: 's_waterbegin', frame: 0, ax: 0, ay: 0, alpha: 1 };
      }
      if (has('s_waterchanger')) {
        const lava = opts.lava ? 1 : 0;
        return { bank: 's_waterchanger', frame: Math.min(3, fluidType + 2 * lava), ax: 0, ay: 0, alpha: 1 };
      }
    }
    // 强制卷轴（23）：s_scrollcenter 两帧（0 普通绿 / 1 半开放橙黄）；物品库/最近使用跟随 halfOpen 变体
    if (code === 23 && has('s_scrollcenter')) {
      return { bank: 's_scrollcenter', frame: opts.halfOpen ? 1 : 0, ax: 0, ay: 0, alpha: 0.45 };
    }
    const table = {
      17: ['s_markersbank2', 0, 0, 32, 1],
      18: ['s_markersbank3', 0, 0, 0, 0.45],
      19: ['s_markersbank4', 0, 0, 0, 1],
      20: ['s_checkpoint', 0, 0, 0, 1],
      21: ['s_markersbank', 17, 0, 0, 1],
      22: ['s_sealroof', 0, 0, 0, 0.45],
      24: ['s_onlyyou', 0, 0, 0, 0.45],
      25: ['s_platforms', 0, 0, 0, 1],
      26: ['s_pointblock5', 0, 0, 0, 1],
      30: ['s_ice', 0, 0, 0, 0.8],
      33: ['s_bgmchange', 0, 0, 0, 1],
      34: ['s_camerabegin', 0, 0, 0, 1],
    };
    const hit = table[code];
    if (hit && has(hit[0])) {
      return { bank: hit[0], frame: hit[1], ax: hit[2], ay: hit[3], alpha: hit[4] };
    }
  }
  if (cat === 3 && has('s_edbonusbank')) {
    return { bank: 's_edbonusbank', frame: Math.max(0, code - 1), ax: 0, ay: 0 };
  }
  return null;
}

/** 调色板物品图标的统一基准尺寸（世界像素）：内容最大边不超过该值时共用同一缩放。 */
export const PALETTE_ICON_REFERENCE = 64;

/**
 * 计算调色板图标缩放：默认按统一基准比例绘制，只有内容大于基准的大物件
 * （如景物大城堡）才单独缩小到格子内。contentBox 为图标可用区域（CSS 像素）。
 */
export function paletteIconScale(bw, bh, contentBox) {
  const largest = Math.max(1, Number(bw) || 0, Number(bh) || 0);
  return contentBox / Math.max(PALETTE_ICON_REFERENCE, largest);
}

/** 调色板可用编号 */
export function paletteCodes(cat) {
  const M = globalThis.SMWP_MANIFEST || {};
  const banks = M.banks || {};
  if (cat === 0) {
    const frames = (banks.s_enemiesbank && banks.s_enemiesbank.frames) || 48;
    const list = [];
    for (let i = 1; i <= frames; i++) list.push(i);
    list.push(49);
    return list;
  }
  if (cat === 1) {
    const frames = (banks.s_sceneriesbank && banks.s_sceneriesbank.frames) || 43;
    const list = [];
    for (let i = 1; i <= frames; i++) list.push(i);
    list.push(44, 45, 46);
    return list;
  }
  // GM8 标记可用编号：17–20、22–34（coto 1–16、21 为旧档兼容项，只读显示，不在面板提供）；
  // 实际面板排列（含首格 PASSAGE 与 6 种运输桥）见 palettePages(2)。
  if (cat === 2) return [...Array.from({ length: 4 }, (_, i) => 17 + i), ...Array.from({ length: 13 }, (_, i) => 22 + i)];
  if (cat === 3) {
    const frames = (banks.s_edbonusbank && banks.s_edbonusbank.frames) || 27;
    return Array.from({ length: frames }, (_, i) => i + 1);
  }
  return [];
}

/**
 * 调色板分页布局，逐项对照 GM82 前端（o_edmain.gml）：
 * - 非方块分类统一 6 列 × 4 行（每页 24 槽，空格保留为 null）；
 * - 敌人：3 页，1–24 / 25–48 / 49（喷火枪）；
 * - 景物：2 页，第一页 01–12,13,22,23,24,14,15,19,20,21,16,17,18；第二页 25–46；
 * - 标记：单页，首格 PASSAGE（通道工具），其后 17,18,19,20,22–24,26–34，
 *   第 3 行第 6 格留空，末行 6 格为运输桥 25 的类型 0–5（运输桥样式由滚轮/Q 切换）；
 * - 奖励：2 页，第一页 01–12,19–24,13–18；第二页 25–27。
 * 槽位结构：{ kind: 'pipe' } | { kind: 'object', cat, code, bridgeType? } | null。
 */
export function palettePages(cat) {
  const pad = (arr) => {
    const out = arr.slice(0, 24);
    while (out.length < 24) out.push(null);
    return out;
  };
  const obj = (c, code, extra = {}) => ({ kind: 'object', cat: c, code, ...extra });
  if (cat === 0) {
    const codes = paletteCodes(0);
    const pages = [];
    for (let i = 0; i < codes.length; i += 24) {
      pages.push(pad(codes.slice(i, i + 24).map((code) => obj(0, code))));
    }
    return pages;
  }
  if (cat === 1) {
    const page0 = [
      ...Array.from({ length: 12 }, (_, i) => i + 1),
      13, 22, 23, 24, 14, 15, 19, 20, 21, 16, 17, 18,
    ];
    const page1 = Array.from({ length: 22 }, (_, i) => i + 25);
    return [pad(page0.map((code) => obj(1, code))), pad(page1.map((code) => obj(1, code)))];
  }
  if (cat === 2) {
    const page = [
      { kind: 'pipe' },
      ...[17, 18, 19, 20, 22].map((code) => obj(2, code)),
      ...[23, 24, 26, 27, 28, 29].map((code) => obj(2, code)),
      ...[30, 31, 32, 33, 34].map((code) => obj(2, code)),
      null,
      ...Array.from({ length: 6 }, (_, i) => obj(2, 25, { bridgeType: i })),
    ];
    return [page];
  }
  if (cat === 3) {
    const page0 = [
      ...Array.from({ length: 12 }, (_, i) => i + 1),
      19, 20, 21, 22, 23, 24,
      13, 14, 15, 16, 17, 18,
    ];
    const page1 = [25, 26, 27];
    return [pad(page0.map((code) => obj(3, code))), pad(page1.map((code) => obj(3, code)))];
  }
  return [];
}

/** 把原 GM82 分页摊平到一页：去掉页尾对齐空槽，原分页之间插入分隔项。 */
function flattenPalettePages(pages, isEmpty) {
  const out = [];
  for (const page of pages) {
    const slots = page.slice();
    while (slots.length && isEmpty(slots[slots.length - 1])) slots.pop();
    if (!slots.length) continue;
    if (out.length) out.push({ kind: 'separator' });
    out.push(...slots);
  }
  return out;
}

/**
 * Web 调色板展示布局：物品分类不再分页，把 palettePages 的各页摊平到一页。
 * 每页末尾用于对齐的空槽不显示，原分页之间插入 { kind: 'separator' } 分隔项；
 * 页内有意保留的空槽（如标记第 3 行第 6 格）保持为空。
 */
export function paletteSlots(cat) {
  return flattenPalettePages(palettePages(cat), (slot) => slot === null);
}

/** 方块调色板同样摊平到一页；0 是原分页中的空格。 */
export function paletteBlockSlots(blockPages) {
  return flattenPalettePages(blockPages || [], (slot) => !slot);
}

/**
 * 行内参数结构。返回 [{key,label,start,len,type:'num'|'coord'|'text'}]。
 * 只覆盖编辑器里常用的可变参数；未覆盖的物件保持原始字符串编辑。
 */
export function extraFields(cat, code) {
  if (cat === 0) {
    if (code === 35) return [{ key: 'jumph', label: '跳跃高度', start: 0, len: 3, type: 'num' }];
    if (code === 43) return [{ key: 'shell', label: '龟壳类型', start: 0, len: 2, type: 'num' }];
    if (code === 17 || code === 22 || code === 37) {
      return [{ key: 'dir', label: '方向（0：上；1：下；2：左；3：右）', start: 0, len: 1, type: 'num' }];
    }
    if (code === 20) {
      return [
        { key: 'radius', label: '半径', start: 0, len: 3, type: 'num' },
        { key: 'startAngle', label: '起始角度', start: 3, len: 3, type: 'num' },
        { key: 'radarSpeed', label: '速度', start: 6, len: 3, type: 'num' },
        {
          key: 'isPetal', label: '花瓣探照灯（0：否；1：是）', start: 9, len: 1, type: 'num',
          options: [{ value: 0, labelKey: 'xf.optNo' }, { value: 1, labelKey: 'xf.optYes' }],
        },
        { key: 'maxRadius', label: '花瓣最大半径', start: 10, len: 3, type: 'num' },
        { key: 'radiusSpeed', label: '花瓣半径变化速度（-99..99，负值反向）', start: 13, len: 3, type: 'num', signed: true },
      ];
    }
    if (code === 39) {
      return [
        { key: 'radius', label: '半径', start: 0, len: 3, type: 'num' },
        { key: 'startAngle', label: '起始角度', start: 3, len: 3, type: 'num' },
        { key: 'count', label: '飞龟个数', start: 6, len: 3, type: 'num' },
        { key: 'rotation', label: '旋转方向（0：逆时针；1：顺时针）', start: 9, len: 1, type: 'num' },
      ];
    }
    if (code === 40 || code === 41) {
      const styles = code === 40
        ? [
            { value: 0, labelKey: 'xf.styleFishRed1' },
            { value: 1, labelKey: 'xf.styleFishRed2' },
            { value: 2, labelKey: 'xf.styleFishGreen' },
          ]
        : [
            { value: 0, labelKey: 'xf.styleFishRed1' },
            { value: 1, labelKey: 'xf.styleFishRed2' },
            { value: 2, labelKey: 'xf.styleFishBlue' },
          ];
      return [
        { key: 'tailX', label: '区域尾部横坐标', start: 0, len: 4, type: 'coord' },
        { key: 'tailY', label: '区域尾部纵坐标', start: 4, len: 4, type: 'coord' },
        { key: code === 40 ? 'swimType' : 'flyType', label: code === 40 ? '游鱼类型' : '飞鱼类型', start: 8, len: 1, type: 'num', options: styles },
      ];
    }
    if (code === 49) {
      return [
        {
          key: 'dir', label: '方向', start: 0, len: 1, type: 'num',
          options: [
            { value: 0, labelKey: 'xf.fgunDir0' }, { value: 1, labelKey: 'xf.fgunDir1' },
            { value: 2, labelKey: 'xf.fgunDir2' }, { value: 3, labelKey: 'xf.fgunDir3' },
          ],
        },
        {
          key: 'cycle', label: '相位', start: 1, len: 1, type: 'num',
          options: [{ value: 0, labelKey: 'xf.phase0' }, { value: 1, labelKey: 'xf.phase1' }],
        },
      ];
    }
  }
  if (cat === 1) {
    if (code === 42) return [{ key: 'block', label: '地面序号', start: 0, len: 3, type: 'num' }];
    if (code >= 44 && code <= 46) return [{ key: 'legacyType', label: '旧档类型', start: 0, len: 1, type: 'num' }];
  }
  if (cat === 2) {
    if (code === 23) {
      return [
        { key: 'speed', label: '滚屏速度（单位：0.01像素）', start: 0, len: 3, type: 'num' },
        {
          key: 'halfOpen', label: '半开放式强制卷轴', start: 3, len: 1, type: 'num',
          options: [{ value: 0, labelKey: 'xf.halfOpen0' }, { value: 1, labelKey: 'xf.halfOpen1' }],
        },
      ];
    }
    if (code === 25) {
      const types = ['掉落', '横向移动 1px', '横向移动 2px', '横向移动 3px', '向下移动', '向上移动'];
      const styles = [
        '红长桥', '红短桥', '云桥', '黄长桥', '黄短桥', '蓝长桥', '蓝短桥', '绿长桥', '绿短桥',
        '白长桥', '白短桥', '灰长桥', '灰短桥', '紫长桥', '紫短桥', '城堡长桥', '城堡短桥（带点）',
        '橙色城堡长桥', '橙色城堡短桥（带点）',
      ];
      return [
        {
          key: 'bridgeType', label: '运输桥类型', start: 0, len: 3, type: 'num',
          options: types.map((name, i) => ({ value: i, labelKey: 'xf.bridgeType' + i, fallback: name })),
        },
        {
          key: 'bridgeStyle', label: '运输桥样式', start: 3, len: 3, type: 'num',
          options: styles.map((name, i) => ({ value: i, labelKey: 'xf.bridgeStyle' + i, fallback: name })),
        },
      ];
    }
    if (code === 26) return [{ key: 'text', label: '信息砖文本内容', start: 0, len: Infinity, type: 'text' }];
    if (code >= 27 && code <= 29) {
      return [{
        key: 'color', label: '颜色', start: 0, len: 1, type: 'num',
        options: ['红', '黄', '绿', '青', '蓝', '紫', '黑', '白'].map((name, i) => ({ value: i, labelKey: 'xf.color' + i, fallback: name })),
      }];
    }
    if (code === 31) {
      return [{
        key: 'solidType', label: '类型', start: 0, len: 1, type: 'num',
        options: [
          { value: 0, labelKey: 'xf.solidType0' }, { value: 1, labelKey: 'xf.solidType1' }, { value: 2, labelKey: 'xf.solidType2' },
        ],
      }];
    }
    if (code === 32) {
      return [
        { key: 'target', label: '目标高度', start: 0, len: 4, type: 'coord' },
        { key: 'velocity', label: '流体速度', start: 4, len: 1, type: 'num' },
        {
          key: 'type', label: '类型（0：可复用；1：一次性；2：区域型）', start: 5, len: 1, type: 'num',
          options: [
            { value: 0, labelKey: 'xf.fluidType0' },
            { value: 1, labelKey: 'xf.fluidType1' },
            { value: 2, labelKey: 'xf.fluidType2' },
          ],
        },
        { key: 'areaEndX', label: '区域型右下角横坐标', start: 6, len: 4, type: 'coord' },
        { key: 'areaEndY', label: '区域型右下角纵坐标', start: 10, len: 4, type: 'coord' },
      ];
    }
    if (code === 33) {
      return [
        {
          key: 'bgmChange', label: '是否更改BGM', start: 0, len: 1, type: 'num',
          options: [{ value: 0, labelKey: 'xf.optNo' }, { value: 1, labelKey: 'xf.optYes' }],
        },
        { key: 'bgmId', label: 'BGM编号', start: 1, len: 3, type: 'num' },
        {
          key: 'bgpChange', label: '是否更改BGP', start: 4, len: 1, type: 'num',
          options: [{ value: 0, labelKey: 'xf.optNo' }, { value: 1, labelKey: 'xf.optYes' }],
        },
        { key: 'bgpId', label: 'BGP编号', start: 5, len: 2, type: 'num' },
        {
          key: 'linked', label: '联动对象（0：无；1：镜头控制；2：库巴）', start: 7, len: 1, type: 'num',
          options: [
            { value: 0, labelKey: 'xf.linked0' }, { value: 1, labelKey: 'xf.linked1' }, { value: 2, labelKey: 'xf.linked2' },
          ],
        },
        { key: 'waterHeight', label: '水位高度（-064为不更改）', start: 8, len: 4, type: 'coord' },
        {
          key: 'weatherChange', label: '是否更改Weather', start: 12, len: 1, type: 'num',
          options: [{ value: 0, labelKey: 'xf.optNo' }, { value: 1, labelKey: 'xf.optYes' }],
        },
        { key: 'rainy', label: '天气等级（雨）', start: 13, len: 1, type: 'num' },
        { key: 'fallingstars', label: '天气等级（流星）', start: 14, len: 1, type: 'num' },
        { key: 'snowy', label: '天气等级（雪）', start: 15, len: 1, type: 'num' },
        { key: 'thunder', label: '天气等级（闪电）', start: 16, len: 1, type: 'num' },
        { key: 'windy', label: '天气等级（风）', start: 17, len: 1, type: 'num' },
        { key: 'darkness', label: '天气等级（黑暗）', start: 18, len: 1, type: 'num' },
        { key: 'brightness', label: '天气等级（照明）', start: 19, len: 1, type: 'num' },
      ];
    }
    if (code === 34) {
      return [
        { key: 'camEndX', label: '区域右下角横坐标', start: 0, len: 4, type: 'coord' },
        { key: 'camEndY', label: '区域右下角纵坐标', start: 4, len: 4, type: 'coord' },
      ];
    }
  }
  return [];
}

/** 读取 extra 为 {key: value}（缺失字段返回 0/''） */
export function readExtra(cat, code, extra) {
  const out = {};
  for (const f of extraFields(cat, code)) {
    const slice = f.type === 'text' ? (extra || '') : (extra || '').substr(f.start, f.len);
    out[f.key] = f.type === 'coord' ? decodeCoord(slice || '0') : f.type === 'text' ? slice : Number(slice || 0) || 0;
  }
  return out;
}

/** 把 {key:value} 写回 extra（未覆盖的尾部原样保留） */
export function writeExtra(cat, code, values, oldExtra = '') {
  const fields = extraFields(cat, code);
  if (!fields.length) return oldExtra;
  if (fields[0].type === 'text') return String(values[fields[0].key] ?? '');
  let maxEnd = 0;
  let chars = (oldExtra || '').split('');
  for (const f of fields) {
    maxEnd = Math.max(maxEnd, f.start + f.len);
    const v = values[f.key];
    let text;
    if (f.type === 'coord') {
      text = encodeCoord(v);
    } else if (f.signed) {
      const n = Math.trunc(Number(v) || 0);
      const abs = String(Math.min(10 ** (f.len - 1) - 1, Math.abs(n))).padStart(f.len - 1, '0');
      // 与 GM82 real_string_length 一致：负数 -05、正数 001（正数补前导 0，符号占 1 位）
      text = n < 0 ? `-${abs}` : `0${abs}`;
    } else {
      text = String(Math.max(0, Math.trunc(v))).padStart(f.len, '0');
    }
    for (let i = 0; i < f.len; i++) chars[f.start + i] = text[i] ?? '0';
  }
  while (chars.length < maxEnd) chars.push('0');
  // 尾部可能是原样保留的额外参数，trim 掉多余的 0 会破坏语义，这里保持长度
  let out = chars.join('');
  // 非花瓣探照灯只保留 9 位基础载荷（与 GM8 Save_Script_Enemy 对齐）
  if (cat === 0 && code === 20 && !Number(values.isPetal)) out = out.slice(0, 9);
  return out;
}

/** 该物件是否支持结构化参数编辑 */
export function hasStructuredFields(cat, code) {
  return extraFields(cat, code).length > 0;
}
