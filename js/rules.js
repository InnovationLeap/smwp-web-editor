/*
 * rules.js —— 放置占位规则与纯数据校验（与界面解耦，便于 Node 单测）
 *
 * 规则依据：GM8 o_edmain.gml 的放置门控（!instance_position(...)）与 self_coto_check.gml。
 */

import { toEditor, isValidPlaceableObject } from './items.js';
import { pipeEditorPos } from './level.js';

/** 物件占用格（编辑器 32px 网格；通道连接按入口编辑位置计算） */
export function itemEditorCell(item) {
  if (!item) return null;
  let ex, ey;
  if (item.cat === 4) { const p = pipeEditorPos(item); ex = p.x; ey = p.y; }
  else [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
  return [Math.floor(ex / 32), Math.floor(ey / 32)];
}

function inSameCell(item, cx, cy) {
  const c = itemEditorCell(item);
  return !!c && c[0] === cx && c[1] === cy;
}

/**
 * 计算在 (cx,cy) 放置 (cat,code) 是否与已有物件冲突；返回 null 或原因 i18n 键。
 * - 敌人：同格只允许一个；多轨探照灯 20 / 金飞龟 39 允许同格多条；不能落在奖励格。
 * - 景物：同格只允许一个；模仿者 42 可叠在非 42 景物上，但同格不能再有另一个 42。
 * - 奖励：同格一个；不能与敌人同格。
 * - 标记：异种可叠放，同 coto 不重复；LEVEL END(17) 独占格。
 * - 通道连接入口唯一由通道向导单独校验；这里不让 cat4 阻挡普通物件。
 */
export function placementConflict(items, cat, code, cx, cy) {
  if (!isValidPlaceableObject(cat, code)) return 'toast.placeInvalid';
  const same = items.filter((it) => inSameCell(it, cx, cy));
  for (const it of same) {
    if (cat === 0) {
      if (it.cat === 3) return 'toast.conflictBonus';
      if (it.cat === 0) {
        const multi = (code === 20 || code === 39) && it.code === code;
        if (!multi) return 'toast.conflictEnemy';
      }
    } else if (cat === 1) {
      if (it.cat === 1) {
        if (code !== 42 || it.code === 42) return 'toast.conflictScenery';
      }
    } else if (cat === 2) {
      if (it.cat === 2) {
        if (code === 17 || it.code === 17) return 'toast.conflictLevelEnd';
        if (it.code === code) return 'toast.conflictMark';
      }
    } else if (cat === 3) {
      if (it.cat === 3) return 'toast.conflictBonus';
      if (it.cat === 0) return 'toast.conflictEnemy';
    }
  }
  return null;
}

/** 景物右键删除判定（GM8 delete_coto_check case 3）：选中的是模仿者只删模仿者；否则可删任意非模仿者景物 */
export function canDeleteScenery(selectedCode, actualCode) {
  return selectedCode === actualCode || (selectedCode !== 42 && actualCode !== 42);
}

/** 标记右键删除判定（GM8 delete_coto_check case 4 + 当前 coto 编号） */
export function canDeleteMark(selectedCode, actualCode) {
  if (selectedCode === actualCode) return true;
  // 实心/封顶工具可跨删对方，并可删半实心（LEDGE 31）
  if ((selectedCode === 18 || selectedCode === 22) && actualCode === 31) return true;
  if ((selectedCode === 18 && actualCode === 22) || (selectedCode === 22 && actualCode === 18)) return true;
  // TYPE A(28) / TYPE B(29) 互删
  if ((selectedCode === 28 && actualCode === 29) || (selectedCode === 29 && actualCode === 28)) return true;
  // 新运输桥 25 可清理旧档桥标记 1–16、21
  if (selectedCode === 25 && ((actualCode >= 1 && actualCode <= 16) || actualCode === 21)) return true;
  return false;
}
