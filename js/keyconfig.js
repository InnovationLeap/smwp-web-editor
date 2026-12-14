/*
 * keyconfig.js —— SET-07 编辑器快捷键配置（可重绑/冲突检测/持久化辅助）
 * GM8 对照：welcome/code.gml 的 KeyConfig 与编辑器 45 键（试玩/God 键不在本项目范围）。
 * 浏览器不可覆盖的键（F5 刷新、Ctrl+L/W/T/N/R… 浏览器保留）在绑定阶段拒绝。
 */

/** 可重绑的编辑器动作（默认值对齐 GM8；浏览器不可覆盖的键见 RESERVED_CODES） */
export const KEY_ACTIONS = [
  { id: 'undo', labelKey: 'key.undo', def: { ctrl: true, shift: false, alt: false, code: 'KeyZ' } },
  { id: 'redo', labelKey: 'key.redo', def: { ctrl: true, shift: false, alt: false, code: 'KeyY' } },
  { id: 'save', labelKey: 'key.save', def: { ctrl: true, shift: false, alt: false, code: 'KeyS' } },
  { id: 'saveAs', labelKey: 'key.saveAs', def: { ctrl: true, shift: true, alt: false, code: 'KeyS' } },
  { id: 'open', labelKey: 'key.open', def: { ctrl: true, shift: false, alt: true, code: 'KeyO' } },
  { id: 'bgmToggle', labelKey: 'key.bgmToggle', def: { ctrl: false, shift: false, alt: false, code: 'F8' } },
  { id: 'autopair', labelKey: 'key.autopair', def: { ctrl: false, shift: false, alt: false, code: 'F12' } },
  { id: 'toggleBackground', labelKey: 'key.toggleBackground', def: { ctrl: false, shift: false, alt: false, code: 'F6' } },
  { id: 'resize', labelKey: 'key.resize', def: { ctrl: false, shift: false, alt: false, code: 'F7' } },
  { id: 'waterLevel', labelKey: 'key.waterLevel', def: { ctrl: false, shift: false, alt: false, code: 'F10' } },
  { id: 'deleteMode', labelKey: 'key.deleteMode', def: { ctrl: false, shift: false, alt: false, code: 'Delete' } },
  { id: 'deleteSelected', labelKey: 'key.deleteSelected', def: { ctrl: false, shift: false, alt: false, code: 'Backspace' } },
  { id: 'accurateMove', labelKey: 'key.accurateMove', def: { ctrl: false, shift: false, alt: false, code: 'KeyZ' } },
  { id: 'dragPick', labelKey: 'key.dragPick', def: { ctrl: false, shift: false, alt: false, code: 'KeyE' } },
  { id: 'submenu', labelKey: 'key.submenu', def: { ctrl: false, shift: false, alt: false, code: 'KeyQ' } },
  { id: 'selectMode', labelKey: 'key.selectMode', def: { ctrl: false, shift: false, alt: false, code: 'KeyU' } },
  { id: 'cycleSelection', labelKey: 'key.cycleSelection', def: { ctrl: false, shift: false, alt: false, code: 'KeyT' } },
  { id: 'copy', labelKey: 'key.copy', def: { ctrl: true, shift: false, alt: false, code: 'KeyC' } },
  { id: 'paste', labelKey: 'key.paste', def: { ctrl: true, shift: false, alt: false, code: 'KeyV' } },
  { id: 'grid', labelKey: 'key.grid', def: { ctrl: false, shift: false, alt: false, code: 'KeyG' } },
  { id: 'cpPrev', labelKey: 'key.cpPrev', def: { ctrl: false, shift: false, alt: false, code: 'PageUp' } },
  { id: 'cpNext', labelKey: 'key.cpNext', def: { ctrl: false, shift: false, alt: false, code: 'PageDown' } },
];

/** 浏览器/编辑器固定保留键：不接受绑定（F5 刷新、Escape/空格/方向键固定、Ctrl+W/T/N/R/L/P/H/J/F/D 浏览器保留） */
export const RESERVED_BROWSER_CTRL = ['KeyW', 'KeyT', 'KeyN', 'KeyR', 'KeyL', 'KeyO', 'KeyP', 'KeyH', 'KeyJ', 'KeyF', 'KeyD'];
export const RESERVED_PLAIN_CODES = ['F5', 'Escape', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'];

export function makeBinding(def) {
  return { ctrl: !!def.ctrl, shift: !!def.shift, alt: !!def.alt, code: String(def.code || '') };
}

export function makeDefaultBindings() {
  const out = {};
  for (const a of KEY_ACTIONS) out[a.id] = makeBinding(a.def);
  return out;
}

export function bindingEquals(a, b) {
  return !!a && !!b && !!a.ctrl === !!b.ctrl && !!a.shift === !!b.shift && !!a.alt === !!b.alt && a.code === b.code;
}

export function eventToBinding(e) {
  return {
    ctrl: !!(e.ctrlKey || e.metaKey),
    shift: !!e.shiftKey,
    alt: !!e.altKey,
    code: String(e.code || ''),
  };
}

export function codeToLabel(code, key) {
  const c = String(code || '');
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit[0-9]$/.test(c)) return c.slice(5);
  if (/^F[0-9]{1,2}$/.test(c)) return c;
  const map = {
    Delete: 'Delete', Backspace: 'Backspace', PageUp: 'PgUp', PageDown: 'PgDn',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Space: 'Space', Escape: 'Esc', Enter: 'Enter', Tab: 'Tab', Home: 'Home', End: 'End',
  };
  if (map[c]) return map[c];
  if (key) return String(key).length === 1 ? String(key).toUpperCase() : String(key);
  return c || '?';
}

export function bindingLabel(b) {
  if (!b) return '—';
  const parts = [];
  if (b.ctrl) parts.push('Ctrl');
  if (b.alt) parts.push('Alt');
  if (b.shift) parts.push('Shift');
  parts.push(codeToLabel(b.code));
  return parts.join('+');
}

/** 返回冲突动作 id；无冲突返回 null */
export function findBindingConflict(bindings, actionId, binding, actions = KEY_ACTIONS) {
  for (const a of actions) {
    if (a.id === actionId) continue;
    if (bindingEquals(bindings[a.id], binding)) return a.id;
  }
  return null;
}

/** 浏览器/固定保留键判定；返回原因 key 或空字符串 */
export function reservedReason(binding) {
  if (!binding) return '';
  if (!binding.ctrl && !binding.alt && !binding.shift && binding.code === 'F5') return 'key.reservedF5';
  if (!binding.ctrl && !binding.alt && !binding.shift && RESERVED_PLAIN_CODES.includes(binding.code)) return 'key.reservedFixed';
  if (binding.ctrl && !binding.alt && !binding.shift && RESERVED_BROWSER_CTRL.includes(binding.code)) return 'key.reservedBrowser';
  return '';
}

/** 读取 localStorage 覆盖值并与默认值合并；无效项忽略 */
export function normalizeBindings(raw) {
  const out = makeDefaultBindings();
  if (!raw || typeof raw !== 'object') return out;
  for (const a of KEY_ACTIONS) {
    const v = raw[a.id];
    if (!v || typeof v !== 'object') continue;
    if (typeof v.code !== 'string' || !v.code) continue;
    out[a.id] = { ctrl: !!v.ctrl, shift: !!v.shift, alt: !!v.alt, code: v.code };
  }
  return out;
}

/** 列出重复绑定（用于加载后提示），返回 [{code, actions:[id...]}] */
export function listBindingConflicts(bindings) {
  const map = new Map();
  for (const a of KEY_ACTIONS) {
    const b = bindings[a.id];
    if (!b) continue;
    const k = bindingLabel(b);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(a.id);
  }
  return [...map.entries()].filter(([, ids]) => ids.length > 1).map(([label, actions]) => ({ label, actions }));
}
