/*
 * lighting.js —— PARAM-13 光照位映射与 lightobject 工具
 * 位号来源：GM8 scripts/light_bits_build.gml + ed_light_draw.gml + ed_light_click.gml；
 * 面板网格→物品编号来源：o_edmain.gml 的 _sc_list / _bn_list / 敌人 6x4 网格。
 */

/** cat -> code -> lightobject 位号（1..71）。未列出的物品在 GM8 面板没有灯泡。 */
export const ITEM_LIGHT_BITS = {
  0: {
    1: 19, 2: 20, 3: 21, 4: 22, 5: 23,
    6: 24, 7: 24, 8: 25, 9: 25, 10: 26,
    11: 27, 12: 28, 13: 29, 14: 30, 15: 31, 16: 32,
    17: 33, 18: 34, 19: 35, 20: 36, 21: 37, 22: 38,
    23: 39, 24: 40, 25: 41, 26: 42, 27: 43, 28: 44,
    29: 27, 30: 42, 31: 45, 32: 46, 33: 47, 34: 48,
    35: 49, 36: 50, 37: 51, 38: 52, 39: 53, 42: 54,
    43: 55, 44: 56, 45: 56, 46: 57, 47: 57, 48: 58, 49: 70,
  },
  1: { 6: 4, 12: 5, 14: 6, 18: 7, 35: 8, 38: 9 },
  2: { 19: 1, 25: 3, 26: 10, 27: 10, 28: 69, 29: 69, 30: 2, 32: 10 },
  3: {
    1: 10, 2: 10, 3: 10, 4: 10, 5: 10, 6: 10, 13: 10,
    15: 17, 16: 17, 18: 18,
    19: 11, 20: 12, 21: 13, 22: 14, 23: 15, 24: 16,
    25: 10, 27: 71,
  },
};

/** 额外照明（Additional Settings 第二页，位 59..68） */
export const EXTRA_LIGHT_BITS = [
  { bit: 59, key: 'fireball', labelKey: 'light.fireball' },
  { bit: 60, key: 'beetroot', labelKey: 'light.beetroot' },
  { bit: 61, key: 'star', labelKey: 'light.star' },
  { bit: 62, key: 'piranhafire', labelKey: 'light.piranhafire' },
  { bit: 63, key: 'bullet', labelKey: 'light.bullet' },
  { bit: 64, key: 'hammer', labelKey: 'light.hammer' },
  { bit: 65, key: 'bowserfire', labelKey: 'light.bowserfire' },
  { bit: 66, key: 'guided', labelKey: 'light.guided' },
  { bit: 67, key: 'firebro', labelKey: 'light.firebro' },
  { bit: 68, key: 'lavaglobal', labelKey: 'light.lavaglobal' },
];

export const LIGHT_BITS = 71;

export function lightBitForItem(cat, code) {
  const table = ITEM_LIGHT_BITS[cat];
  if (!table) return 0;
  return table[Number(code)] || 0;
}

/** 归一化为 71 位 0/1 字符串（旧档不足补 0，超长截断；非 0/1 字符按 0 处理） */
export function normalizeLightString(s) {
  let out = '';
  const src = String(s == null ? '' : s);
  for (let i = 0; i < LIGHT_BITS; i++) out += src[i] === '1' ? '1' : '0';
  return out;
}

export function toggleLightBitInString(s, bit) {
  const cur = normalizeLightString(s);
  const idx = Number(bit) - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= LIGHT_BITS) return cur;
  return cur.slice(0, idx) + (cur[idx] === '1' ? '0' : '1') + cur.slice(idx + 1);
}

export function countLitBits(s) {
  return normalizeLightString(s).split('').filter((c) => c === '1').length;
}
