import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  Level, decodeCoord, encodeCoord, decodeBlockPair, encodeBlock,
  decodeLevelFile, encodeLevelFile, validateLevel, formatIssue, CURRENT_VERSION,
  blankLevelText, resizeLevel, isValidCoordValue, COORD_MIN, COORD_MAX,
  encodeItemLine, parseItemLine, pipeEditorPos, pipeStoredY, sortedPassages,
} from '../js/level.js';
import { readExtra, writeExtra, extraFields, toEditor, toStored, paletteCodes, palettePages, paletteSlots, paletteBlockSlots, paletteIconScale, PALETTE_ICON_REFERENCE, iconFor, isValidPlaceableObject, isValidObjectPlacement, storageLimitGuideLines, shouldShowImitatorToggle, setObjectOffsetCorrection, isObjectOffsetCorrected, editorWysiwygShift, isWysiwygGridSnapItem, placementEditorPos } from '../js/items.js';
import { addHistoryEntry, listHistory, pruneHistory, clearHistory, DEFAULT_HISTORY_LIMIT, MAX_HISTORY_LIMIT } from '../js/history.js';
import { FILL_MAX_CELLS, normalizeFillRect, floodFillCells, shouldShowFillTools } from '../js/fill.js';
import { ERASER_MODES, normalizeEraserMode, eraserModeForTool, eraserMatchesItem } from '../js/eraser.js';
import { placementConflict, canDeleteScenery, canDeleteMark } from '../js/rules.js';
import { orderCustomMusicFiles, parseListConfig, isAudioFileName } from '../js/music.js';
import { shouldCommitTouchIntent, isFineTouchPlacement, touchLoupeWorldSize } from '../js/touch.js';
import { RECENT_LIMIT, recentEntryKey, normalizeRecentState, recordRecentUsage, toggleRecentPin, recentEntryMatchesTool } from '../js/recent.js';
import { orbitFromCells, jumpHeightFromCells, wrapSpinSpeed, clampStepValue, WIZARD_STEP_OPTIONS, normalizeWizardStep, firstStepMultiple, quantizeStepValue, stepRangeValue, petalRadiusAt } from '../js/stepwizard.js';
import { detectMobilePlatform } from '../js/platform.js';
import { statusModeState } from '../js/status.js';
import { AUTOPAIR_GROUPS, AUTOPAIR_CHECKS, autopairCheckFor, autopairChoiceValid, autopairPlan } from '../js/autopair.js';
import { lightBitForItem, normalizeLightString, toggleLightBitInString, countLitBits, EXTRA_LIGHT_BITS } from '../js/lighting.js';
import { easeInOutCubic, interpolateCubic, snapZoomScale } from '../js/camera.js';
import {
  KEY_ACTIONS, makeDefaultBindings, eventToBinding, bindingLabel, findBindingConflict,
  reservedReason, normalizeBindings, listBindingConflicts,
} from '../js/keyconfig.js';

const HERE = import.meta.dirname;
const FIXTURES = path.join(HERE, 'fixtures');
const REAL_DIR = path.join(FIXTURES, 'real');

test('Base62 坐标编解码互逆', () => {
  for (const n of [0, 1, 31, 999, 1000, 9999, 10000, 12345, 36000, 61999]) {
    const enc = encodeCoord(n);
    assert.equal(enc.length, 4, `encodeCoord(${n}) 长度`);
    assert.equal(decodeCoord(enc), n, `${n} -> ${enc}`);
  }
  for (const n of [-1, -32, -999]) {
    assert.equal(decodeCoord(encodeCoord(n)), n);
  }
});

test('方块 2 字符编解码互逆', () => {
  for (const id of [0, 1, 9, 10, 99, 100, 105, 210, 425]) {
    const pair = encodeBlock(id);
    assert.equal(pair.length, 2);
    assert.equal(decodeBlockPair(pair), id, `${id} -> ${pair}`);
  }
});

test('纯文本关卡解析 → 序列化字节级一致', async () => {
  const file = path.join(FIXTURES, 'plain.smwl');
  const bytes = new Uint8Array(fs.readFileSync(file));
  const { text } = await decodeLevelFile(bytes, file);
  const level = Level.parse(text, file);
  assert.equal(level.width, 640);
  assert.equal(level.height, 480);
  assert.equal(level.serialize(), text);
});

test('gzip 关卡解析 → 序列化字节级一致', async () => {
  const file = path.join(FIXTURES, 'gzip.smwl');
  const bytes = new Uint8Array(fs.readFileSync(file));
  const { text, gzipped } = await decodeLevelFile(bytes, file);
  assert.equal(gzipped, true);
  const level = Level.parse(text, file);
  assert.equal(level.serialize(), text);
});

test('真实关卡（若存在）全部 round-trip', async () => {
  if (!fs.existsSync(REAL_DIR)) return;
  const files = fs.readdirSync(REAL_DIR).filter((n) => /\.(smwl|mfl)$/i.test(n)).slice(0, 30);
  assert.ok(files.length > 0, '样本目录应有 .smwl');
  for (const name of files) {
    const file = path.join(REAL_DIR, name);
    const bytes = new Uint8Array(fs.readFileSync(file));
    const { text } = await decodeLevelFile(bytes, file);
    const level = Level.parse(text, file);
    assert.equal(level.serialize(), text, name);
  }
});

test('修改方块 / 添加物件后能重新解析', async () => {
  const file = path.join(FIXTURES, 'plain.smwl');
  const { text } = await decodeLevelFile(new Uint8Array(fs.readFileSync(file)), file);
  const level = Level.parse(text, file);

  level.setCell(5, 5, 105);
  level.setCell(6, 5, 210);
  const item = level.addItem({ cat: 0, code: 1, x: 320, y: 128, extra: '', raw: '', dirty: true });
  level.setSetting('version', CURRENT_VERSION);

  const out = level.serialize();
  const again = Level.parse(out, 'edited.smwl');
  assert.equal(again.cell(5, 5), 105);
  assert.equal(again.cell(6, 5), 210);
  const found = again.items.find((it) => it.cat === 0 && it.code === 1 && it.x === 320 && it.y === 128);
  assert.ok(found, '新增物件应能重新解析');
  assert.equal(again.serialize(), out);
  // 未修改的部分保持原样
  assert.ok(out.includes('BlocksDataStart'));
  assert.equal(item.cat, 0);
});

test('物件坐标补正与参数读写', () => {
  // 板栗仔：编辑器 (320,128) -> 存档 (336,144)
  assert.deepEqual(toStored(0, 1, 320, 128), [336, 144]);
  assert.deepEqual(toEditor(0, 1, 336, 144), [320, 128]);
  // 起始点 219
  assert.deepEqual(toStored(2, 19, 320, 128), [336, 160]);
  // 信息砖文本
  assert.equal(writeExtra(2, 26, { text: '你好' }, ''), '你好');
  assert.deepEqual(readExtra(2, 26, '你好'), { text: '你好' });
  // 跳乌龟高度
  assert.equal(writeExtra(0, 35, { jumph: 96 }, ''), '096');
  assert.deepEqual(readExtra(0, 35, '096'), { jumph: 96 });
  // 强制卷轴元件：滚屏速度 + 半开放式
  assert.equal(writeExtra(2, 23, { speed: 250, halfOpen: 1 }, ''), '2501');
  assert.deepEqual(readExtra(2, 23, '2501'), { speed: 250, halfOpen: 1 });
  // 镜头控制元件：区域右下角坐标
  assert.deepEqual(readExtra(2, 34, '31680960'), { camEndX: 3168, camEndY: 960 });
  // 场景控制元件：BGM/BGP/水位/天气
  assert.deepEqual(readExtra(2, 33, '10000000006400000000'), {
    bgmChange: 1, bgmId: 0, bgpChange: 0, bgpId: 0, linked: 0, waterHeight: 64,
    weatherChange: 0, rainy: 0, fallingstars: 0, snowy: 0, thunder: 0, windy: 0, darkness: 0, brightness: 0,
  });
});

test('编辑器坐标补正表与 GM82 Load/Save 脚本逐项一致（含石盾 023）', () => {
  // 逐项来源：Load_Script_Masta.gml / Save_Script_Enemy.gml / Save_Script_Rest.gml 的 objectoffset=0 分支
  const enemy = {
    1: [16, 16], 31: [16, 16], 32: [16, 16],
    2: [14, 14], 3: [14, 14], 34: [14, 14], 38: [14, 14],
    4: [15, 17], 33: [15, 17], 35: [15, 17],
    5: [17, 15], 25: [17, 18],
    10: [15, 8], 48: [15, 8],
    12: [16, 17], 13: [16, 17], 14: [16, 17], 15: [16, 17],
    19: [17, 10], 27: [17, 10],
    21: [14, 0],
    6: [16, 0], 8: [16, 0], 9: [16, 0], 23: [16, 0], 44: [16, 0], 45: [16, 0], 46: [16, 0], 47: [16, 0],
    7: [16, -1],
  };
  const scenery = { 19: [-1, 0], 20: [-1, 0], 21: [-1, 0] };
  const mark = { 17: [-32, 0], 19: [16, 32] };
  const cases = [];
  for (let code = 1; code <= 49; code++) cases.push([0, code, enemy[code] || [0, 0]]);
  for (let code = 1; code <= 46; code++) cases.push([1, code, scenery[code] || [0, 0]]);
  for (let code = 1; code <= 34; code++) cases.push([2, code, mark[code] || [0, 0]]);
  for (const [cat, code, [dx, dy]] of cases) {
    assert.deepEqual(toEditor(cat, code, 1000, 1000), [1000 - dx, 1000 - dy], `补正 ${cat}-${code}`);
    assert.deepEqual(toStored(cat, code, 1000 - dx, 1000 - dy), [1000, 1000], `回写 ${cat}-${code}`);
    const [sx, sy] = toStored(cat, code, 640, 320);
    assert.deepEqual(toEditor(cat, code, sx, sy), [640, 320], `网格往返 ${cat}-${code}`);
    assert.ok(isValidObjectPlacement(cat, code, 640, 320), `落点 ${cat}-${code}`);
  }
  // 石盾 023：补正 [16,0]；编辑器格 (10,5) -> 存档 (336,160)
  assert.deepEqual(toStored(0, 23, 320, 160), [336, 160]);
  assert.deepEqual(toEditor(0, 23, 336, 160), [320, 160]);
});

test('ObjOffset=YES 的编辑器绘制位移仅作用于倒向食人花 7/9/45/47', () => {
  assert.deepEqual(editorWysiwygShift(0, 7), [0, 18]);
  for (const code of [9, 45, 47]) assert.deepEqual(editorWysiwygShift(0, code), [0, 19]);
  for (const [cat, code] of [[0, 23], [0, 1], [0, 6], [0, 43], [0, 49], [1, 23], [2, 17], [3, 1]]) {
    assert.deepEqual(editorWysiwygShift(cat, code), [0, 0], `${cat}-${code}`);
  }
});

test('ObjOffset=YES 摆放：6/7/8/9/23/44/45/46/47 按鼠标半格吸附到网格线（GM82 o_edmain）', () => {
  const snapCodes = [6, 7, 8, 9, 23, 44, 45, 46, 47];
  const cx = 5;
  const cy = 4;
  for (const code of snapCodes) {
    assert.equal(isWysiwygGridSnapItem(0, code), true);
    for (const local of [0, 1, 7, 15, 15.5]) {
      assert.deepEqual(placementEditorPos(0, code, cx, cy, cx * 32 + local, true), [cx * 32 - 16, cy * 32], `左半 ${code} ${local}`);
    }
    for (const local of [16, 17, 24, 31, 31.5]) {
      assert.deepEqual(placementEditorPos(0, code, cx, cy, cx * 32 + local, true), [cx * 32 + 16, cy * 32], `右半 ${code} ${local}`);
    }
    // 与 GM82 原始公式 floor((mouse_x-16)/32)*32+16 逐点一致
    for (let local = 0; local < 32; local += 0.5) {
      const mouseX = cx * 32 + local;
      const gmX = Math.floor((mouseX - 16) / 32) * 32 + 16;
      const [ex] = placementEditorPos(0, code, cx, cy, mouseX, true);
      assert.equal(ex, gmX, `${code} local ${local}`);
    }
    // 存档 x 落在 32px 网格线上；编辑器坐标仍是可稳定重开的
    const [exRight] = placementEditorPos(0, code, cx, cy, cx * 32 + 20, true);
    const [sx] = toStored(0, code, exRight, cy * 32);
    assert.equal(((sx % 32) + 32) % 32, 0, `${code} 存档 x 在网格线`);
    assert.deepEqual(toEditor(0, code, sx, toStored(0, code, exRight, cy * 32)[1]), [exRight, cy * 32], `${code} 重开不变`);
    // 左半格点击时落到相邻左侧格的占用（与 GM82 instance x=32c-16 一致）
    const [exLeft] = placementEditorPos(0, code, cx, cy, cx * 32 + 3, true);
    assert.equal(Math.floor(exLeft / 32), cx - 1, `${code} 左半落格`);
  }
  // 石盾 023：右半格点击格 (5,4) -> 编辑器 (176,128) -> 存档 (192,128)
  assert.deepEqual(toStored(0, 23, ...placementEditorPos(0, 23, cx, cy, cx * 32 + 20, true)), [192, 128]);
  // ObjOffset=NO 不吸附；其他编号/类别不吸附；缺鼠标 x 时取右边界
  for (const code of [...snapCodes, 1, 17, 43, 49]) {
    assert.deepEqual(placementEditorPos(0, code, cx, cy, cx * 32 + 20, false), [cx * 32, cy * 32], `${code} 关闭补正`);
  }
  for (const code of [1, 3, 17, 20, 22, 35, 37, 39, 43, 49]) {
    assert.equal(isWysiwygGridSnapItem(0, code), false);
    assert.deepEqual(placementEditorPos(0, code, cx, cy, cx * 32 + 20, true), [cx * 32, cy * 32], `${code} 不吸附`);
    assert.deepEqual(placementEditorPos(0, code, cx, cy, cx * 32 + 2, true), [cx * 32, cy * 32], `${code} 不吸附(左)`);
  }
  assert.equal(isWysiwygGridSnapItem(1, 23), false);
  assert.equal(isWysiwygGridSnapItem(2, 23), false);
  assert.deepEqual(placementEditorPos(0, 23, cx, cy, undefined, true), [cx * 32 + 16, cy * 32]);
  // 强制卷轴 23（标记）：GM82 o_edmain.gml 1707–1724 无论 ObjOffset 开关都按鼠标半格吸附
  for (const on of [true, false]) {
    for (const local of [0, 7, 15.5]) {
      assert.deepEqual(placementEditorPos(2, 23, cx, cy, cx * 32 + local, on), [cx * 32 - 16, cy * 32], `卷轴左半 ${on} ${local}`);
    }
    for (const local of [16, 20, 31.5]) {
      assert.deepEqual(placementEditorPos(2, 23, cx, cy, cx * 32 + local, on), [cx * 32 + 16, cy * 32], `卷轴右半 ${on} ${local}`);
    }
    for (let local = 0; local < 32; local += 0.5) {
      const mouseX = cx * 32 + local;
      const gmX = Math.floor((mouseX - 16) / 32) * 32 + 16;
      const [ex] = placementEditorPos(2, 23, cx, cy, mouseX, on);
      assert.equal(ex, gmX, `卷轴 local ${local} objOffset=${on}`);
    }
  }
  assert.deepEqual(placementEditorPos(2, 23, cx, cy, undefined, true), [cx * 32 + 16, cy * 32]);
});

test('关卡体检能发现缺起始点', async () => {
  const file = path.join(FIXTURES, 'plain.smwl');
  const { text } = await decodeLevelFile(new Uint8Array(fs.readFileSync(file)), file);
  const level = Level.parse(text, file);
  const result = validateLevel(level);
  assert.ok(result.warns.some((m) => m.key === 'check.noStart' || m.key === 'check.noExit'));
});

test('同点位但参数不同的物件不算重复重叠', () => {
  const lv = new Level();
  lv.header.width = 640;
  lv.header.height = 480;
  lv.grid = [[]];
  lv.gridWidth = 0;
  lv.gridHeight = 1;
  const mk = (extra) => ({ cat: 0, code: 20, x: 100, y: 100, extra });
  lv.items = [mk('032090001'), mk('064090001')];
  assert.ok(!validateLevel(lv).warns.some((w) => w.key === 'check.overlap'));
  lv.items.push(mk('032090001'));
  const overlap = validateLevel(lv).warns.find((w) => w.key === 'check.overlap');
  assert.ok(overlap);
  assert.equal(overlap.vars.n, 2);
});

test('gzip 写回可直接再读', async () => {
  const file = path.join(FIXTURES, 'plain.smwl');
  const { text } = await decodeLevelFile(new Uint8Array(fs.readFileSync(file)), file);
  const gz = await encodeLevelFile(text, { compress: true });
  const back = await decodeLevelFile(gz, 'x.smwl');
  assert.equal(back.gzipped, true);
  assert.equal(back.text, text);
});

test('GB2312 旧档按 GB18030 读取，保存统一写 UTF-8', async () => {
  // 旧版（<=1712）用 GB2312 写关卡名/作者：中文关卡 = d6d0 cec4 b9d8 bfa8，作者测试 = d7f7 d5df b2e2 cad4
  const gbName = Buffer.from('d6d0cec4b9d8bfa8', 'hex');
  const gbAuthor = Buffer.from('d7f7d5dfb2e2cad4', 'hex');
  const lines = blankLevelText(640, 480).split('\r\n');
  lines[2] = '@@NAME@@';
  lines[3] = '@@AUTHOR@@';
  lines[lines.indexOf('version=' + CURRENT_VERSION)] = 'version=1712';
  const parts = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i];
    if (line === '@@NAME@@') parts.push(gbName);
    else if (line === '@@AUTHOR@@') parts.push(gbAuthor);
    else parts.push(Buffer.from(line, 'ascii'));
    parts.push(Buffer.from('\r\n', 'ascii'));
  }
  const gbBytes = new Uint8Array(Buffer.concat(parts));

  // 读取：UTF-8 解码失败后回落 GB18030（兼容 GB2312/GBK）
  const opened = await decodeLevelFile(gbBytes, 'old.smwl');
  assert.equal(opened.encoding, 'gb18030');
  assert.equal(opened.gzipped, false);
  const level = Level.parse(opened.text, 'old.smwl');
  assert.equal(level.header.name, '中文关卡');
  assert.equal(level.header.author, '作者测试');
  assert.equal(level.settings.get('version').value, '1712');
  assert.equal(level.serialize(), opened.text, '未修改的旧档文本原样回写');

  // 保存：无论原文编码如何，写出字节一律是 UTF-8
  const outText = level.serialize();
  const outBytes = await encodeLevelFile(outText, { compress: false });
  assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(outBytes), outText);
  assert.ok(Buffer.from(outBytes).includes(Buffer.from(new TextEncoder().encode('中文关卡'))));
  assert.ok(!Buffer.from(outBytes).includes(gbName), '保存结果不应再含 GB2312 字节');
  const reopened = await decodeLevelFile(outBytes, 'old.smwl');
  assert.equal(reopened.encoding, 'utf-8');
  assert.equal(reopened.text, outText);

  // gzip 包装的 GB2312 旧档同样先解码再以 UTF-8 写回
  const { gzipSync, gunzipSync } = await import('node:zlib');
  const gbGz = new Uint8Array(gzipSync(gbBytes));
  const openedGz = await decodeLevelFile(gbGz, 'old.smwl');
  assert.equal(openedGz.encoding, 'gb18030');
  assert.equal(openedGz.gzipped, true);
  const savedGz = await encodeLevelFile(Level.parse(openedGz.text, 'old.smwl').serialize(), { compress: true });
  assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(gunzipSync(savedGz)), opened.text);

  // 修改中文关卡名后保存仍是 UTF-8
  level.setHeader('name', '新关卡');
  const editedBytes = await encodeLevelFile(level.serialize(), { compress: false });
  assert.ok(Buffer.from(editedBytes).includes(Buffer.from(new TextEncoder().encode('新关卡'))));
  assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(editedBytes), level.serialize());
});

test('全景图特殊素材清单包含 GM82 精灵库', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'js', 'manifest.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(src, sandbox);
  const banks = sandbox.window.SMWP_MANIFEST.banks;
  const required = [
    's_block85', 's_waterlittle', 's_fish1', 's_troopagold', 's_roto', 's_troopagoldfly', 's_fishlabel', 's_swimfishbegin', 's_swimfishend',
    's_flyfishbegin', 's_flyfishend', 's_spike', 's_mfc', 's_troopashell', 's_trooparedshell',
    's_troopablueshell', 's_troopashellgold', 's_buzzyshell', 's_spinyshell',
    's_enemiesblock2', 's_enemiesblock3', 's_entrancedir', 's_platforms', 's_platformlabels',
    's_water', 's_biglava',
  ];
  for (const bank of required) assert.ok(banks[bank] && banks[bank].frames > 0, `缺少 ${bank}`);
  // 水管方向箭头：GM82 sprite origin 为 (-32,15)，绘制在 64x64 标记中心 (x+32,y+32) 并旋转
  assert.equal(banks.s_entrancedir.origin[0], -32);
  assert.equal(banks.s_entrancedir.origin[1], 15);
  // 水位预览：GM82 的 s_water（由 s_woda 改名而来）与熔岩 s_biglava，origin 均为 (0,0)
  assert.equal(banks.s_water.frames, 5);
  assert.equal(banks.s_water.available, 5);
  assert.equal(banks.s_water.origin[0], 0);
  assert.equal(banks.s_water.origin[1], 0);
  assert.equal(banks.s_biglava.frames, 7);
  assert.equal(banks.s_biglava.available, 7);
  assert.equal(banks.s_biglava.origin[0], 0);
  assert.equal(banks.s_biglava.origin[1], 0);
});

test('FIX-01 新建关卡 lightobject 为 71 位', () => {
  const text = blankLevelText();
  const lv = Level.parse(text, 'new.smwl');
  const light = lv.settings.get('lightobject').value;
  assert.equal(light.length, 71);
  assert.equal(light, '0'.repeat(71));
  assert.equal(Level.parse(lv.serialize()).settings.get('lightobject').value.length, 71);
  assert.equal(lv.width, 3200);
  assert.equal(lv.height, 480);
  assert.equal(lv.gridWidth, 101);
  assert.equal(lv.gridHeight, 16);
});

test('FIX-11 round-trip 边界：BOM、非规范头部数字、未改网格行、缺 BlocksDataStart、18 字符 cat4', async () => {
  const bom = '\ufeff';
  const grid = '1a00';
  const text = bom + [
    '0640', '0480', 'Name', '', '0600', '5.0', '5', '800', '0', '1',
    'BlocksDataStart',
    grid,
    'BlocksEnd',
    'version=1713',
    '4' + '0000' + '0000' + '0000' + '0000' + '0',
  ].join('\r\n') + '\r\n';
  const lv = Level.parse(text, 'edge.smwl');
  assert.equal(lv.bom, true);
  assert.equal(lv.width, 640);
  assert.equal(lv.gridWidth, 2);
  assert.equal(lv.grid[0][0], 46);
  assert.equal(lv.items.length, 1);
  assert.equal(lv.items[0].cat, 4);
  assert.equal(lv.serialize(), text);
  // 未修改网格行即使包含非规范 Base62 对也原样保留；改该行后才规范化重编码
  lv.setCell(0, 0, 47);
  assert.ok(lv.serialize().includes('\r\n4700\r\n'));
  assert.ok(!lv.serialize().includes('\r\n1a00\r\n'));
  // BOM 编码为 UTF-8 字节后仍保留
  const bytes = await encodeLevelFile(text, { compress: false });
  assert.deepEqual(Array.from(bytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
  const back = await decodeLevelFile(bytes, 'edge.smwl');
  assert.equal(back.text, text);

  // 缺失 BlocksDataStart 的旧档不再凭空补出块区
  const noBlocks = ['640', '480', 'Old', '', '600', '5', '5', '800', '0', '1', 'version=1713'].join('\n') + '\n';
  const old = Level.parse(noBlocks, 'old.smwl');
  assert.equal(old.hasBlocksStart, false);
  assert.equal(old.serialize(), noBlocks);
});

test('FIX-03/EDIT-16 resizeLevel 迁移方块/物件/区域/水位并可撤销', async () => {
  const file = path.join(FIXTURES, 'plain.smwl');
  const { text } = await decodeLevelFile(new Uint8Array(fs.readFileSync(file)), file);
  const lv = Level.parse(text, file);
  lv.setCell(5, 5, 105);
  lv.setCell(6, 5, 210);
  lv.setHeader('waterLevel', 800);
  lv.setSetting('auto', 1);
  lv.setSetting('T1', 100);
  lv.setSetting('T2', 200);
  lv.addItem({ cat: 0, code: 40, x: 100, y: 200, extra: encodeCoord(320) + encodeCoord(100) + '0', raw: '', dirty: true });
  lv.addItem({
    cat: 2, code: 32, x: 96, y: 64,
    extra: writeExtra(2, 32, { target: 100, velocity: 1, type: 2, areaEndX: 320, areaEndY: 480 }, ''),
    raw: '', dirty: true,
  });
  lv.addItem({
    cat: 2, code: 33, x: 128, y: 64,
    extra: writeExtra(2, 33, {
      bgmChange: 0, bgmId: 0, bgpChange: 0, bgpId: 0, linked: 0, waterHeight: 100,
      weatherChange: 0, rainy: 0, fallingstars: 0, snowy: 0, thunder: 0, windy: 0, darkness: 0, brightness: 0,
    }, ''),
    raw: '', dirty: true,
  });
  lv.addItem({ cat: 2, code: 34, x: 160, y: 96, extra: encodeCoord(700) + encodeCoord(500), raw: '', dirty: true });
  lv.addItem({ cat: 4, code: null, x: 64, y: 96, exitX: 640, exitY: 320, dirIn: 1, dirOut: 3, extra: '', raw: '', dirty: true });
  const beforeText = lv.serialize();
  const before = lv.snapshot();
  const fish = lv.items.find((it) => it.cat === 0 && it.code === 40);
  const fluid = lv.items.find((it) => it.cat === 2 && it.code === 32);
  const scene = lv.items.find((it) => it.cat === 2 && it.code === 33);
  const camera = lv.items.find((it) => it.cat === 2 && it.code === 34);
  const passage = lv.items.find((it) => it.cat === 4);

  const res = resizeLevel(lv, { widthTiles: 30, heightTiles: 20, shiftX: 2, shiftY: 1 });
  assert.deepEqual(res.warnings, []);
  assert.equal(lv.width, 960);
  assert.equal(lv.height, 640);
  assert.equal(lv.gridWidth, 31);
  assert.equal(lv.gridHeight, 21);
  assert.equal(lv.cell(7, 6), 105);
  assert.equal(lv.cell(8, 6), 210);
  assert.equal(fish.x, 164);
  assert.equal(fish.y, 232);
  assert.deepEqual(readExtra(0, 40, fish.extra), { tailX: 384, tailY: 132, swimType: 0 });
  assert.deepEqual(readExtra(2, 32, fluid.extra), { target: 132, velocity: 1, type: 2, areaEndX: 384, areaEndY: 512 });
  assert.equal(readExtra(2, 33, scene.extra).waterHeight, 132);
  assert.deepEqual(readExtra(2, 34, camera.extra), { camEndX: 764, camEndY: 532 });
  assert.equal(passage.x, 128);
  assert.equal(passage.y, 128);
  assert.equal(passage.exitX, 704);
  assert.equal(passage.exitY, 352);
  assert.equal(lv.header.waterLevel, 832);
  assert.equal(lv.getSetting('T1'), 132);
  assert.equal(lv.getSetting('T2'), 232);

  // 撤销快照完整恢复（包括方块与原始网格文本）
  lv.restore(before);
  assert.equal(lv.serialize(), beforeText);
  assert.equal(lv.width, 640);
  assert.equal(lv.height, 480);
  assert.equal(lv.cell(5, 5), 105);
  assert.equal(lv.cell(6, 5), 210);
});

test('EDIT-16 缩小越界给出警告；欠到最小尺寸时夹取；原始快照可恢复被裁方块', async () => {
  const lv = Level.parse(blankLevelText(960, 640), 'big.smwl');
  // 在旧边界处放一个方块，缩小到 20x15 tiles 后应被裁剪，但快照能撤销恢复
  lv.setCell(21, 16, 88);
  const snap = lv.snapshot();
  const res = resizeLevel(lv, { widthTiles: 20, heightTiles: 15, shiftX: 0, shiftY: 0 });
  assert.ok(res.warnings.includes('resize.warnOutside'));
  assert.equal(lv.width, 640);
  assert.equal(lv.height, 480);
  assert.equal(lv.gridWidth, 21);
  assert.equal(lv.gridHeight, 16);
  assert.equal(lv.cell(21, 16), 0);
  lv.restore(snap);
  assert.equal(lv.cell(21, 16), 88);

  const clamped = resizeLevel(lv, { widthTiles: 1, heightTiles: 1, shiftX: 0, shiftY: 0 });
  assert.equal(clamped.widthTiles, 20);
  assert.equal(clamped.heightTiles, 15);
  assert.ok(clamped.warnings.includes('resize.warnClamped'));
});

test('FIX-03 负数/非法宽高不抛错且不破坏状态', () => {
  const lv = Level.parse(blankLevelText(), 'new.smwl');
  const beforeText = lv.serialize();
  const before = lv.snapshot();
  assert.equal(lv.setHeader('width', -1), false);
  assert.equal(lv.setHeader('height', NaN), false);
  assert.equal(lv.width, 3200);
  assert.equal(lv.height, 480);
  assert.equal(lv.gridWidth, 101);
  assert.equal(lv.gridHeight, 16);
  assert.equal(lv.serialize(), beforeText);
  assert.equal(lv.setHeader('width', 0), true);
  assert.equal(lv.width, 0);
  assert.equal(lv.gridWidth, 1);
  assert.ok(Array.isArray(lv.grid[0]));
});

test('FIX-04 设置项快照撤销/重做保真，缺失项撤销后删除', async () => {
  const file = path.join(FIXTURES, 'plain.smwl');
  const { text } = await decodeLevelFile(new Uint8Array(fs.readFileSync(file)), file);
  const lv = Level.parse(text, file);
  const s0 = lv.captureSetting('version');
  lv.setSetting('version', 1715);
  const s1 = lv.captureSetting('version');
  lv.setSetting('version', 1720);
  const s2 = lv.captureSetting('version');
  lv.restoreSetting(s0);
  assert.equal(lv.settings.get('version').value, '1713');
  assert.equal(lv.settings.get('version').dirty, false);
  assert.ok(lv.serialize().includes('version=1713'));
  lv.restoreSetting(s2);
  assert.equal(lv.settings.get('version').value, 1720);
  lv.restoreSetting(s1);
  assert.equal(lv.settings.get('version').value, 1715);
  assert.ok(lv.serialize().includes('version=1715'));

  const missing = lv.captureSetting('newKeyForTest');
  assert.equal(missing.exists, false);
  lv.setSetting('newKeyForTest', 1);
  assert.equal(lv.settings.has('newKeyForTest'), true);
  lv.restoreSetting(missing);
  assert.equal(lv.settings.has('newKeyForTest'), false);
  assert.ok(!lv.tail.some((e) => e.kind === 'setting' && e.setting.key === 'newKeyForTest'));
  assert.ok(!lv.serialize().includes('newKeyForTest'));
});

test('FIX-05 坐标范围校验边界', () => {
  assert.equal(COORD_MIN, -999);
  assert.equal(COORD_MAX, 61999);
  for (const v of [-999, 0, 31, 61999]) assert.equal(isValidCoordValue(v), true, String(v));
  for (const v of [-1000, 62000, 1.5, NaN, Infinity]) assert.equal(isValidCoordValue(v), false, String(v));
  assert.equal(decodeCoord(encodeCoord(62000)), 61999);
  assert.equal(decodeCoord(encodeCoord(-1000)), -999);
});

test('FIX-06 setCell 拒绝负坐标并同步网格尺寸，FIX-02/FIX-07 面板与放置校验', async () => {
  const file = path.join(FIXTURES, 'plain.smwl');
  const { text } = await decodeLevelFile(new Uint8Array(fs.readFileSync(file)), file);
  const lv = Level.parse(text, file);
  assert.equal(lv.setCell(1, -1, 9), false);
  assert.equal(lv.setCell(-1, 1, 9), false);
  const oldRows = lv.gridHeight;
  assert.equal(lv.setCell(25, oldRows + 4, 9), true);
  assert.equal(lv.gridHeight, oldRows + 5);
  assert.equal(lv.gridWidth, 26);
  const re = Level.parse(lv.serialize(), 're.smwl');
  assert.equal(re.cell(25, oldRows + 4), 9);
  assert.equal(re.gridHeight, oldRows + 5);
  assert.equal(re.gridWidth, 26);

  assert.deepEqual(paletteCodes(2), [17, 18, 19, 20, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34]);
  assert.ok(!paletteCodes(2).includes(21));
  assert.ok(!paletteCodes(2).includes(1));
  assert.equal(isValidPlaceableObject(4, null), false);
  assert.equal(isValidPlaceableObject(4, undefined), false);
  assert.equal(isValidPlaceableObject(0, NaN), false);
  assert.equal(isValidPlaceableObject(2, 34), true);
  assert.equal(isValidPlaceableObject(2, 17), true);
  assert.equal(isValidPlaceableObject(2, 21), false);
  assert.equal(isValidPlaceableObject(2, 5), false);
  assert.equal(isValidPlaceableObject(2, 200), false);
  assert.equal(isValidPlaceableObject(0, 1), true);
});

test('方块边界：房间内才可摆放；边界列/行仅作为存储保留区，物件仍可越界', () => {
  const lv = Level.parse(blankLevelText(), 'bounds.smwl');
  assert.equal(lv.width, 3200);
  assert.equal(lv.height, 480);
  assert.equal(lv.cellsX, 101); // GM 网格含 +1 边界列
  assert.equal(lv.cellsY, 16);  // GM 网格含 +1 边界行
  assert.equal(lv.blockCols, 100);
  assert.equal(lv.blockRows, 15);
  assert.equal(lv.isBlockInside(0, 0), true);
  assert.equal(lv.isBlockInside(99, 14), true);
  assert.equal(lv.isBlockInside(100, 5), false); // 房间右界外（存储边界列）
  assert.equal(lv.isBlockInside(5, 15), false);  // 房间下界外（存储边界行）
  assert.equal(lv.isBlockInside(-1, 0), false);
  assert.equal(lv.isBlockInside(0, -1), false);
  // setCell 仍保留 +1 边界存储能力，供旧档读取/删除；界面摆放由 isBlockInside 拦
  assert.equal(lv.setCell(100, 5, 7), true);
  assert.equal(lv.cell(100, 5), 7);
  // 其他物件越界仍可写入（不存进网格）
  lv.addItem({ cat: 0, code: 1, x: 3300, y: 480, extra: '', raw: '', dirty: true });
  assert.equal(lv.items.length, 1);
});

test('调色板分页布局遵循 GM82 前端（6x4、标记含首格 PASSAGE 与运输桥）', () => {
  const tag = (slot) => (slot === null ? null
    : slot.kind === 'pipe' ? 'PIPE'
      : slot.bridgeType !== undefined ? '25/' + slot.bridgeType : slot.code);
  const matrix = (cat) => palettePages(cat).map((page) => page.map(tag));
  const fill = (n, f) => Array.from({ length: n }, (_, i) => f(i));

  // 敌人：3 页，每页 6x4；1–24 / 25–48 / 49
  const enemies = matrix(0);
  assert.equal(enemies.length, 3);
  assert.deepEqual(enemies[0], fill(24, (i) => i + 1));
  assert.deepEqual(enemies[1], fill(24, (i) => i + 25));
  assert.deepEqual(enemies[2], [49, ...fill(23, () => null)]);
  for (const page of enemies) assert.equal(page.length, 24);

  // 景物：2 页；第一页顺序按 o_edmain _sc_list，第二页 25–46，末尾留空
  const scenery = matrix(1);
  assert.deepEqual(scenery[0], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 22, 23, 24, 14, 15, 19, 20, 21, 16, 17, 18]);
  assert.deepEqual(scenery[1], [...fill(22, (i) => i + 25), null, null]);

  // 标记：单页 6x4；首格 PASSAGE，其后 17,18,19,20,22,23,24,26,27,28,29,30,31,32,33,34；
  // 第 3 行第 6 格留空，末行 6 格为运输桥 25 的类型 0–5
  const marks = matrix(2);
  assert.equal(marks.length, 1);
  assert.deepEqual(marks[0], [
    'PIPE', 17, 18, 19, 20, 22,
    23, 24, 26, 27, 28, 29,
    30, 31, 32, 33, 34, null,
    '25/0', '25/1', '25/2', '25/3', '25/4', '25/5',
  ]);
  // 管道不再是独立分类；标记页首格为 pipe 槽，点击应选通道工具
  const pipeSlot = palettePages(2)[0][0];
  assert.equal(pipeSlot.kind, 'pipe');
  assert.equal(palettePages(2)[0][18].bridgeType, 0);
  assert.equal(palettePages(2)[0][23].bridgeType, 5);

  // 奖励：2 页；第一页 01–12,19–24,13–18；第二页 25–27
  const bonus = matrix(3);
  assert.deepEqual(bonus[0], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 19, 20, 21, 22, 23, 24, 13, 14, 15, 16, 17, 18]);
  assert.deepEqual(bonus[1], [25, 26, 27, ...fill(21, () => null)]);
});

test('物品分类调色板摊平为同一页，原分页处保留分隔并去掉页尾空槽', () => {
  const tag = (slot) => (slot === null ? null
    : slot.kind === 'separator' ? 'SEP'
      : slot.kind === 'pipe' ? 'PIPE'
        : slot.bridgeType !== undefined ? '25/' + slot.bridgeType : slot.code);
  const flat = (cat) => paletteSlots(cat).map(tag);
  const fill = (n, f) => Array.from({ length: n }, (_, i) => f(i));

  const enemies = flat(0);
  assert.equal(enemies.length, 51);
  assert.deepEqual(enemies.slice(0, 24), fill(24, (i) => i + 1));
  assert.equal(enemies[24], 'SEP');
  assert.deepEqual(enemies.slice(25, 49), fill(24, (i) => i + 25));
  assert.equal(enemies[49], 'SEP');
  assert.equal(enemies[50], 49);

  const scenery = flat(1);
  assert.equal(scenery.length, 47);
  assert.equal(scenery[24], 'SEP');
  assert.deepEqual(scenery.slice(25), fill(22, (i) => i + 25));

  const marks = flat(2);
  assert.equal(marks.length, 24);
  assert.equal(marks.includes('SEP'), false);
  assert.equal(marks[17], null);
  assert.deepEqual(marks.slice(18), ['25/0', '25/1', '25/2', '25/3', '25/4', '25/5']);

  const bonus = flat(3);
  assert.equal(bonus.length, 28);
  assert.equal(bonus[24], 'SEP');
  assert.deepEqual(bonus.slice(25), [25, 26, 27]);
  assert.deepEqual(flat(9), []);
});

test('方块调色板摊平为同一页，保留页内空格、去掉页尾空格并加分隔', () => {
  const flat = paletteBlockSlots([[1, 2, 0], [0, 3, 0], [0, 0, 0]]);
  assert.deepEqual(flat.map((slot) => (slot && slot.kind === 'separator' ? 'SEP' : slot)), [1, 2, 'SEP', 0, 3]);
  assert.deepEqual(paletteBlockSlots([]), []);
  assert.deepEqual(paletteBlockSlots(null), []);
});

test('触摸单指操作延迟确认，双指捏合时不落子', () => {
  const intent = { x: 100, y: 100 };
  assert.equal(shouldCommitTouchIntent(null, { pointerCount: 1, ended: true }), false);
  // 两指落下后，即使抬手结束也不提交
  assert.equal(shouldCommitTouchIntent(intent, { pointerCount: 2, ended: true }), false);
  assert.equal(shouldCommitTouchIntent(intent, { pointerCount: 2, x: 300, y: 300 }), false);
  // 单指小幅移动仍等待，超过阈值才开始拖动；单指点按在抬起时提交
  assert.equal(shouldCommitTouchIntent(intent, { pointerCount: 1, x: 104, y: 104 }), false);
  assert.equal(shouldCommitTouchIntent(intent, { pointerCount: 1, x: 110, y: 100 }), true);
  assert.equal(shouldCommitTouchIntent(intent, { pointerCount: 1, ended: true }), true);
});

test('精细摆放：工具范围与触摸放大镜窗口', () => {
  const block = { kind: 'block', id: 1 };
  assert.equal(isFineTouchPlacement({ mode: 'slide', tool: block }), false);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: block }), true);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: { kind: 'eraser' } }), true);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: { kind: 'object', cat: 0, code: 1 } }), true);
  // 区域物件也进入精细模式（由两次松手完成起点和尾部）；通道/选区/平移保留原手势
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: { kind: 'object', cat: 0, code: 40 } }), true);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: { kind: 'object', cat: 0, code: 41 } }), true);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: { kind: 'object', cat: 2, code: 34 } }), true);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: { kind: 'object', cat: 2, code: 32 } }), true);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: { kind: 'pipe' } }), false);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: block, panMode: true }), false);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: block, selectionActive: true }), false);
  // 精细模式下选区移动/复制拖动也显示放大镜并松手提交；滑动模式或平移/填充仍不启用
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: block, selectionActive: true, selectionMove: true }), true);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: { kind: 'pipe' }, selectionActive: true, selectionMove: true }), true);
  assert.equal(isFineTouchPlacement({ mode: 'slide', tool: block, selectionActive: true, selectionMove: true }), false);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: block, panMode: true, selectionActive: true, selectionMove: true }), false);
  assert.equal(isFineTouchPlacement({ mode: 'fine', tool: block, fillActive: true }), false);
  // 低/常用倍率窗口最多 5x5 格；高倍率时优先保持至少约 1.5 倍放大
  assert.equal(touchLoupeWorldSize({ scale: 0.125 }), 160);
  assert.equal(touchLoupeWorldSize({ scale: 0.5 }), 160);
  assert.ok(Math.abs(touchLoupeWorldSize({ scale: 1 }) - (128 / 48) * 32) < 1e-9);
  assert.ok(Math.abs(touchLoupeWorldSize({ scale: 2 }) - (128 / 96) * 32) < 1e-9);
  assert.equal(touchLoupeWorldSize({ scale: 4 }), 32);
});

test('最近使用列表：去重、容量、固定与桥类型区分', () => {
  const bridge = (type) => ({ kind: 'object', cat: 2, code: 25, bridgeType: type });
  assert.notEqual(recentEntryKey(bridge(0)), recentEntryKey(bridge(1)));
  assert.equal(recentEntryKey({ kind: 'block', id: 1 }), 'b:1');
  assert.equal(recentEntryKey({ kind: 'pipe' }), 'p:pipe');

  // 近期列表保持 10 条并去重，重复使用会提到最前
  let recent = [];
  let pinned = [];
  for (let i = 0; i < RECENT_LIMIT + 2; i++) {
    const result = recordRecentUsage({ recent, pinned, entry: { kind: 'block', id: i + 1 } });
    recent = result.recent;
    pinned = result.pinned;
  }
  assert.equal(recent.length, RECENT_LIMIT);
  assert.equal(recent[0].id, RECENT_LIMIT + 2);
  const reused = recordRecentUsage({ recent, pinned, entry: { kind: 'block', id: 5 } });
  assert.equal(reused.recent[0].id, 5);
  assert.equal(reused.recent.length, RECENT_LIMIT);

  // 固定后离开近期列表，且不会因继续使用重新进入；取消固定回到最前
  const pinResult = toggleRecentPin({ recent: reused.recent, pinned: reused.pinned, entry: { kind: 'block', id: 5 } });
  assert.equal(pinResult.pinnedNow, true);
  assert.equal(pinResult.pinned.length, 1);
  assert.equal(pinResult.recent.some((e) => e.id === 5), false);
  const stillPinned = recordRecentUsage({ recent: pinResult.recent, pinned: pinResult.pinned, entry: { kind: 'block', id: 5 } });
  assert.equal(stillPinned.changed, false);
  const unpinResult = toggleRecentPin({ recent: pinResult.recent, pinned: pinResult.pinned, entry: { kind: 'block', id: 5 } });
  assert.equal(unpinResult.pinnedNow, false);
  assert.equal(unpinResult.recent[0].id, 5);

  // 载入时去除重复与无效对象，且固定项优先于同名近期项
  const normalized = normalizeRecentState({
    pinned: [{ kind: 'block', id: 1 }, { kind: 'block', id: 1 }],
    recent: [{ kind: 'block', id: 1 }, { kind: 'block', id: 2 }, { kind: 'block', id: 2 }, { kind: 'object', cat: 0, code: 999 }],
  }, { isValidObject: (cat, code) => code < 999 });
  assert.deepEqual(normalized.pinned, [{ kind: 'block', id: 1 }]);
  assert.deepEqual(normalized.recent, [{ kind: 'block', id: 2 }]);

  assert.equal(recentEntryMatchesTool(bridge(2), { kind: 'object', cat: 2, code: 25 }, 2), true);
  assert.equal(recentEntryMatchesTool(bridge(2), { kind: 'object', cat: 2, code: 25 }, 3), false);
  assert.equal(recentEntryMatchesTool({ kind: 'pipe' }, { kind: 'pipe' }), true);
});

test('探照灯 / 金飞龟 / 跳乌龟分步放置的几何与参数边界', () => {
  assert.deepEqual(orbitFromCells(2, 3, 3, 3), { radius: 32, angle: 0 });
  assert.deepEqual(orbitFromCells(2, 3, 2, 2), { radius: 32, angle: 90 });
  assert.deepEqual(orbitFromCells(2, 3, 3, 2), { radius: 45, angle: 45 });
  // 对角点击：半径向下取整，角度按 GM82 的 0..359 逆时针方向
  assert.deepEqual(orbitFromCells(2, 3, 4, 5), { radius: 90, angle: 315 });
  // 跳乌龟只能向上设置高度，按整格 32px 换算并限制 1..999
  assert.equal(jumpHeightFromCells(5, 3), 64);
  assert.equal(jumpHeightFromCells(5, 5), null);
  assert.equal(jumpHeightFromCells(0, 100), null);
  assert.equal(jumpHeightFromCells(5, 3 - 40), 999);
  // 探照灯速度 1..360 环绕；面板输入按范围夹取
  assert.equal(wrapSpinSpeed(1, -1), 360);
  assert.equal(wrapSpinSpeed(360, 1), 1);
  assert.equal(wrapSpinSpeed(10, 2), 12);
  assert.equal(clampStepValue(-500, -99, 99), -99);
  assert.equal(clampStepValue(500, 1, 360), 360);
  assert.equal(clampStepValue(12.9, 1, 360), 12);
  // 分步参数面板的步进档位：吸附到 step 的倍数（不是 min + n*step），方向键移动到下一个倍数
  assert.deepEqual(WIZARD_STEP_OPTIONS, [1, 4, 8, 16, 32]);
  assert.equal(normalizeWizardStep(16), 16);
  assert.equal(normalizeWizardStep('32'), 32);
  assert.equal(normalizeWizardStep(7), 1);
  assert.equal(firstStepMultiple(1, 16), 16);
  assert.equal(firstStepMultiple(-99, 16), -96);
  assert.equal(quantizeStepValue(45, 0, 999, 16), 48);
  assert.equal(quantizeStepValue(45, 1, 999, 32), 32);
  assert.equal(quantizeStepValue(1, 1, 999, 16), 16);
  assert.equal(quantizeStepValue(999, 1, 999, 16), 992);
  assert.equal(stepRangeValue(1, 1, 999, 16, 1), 16);
  assert.equal(stepRangeValue(1, 1, 999, 16, -1), 1);
  assert.equal(stepRangeValue(16, 1, 999, 16, 1), 32);
  assert.equal(stepRangeValue(16, 1, 999, 16, -1), 16);
  assert.equal(stepRangeValue(45, 0, 999, 16, 1), 48);
  assert.equal(stepRangeValue(45, 0, 999, 16, -1), 32);
  assert.equal(stepRangeValue(48, 0, 999, 16, 1), 64);
  assert.equal(stepRangeValue(48, 0, 999, 16, -1), 32);
});

test('花瓣半径变化速度的有符号 3 位载荷与 GM82 一致（正数前导 0、负数 -xx）', () => {
  const enc = (v) => writeExtra(0, 20, {
    radius: 96, startAngle: 45, radarSpeed: 2, isPetal: 1, maxRadius: 200, radiusSpeed: v,
  }, '');
  assert.equal(enc(0), '0960450021200000');
  assert.equal(enc(1), '0960450021200001');
  assert.equal(enc(5), '0960450021200005');
  assert.equal(enc(10), '0960450021200010');
  assert.equal(enc(99), '0960450021200099');
  assert.equal(enc(-1), '0960450021200-01');
  assert.equal(enc(-5), '0960450021200-05');
  assert.equal(enc(-99), '0960450021200-99');
  // 读写互逆，正数不再被写成 010 而被读成 10
  for (const v of [-99, -5, -1, 0, 1, 5, 10, 99]) {
    const e = enc(v);
    assert.equal(e.length, 16);
    assert.equal(readExtra(0, 20, e).radiusSpeed, v);
    assert.equal(writeExtra(0, 20, readExtra(0, 20, e), e), e);
  }
});

test('花瓣探照灯半径变化预览按 GM82 o_roto 在 0..最大半径间往返', () => {
  assert.equal(petalRadiusAt(96, 200, 5, 0), 96);
  assert.equal(petalRadiusAt(96, 200, 5, 20), 196);
  assert.equal(petalRadiusAt(96, 200, 5, 21), 199);
  assert.equal(petalRadiusAt(96, 200, 5, 40), 104);
  assert.equal(petalRadiusAt(96, 200, 5, 60), 4);
  assert.equal(petalRadiusAt(96, 200, 5, 61), 1);
  // 负半径变化速度：从初始半径向内，碰到 0 后反弹
  assert.equal(petalRadiusAt(96, 200, -5, 10), 46);
  assert.equal(petalRadiusAt(96, 200, -5, 20), 4);
  assert.equal(petalRadiusAt(96, 200, -5, 21), 9);
  // 速度 0 或最大半径 0：保持初始半径
  assert.equal(petalRadiusAt(96, 200, 0, 100), 96);
  assert.equal(petalRadiusAt(96, 0, 5, 100), 96);
});

test('设备平台识别：移动 UA、iPadOS 触屏与桌面端', () => {
  assert.equal(detectMobilePlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Mobile Safari/537.36' }), true);
  assert.equal(detectMobilePlatform({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }), true);
  // iPadOS 13+ 桌面版 UA + 多点触控
  assert.equal(detectMobilePlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }), true);
  assert.equal(detectMobilePlatform({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), false);
  // UA Client Hints 的 mobile=true 可直接确认；false 仍继续按 UA/触屏判断
  assert.equal(detectMobilePlatform({ mobile: true, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), true);
  assert.equal(detectMobilePlatform({ mobile: false, userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile' }), true);
  assert.equal(detectMobilePlatform({ mobile: false, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), false);
});

test('敌人变体图标按龟壳/地刺/喷火枪类型映射到 GM82 精灵', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'js', 'manifest.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(src, sandbox);
  const prev = globalThis.SMWP_MANIFEST;
  globalThis.SMWP_MANIFEST = sandbox.window.SMWP_MANIFEST;
  try {
    assert.deepEqual(iconFor(0, 43, { shell: 0 }), { bank: 's_troopashell', frame: 0, ax: 16, ay: 16 });
    assert.deepEqual(iconFor(0, 43, { shell: 5 }), { bank: 's_troopablueshell', frame: 3, ax: 16, ay: 16 });
    assert.deepEqual(iconFor(0, 43, { shell: 11 }), { bank: 's_spinyshell', frame: 1, ax: 16, ay: 16 });
    assert.deepEqual(iconFor(0, 17, { dir: 2 }), { bank: 's_groundpiranhaleft', frame: 2, ax: 16, ay: 16 });
    assert.deepEqual(iconFor(0, 22, { dir: 1 }), { bank: 's_spike2', frame: 0, ax: 0, ay: 0 });
    assert.deepEqual(iconFor(0, 37, { dir: 3 }), { bank: 's_mfc4', frame: 0, ax: 0, ay: 0 });
    assert.deepEqual(iconFor(0, 49, { cycle: 0 }), { bank: 's_flamegun', frame: 0, ax: 0, ay: 0 });
    assert.deepEqual(iconFor(0, 49, { cycle: 1 }), { bank: 's_flameguncycleb', frame: 0, ax: 0, ay: 0 });
    // 金乌龟调色板使用 GM82 的干净预览精灵；载入关卡里的默认表现仍用旧 bank
    assert.deepEqual(iconFor(0, 38, { palette: true }), { bank: 's_troopagold', frame: 1, ax: 16, ay: 32 });
    assert.deepEqual(iconFor(0, 38), { bank: 's_enemiesbank', frame: 37, ax: 16, ay: 32 });
    // 类型越界时夹取到有效范围
    assert.deepEqual(iconFor(0, 43, { shell: 99 }), { bank: 's_spinyshell', frame: 1, ax: 16, ay: 16 });
    // 半实心/特殊实心（标记 31）：s_ledge 三帧随 solidType 切换（画布与调色板同源）
    assert.deepEqual(iconFor(2, 31), { bank: 's_ledge', frame: 0, ax: 0, ay: 0, alpha: 0.45 });
    assert.equal(iconFor(2, 31, { solidType: 1 }).frame, 1);
    assert.equal(iconFor(2, 31, { solidType: 2, palette: true }).frame, 2);
    assert.equal(iconFor(2, 31, { solidType: 99 }).frame, 2);
    assert.equal(iconFor(2, 31, { solidType: -1 }).frame, 0);
    // 强制卷轴 23：物品库/最近使用图标按 halfOpen 选 s_scrollcenter 帧（0 普通绿 / 1 半开放橙黄）
    assert.deepEqual(iconFor(2, 23), { bank: 's_scrollcenter', frame: 0, ax: 0, ay: 0, alpha: 0.45 });
    assert.equal(iconFor(2, 23, { halfOpen: 1 }).frame, 1);
    assert.equal(iconFor(2, 23, { halfOpen: 1, palette: true }).frame, 1);
    assert.equal(iconFor(2, 23, { halfOpen: 0 }).frame, 0);
    // 流体控制（标记 32）：可复用/一次性是 s_waterchanger 砖块（熔岩+2 帧），区域型用 s_waterbegin 区域标识
    assert.deepEqual(iconFor(2, 32, { type: 0 }), { bank: 's_waterchanger', frame: 0, ax: 0, ay: 0, alpha: 1 });
    assert.equal(iconFor(2, 32, { type: 1 }).frame, 1);
    assert.equal(iconFor(2, 32, { type: 0, lava: 1 }).frame, 2);
    assert.deepEqual(iconFor(2, 32, { fluidType: 2 }), { bank: 's_waterbegin', frame: 0, ax: 0, ay: 0, alpha: 1 });
    assert.deepEqual(iconFor(2, 32, { type: 2, palette: true }), { bank: 's_waterbegin', frame: 0, ax: 0, ay: 0, alpha: 1 });
  } finally {
    if (prev === undefined) delete globalThis.SMWP_MANIFEST;
    else globalThis.SMWP_MANIFEST = prev;
  }
});

test('调色板图标采用统一比例，仅超过基准的大物件单独缩小', () => {
  const box = 38;
  const scale32 = paletteIconScale(32, 32, box);
  const scaleTall = paletteIconScale(32, 47, box);
  const scaleMax = paletteIconScale(PALETTE_ICON_REFERENCE, PALETTE_ICON_REFERENCE, box);
  assert.equal(scale32, box / PALETTE_ICON_REFERENCE);
  assert.equal(scaleTall, scale32);
  assert.equal(scaleMax, scale32);
  // 超过基准的物件（如大城堡 315x352）单独缩小到可用区域内
  const big = paletteIconScale(315, 352, box);
  assert.equal(big, box / 352);
  assert.ok(big < scale32);
  // 宽物件同样受宽度约束
  assert.equal(paletteIconScale(142, 32, box), box / 142);
});

test('调色板 6x4 布局与 GM82 光照图标位置一致', () => {
  const bitAt = (cat, page, col, row) => {
    const slot = palettePages(cat)[page][row * 6 + col];
    return slot && slot.kind === 'object' ? lightBitForItem(slot.cat, slot.code) : 0;
  };
  // 标记页：ed_light_draw.gml option_open=4
  assert.equal(bitAt(2, 0, 3, 0), 1);   // 起始点 19
  assert.equal(bitAt(2, 0, 0, 2), 2);   // 冰块 30
  for (let c = 0; c < 6; c++) assert.equal(bitAt(2, 0, c, 3), 3); // 运输桥整行
  assert.equal(bitAt(2, 0, 2, 1), 10);  // 信息砖 26
  assert.equal(bitAt(2, 0, 3, 1), 10);  // 开关砖 27
  assert.equal(bitAt(2, 0, 2, 2), 10);  // 流体 32
  assert.equal(bitAt(2, 0, 4, 1), 69);  // 阴阳 A 28
  assert.equal(bitAt(2, 0, 5, 1), 69);  // 阴阳 B 29
  // 景物页
  assert.equal(bitAt(1, 0, 5, 0), 4);
  assert.equal(bitAt(1, 0, 5, 1), 5);
  assert.equal(bitAt(1, 0, 4, 2), 6);
  assert.equal(bitAt(1, 0, 5, 3), 7);
  assert.equal(bitAt(1, 1, 4, 1), 8);
  assert.equal(bitAt(1, 1, 1, 2), 9);
  // 奖励页
  for (let c = 0; c < 6; c++) assert.equal(bitAt(3, 0, c, 0), 10);
  assert.equal(bitAt(3, 0, 0, 3), 10);
  for (let c = 0; c < 6; c++) assert.equal(bitAt(3, 0, c, 2), 11 + c);
  assert.equal(bitAt(3, 0, 2, 3), 17);
  assert.equal(bitAt(3, 0, 3, 3), 17);
  assert.equal(bitAt(3, 0, 5, 3), 18);
  assert.equal(bitAt(3, 1, 0, 0), 10);
  assert.equal(bitAt(3, 1, 2, 0), 71);
  // 敌人第一页行 0/1
  for (let c = 0; c < 6; c++) assert.equal(bitAt(0, 0, c, 0), 19 + c);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((c) => bitAt(0, 0, c, 1)), [24, 25, 25, 26, 27, 28]);
});

test('保存历史在无 IndexedDB 环境优雅降级', async () => {
  assert.equal(typeof indexedDB, 'undefined');
  const added = await addHistoryEntry({ name: 'a.smwl', format: 'gzip', bytes: new Uint8Array([1, 2]), limit: 5 });
  assert.equal(added.stored, false);
  assert.deepEqual(await listHistory(), []);
  assert.equal(await pruneHistory(5), 0);
  assert.equal(await clearHistory(), 0);
});

test('临时副本默认上限为 100', () => {
  assert.equal(DEFAULT_HISTORY_LIMIT, 100);
  assert.equal(MAX_HISTORY_LIMIT, 100);
});

test('PARAM-01 通道连接行格式、逐字段解析、朝上入口 y 偏移与重排顺序', () => {
  const item = {
    cat: 4, code: null, x: 64, y: 192, exitX: 320, exitY: 160,
    dirIn: 1, dirOut: 3, extra: '', raw: '', dirty: true,
  };
  const line = encodeItemLine(item);
  assert.equal(line.length, 19);
  assert.equal(line, '4' + encodeCoord(64) + encodeCoord(192) + encodeCoord(320) + encodeCoord(160) + '13');
  const parsed = parseItemLine(line, 0);
  assert.equal(parsed.cat, 4);
  assert.equal(parsed.x, 64);
  assert.equal(parsed.y, 192);
  assert.equal(parsed.exitX, 320);
  assert.equal(parsed.exitY, 160);
  assert.equal(parsed.dirIn, 1);
  assert.equal(parsed.dirOut, 3);
  // 未修改的原始行原样回写
  const lv = Level.parse(blankLevelText(), 'pipe.smwl');
  lv.addItem({ ...item });
  const out = lv.serialize();
  const again = Level.parse(out, 'pipe.smwl');
  const got = again.items.find((it) => it.cat === 4);
  assert.ok(got);
  assert.equal(again.serialize().includes(line), true);
  assert.deepEqual(parsed.raw, line);

  assert.deepEqual(pipeEditorPos(item), { x: 64, y: 160 });
  assert.equal(pipeStoredY(160, 1), 192);
  assert.deepEqual(pipeEditorPos({ ...item, y: 192, dirIn: 0 }), { x: 64, y: 192 });
  assert.equal(pipeStoredY(192, 0), 192);

  const a = { cat: 4, x: 320, y: 100, dirIn: 0, lineIndex: 1 };
  const b = { cat: 4, x: 64, y: 200, dirIn: 0, lineIndex: 2 };
  const c = { cat: 4, x: 64, y: 96, dirIn: 0, lineIndex: 3 };
  assert.deepEqual(sortedPassages([a, b, c]).map((p) => [p.x, p.y]), [[64, 96], [64, 200], [320, 100]]);
  assert.deepEqual(sortedPassages([a, b, c]).map((p) => p.lineIndex), [3, 2, 1]);
});

test('PAL-06 名称表：228/229 阴阳修正、049/143–146 补名、当前调色板名称齐全', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'js', 'manifest.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(src, sandbox);
  const manifest = sandbox.window.SMWP_MANIFEST;
  const names = manifest.names;
  assert.equal(names['049'], '喷火枪');
  assert.equal(names['143'], '墓碑');
  assert.match(names['144'], /坦克轮子/);
  assert.match(names['145'], /坦克轮子/);
  assert.match(names['146'], /坦克轮子/);
  assert.equal(names['228'], '开关砖（阳）');
  assert.equal(names['229'], '开关砖（阴）');
  const prev = globalThis.SMWP_MANIFEST;
  globalThis.SMWP_MANIFEST = manifest;
  try {
    for (const cat of [0, 1, 2, 3]) {
      for (const code of paletteCodes(cat)) {
        const key = String(cat) + String(code).padStart(2, '0');
        assert.ok(names[key], '调色板物件缺少名称: ' + key);
      }
    }
  } finally {
    if (prev === undefined) delete globalThis.SMWP_MANIFEST;
    else globalThis.SMWP_MANIFEST = prev;
  }
});

test('SET-04 旧关卡缺失设置按 version 推断生效值且不改写原始行', () => {
  const make = (version, lines = []) => {
    const header = ['640', '480', 'Level', '', '600', '5', '5', '800', '13', '600'];
    const body = ['BlocksDataStart', 'BlocksEnd'];
    if (version != null) body.push('version=' + version);
    body.push(...lines);
    const text = header.concat(body).join('\n') + '\n';
    return { text, lv: Level.parse(text, 't.smwl') };
  };
  // layerord 缺失时按版本推断
  assert.equal(make(1499).lv.getSetting('layerord', 2), 0);
  assert.equal(make(1500).lv.getSetting('layerord', 2), 1);
  assert.equal(make(1599).lv.getSetting('layerord', 2), 1);
  assert.equal(make(1600).lv.getSetting('layerord', 2), 2);
  assert.equal(make(null).lv.getSetting('layerord', 2), 0);
  // 显式 0/1/2 优先；非法值走版本推断
  assert.equal(make(1499, ['layerord=1']).lv.getSetting('layerord', 2), 1);
  assert.equal(make(1600, ['layerord=9']).lv.getSetting('layerord', 2), 2);
  // <1700 强制 MFbeet=0、fastretry=0（即便文件写了 1）；缺失 version 同理
  const old = make(1699, ['MFbeet=1', 'fastretry=1']);
  assert.equal(old.lv.getSetting('MFbeet', 0), 0);
  assert.equal(old.lv.getSetting('fastretry', 0), 0);
  assert.equal(old.lv.getSetting('celeste', 1), 1);
  assert.equal(old.lv.serialize(), old.text);
  const noVer = make(null, ['MFbeet=1', 'fastretry=1']);
  assert.equal(noVer.lv.getSetting('MFbeet', 0), 0);
  assert.equal(noVer.lv.getSetting('fastretry', 0), 0);
  // >=1700 使用文件值，缺失时用编辑器默认
  const mid = make(1700);
  assert.equal(mid.lv.getSetting('MFbeet', 0), 1);
  assert.equal(mid.lv.getSetting('fastretry', 0), 0);
  assert.equal(mid.lv.getSetting('celeste', 0), 1);
  assert.equal(mid.lv.getSetting('velocity', 0), 1);
  assert.equal(mid.lv.getSetting('T2', 0), -64);
  assert.equal(mid.lv.serialize(), mid.text);
  const explicit = make(1712, ['MFbeet=0', 'fastretry=1', 'celeste=0']);
  assert.equal(explicit.lv.getSetting('MFbeet', 0), 0);
  assert.equal(explicit.lv.getSetting('fastretry', 0), 1);
  assert.equal(explicit.lv.getSetting('celeste', 0), 0);
  const v1712 = make(1712);
  assert.equal(v1712.lv.getSetting('layerord', 0), 2);
});

test('EDIT-03 同格占位规则：敌人/景物/奖励互斥、模仿者特例、标记去重、LEVEL END 独占', () => {
  const mk = (cat, code, cx, cy, extra = '') => {
    const [x, y] = toStored(cat, code, cx * 32, cy * 32);
    return { cat, code, x, y, extra };
  };
  const cell = [3, 4];
  // 敌人同格一个，且不能落于奖励格
  assert.equal(placementConflict([mk(0, 1, 3, 4)], 0, 2, ...cell), 'toast.conflictEnemy');
  assert.equal(placementConflict([mk(0, 1, 3, 4)], 3, 1, ...cell), 'toast.conflictEnemy');
  assert.equal(placementConflict([mk(3, 1, 3, 4)], 0, 1, ...cell), 'toast.conflictBonus');
  // 多轨探照灯 20 / 金飞龟 39 允许同格多条
  assert.equal(placementConflict([mk(0, 20, 3, 4, '032090001')], 0, 20, ...cell), null);
  assert.equal(placementConflict([mk(0, 39, 3, 4, '032090001')], 0, 39, ...cell), null);
  // 奖励同格一个
  assert.equal(placementConflict([mk(3, 1, 3, 4)], 3, 2, ...cell), 'toast.conflictBonus');
  // 景物同格一个；模仿者可叠在非 42 景物上；同格不能再有模仿者；非模仿者不能放模仿者格
  assert.equal(placementConflict([mk(1, 1, 3, 4)], 1, 2, ...cell), 'toast.conflictScenery');
  assert.equal(placementConflict([mk(1, 1, 3, 4)], 1, 42, ...cell), null);
  assert.equal(placementConflict([mk(1, 42, 3, 4)], 1, 42, ...cell), 'toast.conflictScenery');
  assert.equal(placementConflict([mk(1, 42, 3, 4)], 1, 1, ...cell), 'toast.conflictScenery');
  // 标记：不同编号可叠放，同编号不重复；LEVEL END(17) 独占
  assert.equal(placementConflict([mk(2, 19, 3, 4)], 2, 20, ...cell), null);
  assert.equal(placementConflict([mk(2, 19, 3, 4)], 2, 19, ...cell), 'toast.conflictMark');
  assert.equal(placementConflict([mk(2, 19, 3, 4)], 2, 17, ...cell), 'toast.conflictLevelEnd');
  assert.equal(placementConflict([mk(2, 17, 3, 4)], 2, 19, ...cell), 'toast.conflictLevelEnd');
  // 不同类别可叠放（除敌人↔奖励）
  assert.equal(placementConflict([mk(0, 1, 3, 4)], 1, 1, ...cell), null);
  assert.equal(placementConflict([mk(0, 1, 3, 4)], 2, 18, ...cell), null);
  // 不同格不冲突；非法编号仍拒绝
  assert.equal(placementConflict([mk(0, 1, 5, 6)], 0, 2, ...cell), null);
  assert.equal(placementConflict([], 2, 21, ...cell), 'toast.placeInvalid');
});

test('EDIT-05 右键删除类别判定（景物/模仿者、实心↔封顶、A/B、旧桥）', () => {
  // 景物：选中 42 只删 42；选中普通景物可删任意普通景物（非 42）
  assert.equal(canDeleteScenery(42, 42), true);
  assert.equal(canDeleteScenery(42, 1), false);
  assert.equal(canDeleteScenery(1, 42), false);
  assert.equal(canDeleteScenery(1, 2), true);
  assert.equal(canDeleteScenery(2, 2), true);
  // 标记
  assert.equal(canDeleteMark(18, 18), true);
  assert.equal(canDeleteMark(18, 22), true);
  assert.equal(canDeleteMark(22, 18), true);
  assert.equal(canDeleteMark(18, 31), true);
  assert.equal(canDeleteMark(22, 31), true);
  assert.equal(canDeleteMark(31, 18), false);
  assert.equal(canDeleteMark(28, 29), true);
  assert.equal(canDeleteMark(29, 28), true);
  assert.equal(canDeleteMark(25, 5), true);
  assert.equal(canDeleteMark(25, 21), true);
  assert.equal(canDeleteMark(25, 17), false);
  assert.equal(canDeleteMark(19, 20), false);
});

test('PAL-04/05 清单包含 33 个背景与 8 个 BGM 系列页', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'js', 'manifest.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(src, sandbox);
  const m = sandbox.window.SMWP_MANIFEST;
  assert.equal(m.bgPalettePages.length, 3);
  const ids = m.bgPalettePages.flat().filter((x) => x > 0);
  assert.equal(ids.length, 33);
  assert.deepEqual([...ids].sort((a, b) => a - b), Array.from({ length: 33 }, (_, i) => i + 1));
  for (const id of ids) assert.ok(m.bgTable[String(id)] && m.bgTable[String(id)].length > 0, '缺少背景图层 ' + id);
  for (const id of ids) {
    assert.ok(m.bgNames[String(id)] && m.bgNames[String(id)].zh && m.bgNames[String(id)].en, '缺少背景名称 ' + id);
  }
  assert.equal(m.bgmTabs.length, 8);
  assert.equal(m.bgmTabs[0].page, 0);
  assert.equal(m.bgmTabs[7].page, 7);
  let total = 0;
  for (let p = 0; p < 7; p++) {
    const entries = m.bgmPages[String(p)];
    assert.ok(Array.isArray(entries) && entries.length > 0, '缺少 BGM 页 ' + p);
    for (const e of entries) {
      assert.ok(Number.isInteger(e.id) && e.id > 0, 'BGM id');
      assert.ok(e.title && e.title.length > 0, 'BGM title');
      total++;
    }
  }
  assert.equal(total, 29 + 37 + 44 + 20 + 24 + 13 + 21);
  assert.ok(m.bgmPages['0'].some((e) => e.id === 1 && e.title === 'SMW Overworld'));
  assert.ok(m.bgmPages['6'].some((e) => e.id === 221));
  assert.equal(m.bgmNoMusic, 600);
  assert.equal(m.bgmCustomStart, 627);
});

test('PAL-05 自定义音乐包按 ListConfig.ini 顺序排序并保留未列出的音频', () => {
  assert.equal(isAudioFileName('a.MP3'), true);
  assert.equal(isAudioFileName('ListConfig.ini'), false);
  assert.deepEqual(parseListConfig('\ufeffb.wav\r\na.ogg\r\n\r\n'), ['b.wav', 'a.ogg']);
  const files = [
    { name: 'c.wav' }, { name: 'a.ogg' }, { name: 'ListConfig.ini', text: 'b.wav\r\na.OGG\r\nmissing.mp3\r\n' }, { name: 'b.wav' }, { name: 'notes.txt' },
  ];
  const ordered = orderCustomMusicFiles(files);
  assert.deepEqual(ordered.map((f) => f.name), ['b.wav', 'a.ogg', 'c.wav']);
  const noCfg = orderCustomMusicFiles([{ name: 'z.mp3' }, { name: 'a.mp3' }, { name: 'x.txt' }]);
  assert.deepEqual(noCfg.map((f) => f.name), ['a.mp3', 'z.mp3']);
});

test('SET-06 ObjOffset 开关：NO 模式不套用偏移表，YES 恢复默认，序列化不写入该设置', async () => {
  assert.equal(isObjectOffsetCorrected(), true);
  assert.deepEqual(toStored(0, 1, 320, 160), [336, 176]);
  assert.deepEqual(toEditor(0, 1, 336, 176), [320, 160]);
  const file = path.join(FIXTURES, 'plain.smwl');
  const { text } = await decodeLevelFile(new Uint8Array(fs.readFileSync(file)), file);
  const lv = Level.parse(text, file);
  try {
    setObjectOffsetCorrection(false);
    assert.equal(isObjectOffsetCorrected(), false);
    assert.deepEqual(toToStoredIdentity(), [320, 160]);
    assert.deepEqual(toEditor(0, 1, 336, 176), [336, 176]);
    assert.equal(lv.serialize().includes('ObjOffset'), false);
    assert.equal(lv.serialize().includes('objectoffset'), false);
    assert.equal(lv.serialize(), text);
    assert.equal(Level.parse(text, file).serialize(), text);
  } finally {
    setObjectOffsetCorrection(true);
  }
  assert.equal(isObjectOffsetCorrected(), true);
  assert.deepEqual(toToStoredIdentity(), [336, 176]);
});

function toToStoredIdentity() {
  return toStored(0, 1, 320, 160);
}

test('PARAM-17 探照灯：花瓣载荷 16 位、非花瓣规范 9 位、负半径速度与多灯盘同坐标拆行', () => {
  const base = writeExtra(0, 20, { radius: 96, startAngle: 45, radarSpeed: 2, isPetal: 0 }, '');
  assert.equal(base, '096045002');
  const petal = writeExtra(0, 20, { radius: 96, startAngle: 45, radarSpeed: 2, isPetal: 1, maxRadius: 200, radiusSpeed: -5 }, base);
  assert.equal(petal.length, 16);
  const pv = readExtra(0, 20, petal);
  assert.equal(pv.isPetal, 1);
  assert.equal(pv.maxRadius, 200);
  assert.equal(pv.radiusSpeed, -5);
  assert.equal(writeExtra(0, 20, pv, petal), petal);
  const back = writeExtra(0, 20, { ...pv, isPetal: 0 }, petal);
  assert.equal(back.length, 9);
  assert.equal(back, '096045002');
  const fields = extraFields(0, 20);
  assert.equal(fields.find((f) => f.key === 'isPetal').options.length, 2);
  assert.equal(fields.find((f) => f.key === 'radiusSpeed').signed, true);
});

test('PARAM-06/16/18/20 参数载荷与选项：桥、跳乌龟、金飞龟、喷火枪', () => {
  const bridge = writeExtra(2, 25, { bridgeType: 2, bridgeStyle: 5 }, '');
  assert.equal(bridge, '002005');
  assert.deepEqual([readExtra(2, 25, bridge).bridgeType, readExtra(2, 25, bridge).bridgeStyle], [2, 5]);
  const bf = extraFields(2, 25);
  assert.equal(bf[0].options.length, 6);
  assert.equal(bf[1].options.length, 19);

  const jump = writeExtra(0, 35, { jumph: 200 }, '');
  assert.equal(jump, '200');
  assert.equal(readExtra(0, 35, '096').jumph, 96);

  const gold = writeExtra(0, 39, { radius: 64, startAngle: 30, count: 12, rotation: 1 }, '');
  assert.equal(gold, '0640300121');
  const gv = readExtra(0, 39, gold);
  assert.deepEqual([gv.radius, gv.startAngle, gv.count, gv.rotation], [64, 30, 12, 1]);
  assert.equal(gold.length, 10);

  const flame = writeExtra(0, 49, { dir: 2, cycle: 1 }, '');
  assert.equal(flame, '21');
  const fv = readExtra(0, 49, flame);
  assert.deepEqual([fv.dir, fv.cycle], [2, 1]);
});

test('PARAM-05/11 强制卷轴与场景控制载荷：速度/半开放、20 位场景参数与负水位', () => {
  const scroll = writeExtra(2, 23, { speed: 250, halfOpen: 1 }, '');
  assert.equal(scroll, '2501');
  const sv = readExtra(2, 23, scroll);
  assert.deepEqual([sv.speed, sv.halfOpen], [250, 1]);

  const vals = {
    bgmChange: 1, bgmId: 5, bgpChange: 1, bgpId: 12, linked: 2, waterHeight: -64,
    weatherChange: 1, rainy: 2, fallingstars: 0, snowy: 1, thunder: 0, windy: 0, darkness: 3, brightness: 2,
  };
  const scene = writeExtra(2, 33, vals, '');
  assert.equal(scene.length, 20);
  const rv = readExtra(2, 33, scene);
  assert.equal(rv.bgmId, 5);
  assert.equal(rv.bgpId, 12);
  assert.equal(rv.linked, 2);
  assert.equal(rv.waterHeight, -64);
  assert.equal(rv.darkness, 3);
  assert.equal(writeExtra(2, 33, rv, scene), scene);
  const linked = extraFields(2, 33).find((f) => f.key === 'linked');
  assert.equal(linked.options.length, 3);
});

test('EDIT-12 方块自动配对：44 组数据、16 组映射、落点计划与 8/68 防重叠/边缘守卫', () => {
  assert.equal(Object.keys(AUTOPAIR_GROUPS).length, 44);
  assert.equal(AUTOPAIR_CHECKS.length, 16);
  assert.deepEqual(autopairCheckFor(5).choices, [2, 3, 4]);
  assert.deepEqual(autopairCheckFor(8).choices, [2, 3, 4]);
  assert.deepEqual(autopairCheckFor(29).choices, [5, 6, 7]);
  assert.deepEqual(autopairCheckFor(90).choices, [35, 36, 37]);
  assert.deepEqual(autopairCheckFor(109).choices, [15, 16, 17]);
  assert.deepEqual(autopairCheckFor(58).choices, [0, 8]);
  assert.deepEqual(autopairCheckFor(300).choices, [0, 68]);
  assert.equal(autopairCheckFor(1), null);
  assert.equal(autopairChoiceValid(autopairCheckFor(5), 4), true);
  assert.equal(autopairChoiceValid(autopairCheckFor(5), 9), false);
  const lv = Level.parse(blankLevelText(), 'autopair.smwl');
  let plan = autopairPlan(lv, 2, 2, 2);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.cells.map((c) => [c.x, c.y, c.id]), [[2, 2, 5], [2, 3, 17], [3, 2, 6], [3, 3, 18]]);
  plan = autopairPlan(lv, 2, lv.cellsX - 1, 2);
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, 'bounds');
  plan = autopairPlan(lv, 8, lv.cellsX - 1, 5);
  assert.equal(plan.reason, 'edge');
  plan = autopairPlan(lv, 68, 10, lv.cellsY - 1);
  assert.equal(plan.reason, 'edge');
  plan = autopairPlan(lv, 68, 10, 10);
  assert.equal(plan.ok, true);
  assert.equal(plan.cells.length, 2);
  lv.setCell(10, 10, 58);
  plan = autopairPlan(lv, 8, 10, 10);
  assert.equal(plan.reason, 'overlap');
  lv.setCell(10, 10, 0);
  plan = autopairPlan(lv, 8, 10, 10);
  assert.equal(plan.ok, true);
  lv.setCell(2, 2, 5);
  plan = autopairPlan(lv, 2, 2, 2);
  assert.equal(plan.ok, true);
  // 房间边界：8/68 不能贴右边缘（基格最后一列）；倒数第二列可放；非边缘组合在房间最后一列越界
  plan = autopairPlan(lv, 8, lv.blockCols - 1, 5);
  assert.equal(plan.reason, 'edge');
  plan = autopairPlan(lv, 8, lv.blockCols - 2, 5);
  assert.equal(plan.ok, true);
  plan = autopairPlan(lv, 68, 10, lv.blockRows);
  assert.equal(plan.reason, 'edge');
  plan = autopairPlan(lv, 68, 10, lv.blockRows - 1);
  assert.equal(plan.ok, true);
  plan = autopairPlan(lv, 2, lv.blockCols - 1, 2);
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, 'bounds');
});

test('PARAM-13 光照位映射：面板物品位号、共享位、额外 59–68 与 71 位字符串', () => {
  assert.equal(lightBitForItem(0, 1), 19);
  assert.equal(lightBitForItem(0, 20), 36);
  assert.equal(lightBitForItem(0, 39), 53);
  assert.equal(lightBitForItem(0, 42), 54);
  assert.equal(lightBitForItem(0, 49), 70);
  assert.equal(lightBitForItem(0, 6), 24);
  assert.equal(lightBitForItem(0, 7), 24);
  assert.equal(lightBitForItem(0, 29), 27);
  assert.equal(lightBitForItem(0, 44), 56);
  assert.equal(lightBitForItem(0, 45), 56);
  assert.equal(lightBitForItem(1, 6), 4);
  assert.equal(lightBitForItem(1, 14), 6);
  assert.equal(lightBitForItem(1, 18), 7);
  assert.equal(lightBitForItem(1, 38), 9);
  assert.equal(lightBitForItem(2, 19), 1);
  assert.equal(lightBitForItem(2, 25), 3);
  assert.equal(lightBitForItem(2, 26), 10);
  assert.equal(lightBitForItem(2, 27), 10);
  assert.equal(lightBitForItem(2, 28), 69);
  assert.equal(lightBitForItem(2, 29), 69);
  assert.equal(lightBitForItem(2, 30), 2);
  assert.equal(lightBitForItem(2, 32), 10);
  assert.equal(lightBitForItem(3, 1), 10);
  assert.equal(lightBitForItem(3, 13), 10);
  assert.equal(lightBitForItem(3, 15), 17);
  assert.equal(lightBitForItem(3, 16), 17);
  assert.equal(lightBitForItem(3, 18), 18);
  assert.equal(lightBitForItem(3, 19), 11);
  assert.equal(lightBitForItem(3, 24), 16);
  assert.equal(lightBitForItem(3, 25), 10);
  assert.equal(lightBitForItem(3, 27), 71);
  assert.equal(lightBitForItem(0, 40), 0);
  assert.equal(lightBitForItem(3, 7), 0);
  assert.equal(EXTRA_LIGHT_BITS.length, 10);
  assert.deepEqual(EXTRA_LIGHT_BITS.map((x) => x.bit), [59, 60, 61, 62, 63, 64, 65, 66, 67, 68]);
  assert.equal(normalizeLightString('1').length, 71);
  assert.equal(normalizeLightString('').length, 71);
  let s = normalizeLightString('');
  s = toggleLightBitInString(s, 1);
  s = toggleLightBitInString(s, 10);
  s = toggleLightBitInString(s, 71);
  assert.equal(s.length, 71);
  assert.equal(countLitBits(s), 3);
  assert.equal(s[0], '1');
  assert.equal(s[9], '1');
  assert.equal(s[70], '1');
  s = toggleLightBitInString(s, 1);
  assert.equal(countLitBits(s), 2);
  const lv = Level.parse(blankLevelText(), 'light.smwl');
  assert.equal(lv.settings.get('lightobject').value.length, 71);
  assert.match(lv.settings.get('lightobject').value, /^[01]{71}$/);
});

test('SET-07 快捷键配置：默认键位、冲突检测、保留键拒绝与持久化归一化', () => {
  assert.equal(KEY_ACTIONS.length, 21);
  const b = makeDefaultBindings();
  assert.equal(bindingLabel(b.undo), 'Ctrl+Z');
  assert.equal(bindingLabel(b.saveAs), 'Ctrl+Shift+S');
  assert.equal(bindingLabel(b.open), 'Ctrl+Alt+O');
  assert.equal(b.autopair, undefined, 'autopair toggle shortcut removed (always on)');
  assert.equal(Object.values(b).some((x) => x.code === 'F12'), false, 'F12 no longer bound');
  assert.equal(bindingLabel(b.cpPrev), 'PgUp');
  assert.equal(bindingLabel(b.deleteMode), 'Delete');
  assert.equal(bindingLabel(b.accurateMove), 'Z');
  assert.equal(findBindingConflict(b, 'grid', { ctrl: false, shift: false, alt: false, code: 'KeyZ' }), 'accurateMove');
  assert.equal(findBindingConflict(b, 'grid', { ctrl: true, shift: false, alt: false, code: 'KeyZ' }), 'undo');
  assert.equal(findBindingConflict(b, 'grid', { ctrl: false, shift: false, alt: false, code: 'KeyH' }), null);
  assert.equal(reservedReason({ ctrl: false, shift: false, alt: false, code: 'F5' }), 'key.reservedF5');
  assert.equal(reservedReason({ ctrl: true, shift: false, alt: false, code: 'KeyL' }), 'key.reservedBrowser');
  assert.equal(reservedReason({ ctrl: true, shift: false, alt: false, code: 'KeyO' }), 'key.reservedBrowser');
  assert.equal(reservedReason({ ctrl: false, shift: false, alt: false, code: 'Escape' }), 'key.reservedFixed');
  assert.equal(reservedReason({ ctrl: true, shift: false, alt: true, code: 'KeyH' }), '');
  const ev = { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, code: 'KeyU' };
  assert.deepEqual(eventToBinding(ev), { ctrl: true, shift: false, alt: false, code: 'KeyU' });
  const merged = normalizeBindings({ grid: { ctrl: false, shift: false, alt: false, code: 'KeyH' }, bogus: 1, undo: { code: 42 } });
  assert.equal(merged.grid.code, 'KeyH');
  assert.equal(merged.undo.code, 'KeyZ');
  assert.equal(merged.bogus, undefined);
  const dup = normalizeBindings({ grid: { ctrl: false, shift: false, alt: false, code: 'KeyZ' } });
  const conflicts = listBindingConflicts(dup);
  assert.equal(conflicts.length, 1);
  assert.deepEqual(conflicts[0].actions.sort(), ['accurateMove', 'grid']);
});

test('物件放置：保存坐标不能超出 GM8 四字符范围 -999..61999', () => {
  // 敌人 1 的坐标补正为 [16,16]：编辑器坐标 -1000 保存为 -984，仍合法
  assert.equal(isValidObjectPlacement(0, 1, -1000, 0), true);
  assert.equal(isValidObjectPlacement(0, 1, -1016, 0), false);
  assert.equal(isValidObjectPlacement(0, 1, 320, -1015), true);
  assert.equal(isValidObjectPlacement(0, 1, 320, -1016), false);
  // 无偏移物件直接受 -999..61999 限制
  assert.equal(isValidObjectPlacement(1, 1, -999, -999), true);
  assert.equal(isValidObjectPlacement(1, 1, -1000, 0), false);
  assert.equal(isValidObjectPlacement(0, 1, 61983, 0), true);
  assert.equal(isValidObjectPlacement(0, 1, 61984, 0), false);
});

test('物件越界虚线：按保存坐标补正换算边界，未越界的轴不显示', () => {
  // 敌人 1 的补正为 [16,16]，编辑器边界为 -999-16 = -1015
  assert.deepEqual(storageLimitGuideLines(0, 1, -1016, 0), { x: -1015, y: null });
  assert.deepEqual(storageLimitGuideLines(0, 1, 320, -1016), { x: null, y: -1015 });
  // 无补正物件直接使用 -999 / 61999
  assert.deepEqual(storageLimitGuideLines(1, 1, -1000, 0), { x: -999, y: null });
  assert.deepEqual(storageLimitGuideLines(1, 1, -999, 0), { x: null, y: null });
  assert.deepEqual(storageLimitGuideLines(1, 1, 62000, 0), { x: 61999, y: null });
});

test('摆放镜头过渡使用三次缓动插值', () => {
  assert.equal(easeInOutCubic(0), 0);
  assert.equal(easeInOutCubic(0.5), 0.5);
  assert.equal(easeInOutCubic(1), 1);
  assert.equal(easeInOutCubic(-1), 0);
  assert.equal(easeInOutCubic(2), 1);
  assert.ok(easeInOutCubic(0.25) < 0.25);
  assert.ok(easeInOutCubic(0.75) > 0.75);
  assert.ok(Math.abs(easeInOutCubic(0.25) + easeInOutCubic(0.75) - 1) < 1e-9);
  assert.deepEqual(interpolateCubic({ x: 0, y: 100 }, { x: 200, y: -100 }, 0), { x: 0, y: 100 });
  assert.deepEqual(interpolateCubic({ x: 0, y: 100 }, { x: 200, y: -100 }, 0.5), { x: 100, y: 0 });
  assert.deepEqual(interpolateCubic({ x: 0, y: 100 }, { x: 200, y: -100 }, 1), { x: 200, y: -100 });
});

test('缩放以 100% 为停靠点：穿越 100% 时精确落在 1', () => {
  // 放大穿越 100%
  assert.equal(snapZoomScale(0.97, 1.13), 1);
  assert.equal(snapZoomScale(0.5, 1.5), 1);
  assert.equal(snapZoomScale(0.97, 1), 1);
  // 缩小穿越 100%
  assert.equal(snapZoomScale(1.2, 0.95), 1);
  assert.equal(snapZoomScale(1.16, 0.9985), 1);
  assert.equal(snapZoomScale(1.2, 1), 1);
  // 不穿越时保持比例；正好 100% 时正常离开
  assert.equal(snapZoomScale(0.5, 0.6), 0.6);
  assert.equal(snapZoomScale(1.2, 1.1), 1.1);
  assert.equal(snapZoomScale(1, 1.16), 1.16);
  assert.equal(snapZoomScale(1, 0.86), 0.86);
  // 仍受 0.05..4 限制
  assert.equal(snapZoomScale(0.05, 0.01), 0.05);
  assert.equal(snapZoomScale(4, 5), 4);
  // 浮点接近 1 归一，无效值回退
  assert.equal(snapZoomScale(1.0000000001, 0.9), 1);
  assert.equal(snapZoomScale(0.5, NaN), 0.5);
});

test('代码显示关闭时体检消息不暴露物品/标记编号', () => {
  const overlap = { key: 'check.overlap', vars: { cat: 2, code: '233', x: 96, y: 128, n: 2 } };
  assert.ok(formatIssue(overlap, 'zh', { showCode: true }).includes('233'));
  assert.ok(formatIssue(overlap, 'en', { showCode: true }).includes('233'));
  const zh = formatIssue(overlap, 'zh', { showCode: false });
  assert.ok(!zh.includes('233'));
  assert.ok(zh.includes('重叠'));
  const en = formatIssue(overlap, 'en', { showCode: false });
  assert.ok(!en.includes('233'));
  assert.ok(en.includes('overlaps'));
  // 默认保持旧行为（显示编号）；缺起始点/通关器时不再附带标记编号
  assert.ok(formatIssue(overlap, 'zh').includes('233'));
  assert.equal(formatIssue({ key: 'check.noStart' }, 'zh', { showCode: false }), '缺少起始点');
  assert.equal(formatIssue({ key: 'check.noExit' }, 'en', { showCode: false }), 'Missing level exit');
});

test('底部状态栏模式优先级：平移 > 选区 > 删除 > 填充 > 摆放', () => {
  assert.deepEqual(statusModeState(), { key: 'place', selectionMode: null });
  assert.deepEqual(statusModeState({ deleteMode: true }), { key: 'delete', selectionMode: null });
  assert.deepEqual(statusModeState({ selectionActive: true, selectionMode: 'full', deleteMode: true }), { key: 'select', selectionMode: 'FULL' });
  assert.deepEqual(statusModeState({ panMode: true, selectionActive: true, deleteMode: true }), { key: 'pan', selectionMode: null });
  assert.deepEqual(statusModeState({ selectionActive: true, selectionMode: '' }), { key: 'select', selectionMode: 'ANY' });
  assert.deepEqual(statusModeState({ fillMode: 'rect' }), { key: 'fillRect', selectionMode: null });
  assert.deepEqual(statusModeState({ fillMode: 'bucket' }), { key: 'fillBucket', selectionMode: null });
  assert.deepEqual(statusModeState({ fillMode: 'bucket', panMode: true }), { key: 'pan', selectionMode: null });
});

test('矩形填充与油漆桶：范围裁剪、4 邻域连通与超大区域保护', () => {
  assert.equal(FILL_MAX_CELLS, 100000);
  assert.deepEqual(normalizeFillRect(5, 4, 2, 1, 10, 8), { x1: 2, y1: 1, x2: 5, y2: 4, width: 4, height: 4 });
  assert.deepEqual(normalizeFillRect(-3, -2, 99, 99, 10, 8), { x1: 0, y1: 0, x2: 9, y2: 7, width: 10, height: 8 });
  assert.equal(normalizeFillRect(0, 0, 1, 1, 0, 8), null);

  const rows = ['111', '101', '111'];
  const get = (x, y) => Number(rows[y][x]);
  let result = floodFillCells({ cols: 3, rows: 3, startX: 1, startY: 1, getCell: get });
  assert.equal(result.truncated, false);
  assert.deepEqual(result.cells, [[1, 1]]);
  result = floodFillCells({ cols: 3, rows: 3, startX: 0, startY: 0, getCell: get });
  assert.equal(result.truncated, false);
  assert.equal(result.cells.length, 8);

  // 只按上下左右 4 邻域连通，斜向同值格不相连
  const diagonal = ['10', '01'];
  result = floodFillCells({ cols: 2, rows: 2, startX: 0, startY: 0, getCell: (x, y) => Number(diagonal[y][x]) });
  assert.deepEqual(result.cells, [[0, 0]]);
  // 越界起点不填充
  result = floodFillCells({ cols: 3, rows: 3, startX: 3, startY: 0, getCell: get });
  assert.deepEqual(result.cells, []);
  // 超过上限时取消并返回 truncated；刚好等于上限则保留
  const zero = () => 0;
  result = floodFillCells({ cols: 3, rows: 2, startX: 0, startY: 0, getCell: zero, maxCells: 4 });
  assert.equal(result.truncated, true);
  assert.deepEqual(result.cells, []);
  result = floodFillCells({ cols: 3, rows: 2, startX: 0, startY: 0, getCell: zero, maxCells: 6 });
  assert.equal(result.truncated, false);
  assert.equal(result.cells.length, 6);
});

test('填充工具仅在当前工具为方块时显示（模仿者不算方块）', () => {
  assert.equal(shouldShowFillTools({ kind: 'block', id: 1 }), true);
  assert.equal(shouldShowFillTools({ kind: 'object', cat: 1, code: 42 }), false);
  assert.equal(shouldShowFillTools({ kind: 'object', cat: 0, code: 1 }), false);
  assert.equal(shouldShowFillTools({ kind: 'object', cat: 2, code: 1 }), false);
  assert.equal(shouldShowFillTools({ kind: 'pipe' }), false);
  assert.equal(shouldShowFillTools({ kind: 'eraser' }), false);
  assert.equal(shouldShowFillTools(null), false);
});

test('橡皮擦分类：默认跟随进入前的工具，按类别匹配物件', () => {
  assert.deepEqual(ERASER_MODES, ['block', 'enemy', 'scenery', 'mark', 'bonus', 'pipe', 'all']);
  assert.equal(normalizeEraserMode('unknown'), 'block');
  assert.equal(eraserModeForTool({ kind: 'block', id: 1 }), 'block');
  assert.equal(eraserModeForTool({ kind: 'object', cat: 0, code: 1 }), 'enemy');
  assert.equal(eraserModeForTool({ kind: 'object', cat: 1, code: 42 }), 'scenery');
  assert.equal(eraserModeForTool({ kind: 'object', cat: 2, code: 18 }), 'mark');
  assert.equal(eraserModeForTool({ kind: 'object', cat: 3, code: 1 }), 'bonus');
  assert.equal(eraserModeForTool({ kind: 'pipe' }), 'pipe');
  assert.equal(eraserModeForTool(null), 'block');
  assert.equal(eraserMatchesItem('all', { cat: 0, code: 1 }), true);
  assert.equal(eraserMatchesItem('block', { cat: 0, code: 1 }), false);
  assert.equal(eraserMatchesItem('enemy', { cat: 0, code: 1 }), true);
  assert.equal(eraserMatchesItem('enemy', { cat: 1, code: 42 }), false);
  assert.equal(eraserMatchesItem('scenery', { cat: 1, code: 42 }), true);
  assert.equal(eraserMatchesItem('mark', { cat: 2, code: 18 }), true);
  assert.equal(eraserMatchesItem('mark', { cat: 4, code: null }), false);
  assert.equal(eraserMatchesItem('bonus', { cat: 3, code: 1 }), true);
  assert.equal(eraserMatchesItem('pipe', { cat: 4, code: null }), true);
  assert.equal(eraserMatchesItem('pipe', { cat: 2, code: 18 }), false);
});

test('Service Worker 图片缓存：缓存优先、仅处理本站图片、清理旧版本缓存', async () => {
  const swSource = fs.readFileSync(path.join(HERE, '..', 'sw.js'), 'utf8');
  const listeners = {};
  const store = new Map();
  const makeCache = () => {
    const entries = new Map();
    return {
      entries,
      async match(key) { return entries.get(typeof key === 'string' ? key : key.url); },
      async put(key, response) { entries.set(typeof key === 'string' ? key : key.url, response); },
      async keys() { return [...entries.keys()].map((url) => ({ url })); },
    };
  };
  store.set('smwp-images-v0', makeCache());
  store.set('unrelated-cache', makeCache());
  const caches = {
    async open(name) { if (!store.has(name)) store.set(name, makeCache()); return store.get(name); },
    async keys() { return [...store.keys()]; },
    async delete(name) { return store.delete(name); },
  };
  let fetchCount = 0;
  const fetchMock = async (request) => {
    fetchCount += 1;
    const url = typeof request === 'string' ? request : request.url;
    return new Response('bytes:' + url, { status: 200 });
  };
  let skipped = false;
  let claimed = false;
  const self = {
    location: { origin: 'https://example.test', href: 'https://example.test/sw.js' },
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting() { skipped = true; },
    clients: { claim: async () => { claimed = true; } },
  };
  const context = vm.createContext({ self, caches, fetch: fetchMock, Response, URL });
  vm.runInContext(swSource, context);
  listeners.install();
  assert.equal(skipped, true);
  let activatePromise;
  listeners.activate({ waitUntil(promise) { activatePromise = promise; } });
  await activatePromise;
  assert.equal(claimed, true);
  assert.equal(store.has('smwp-images-v0'), false);
  assert.equal(store.has('unrelated-cache'), true);
  const runFetch = (request) => {
    let responded = null;
    listeners.fetch({ request, respondWith(promise) { responded = promise; } });
    return responded;
  };
  const imageRequest = {
    method: 'GET',
    url: 'https://example.test/smwp-web-editor/assets/sprites/s_water/0.png',
    destination: 'image',
  };
  assert.equal((await runFetch(imageRequest)).status, 200);
  assert.equal(fetchCount, 1);
  assert.equal((await runFetch(imageRequest)).status, 200);
  assert.equal(fetchCount, 1, '第二次请求应直接命中缓存');
  assert.equal(runFetch({ method: 'GET', url: 'https://example.test/js/app.js', destination: 'script' }), null);
  assert.equal(runFetch({ method: 'GET', url: 'https://other.test/assets/a.png', destination: 'image' }), null);
  let messagePromise;
  listeners.message({
    data: {
      type: 'smwp-cache-images',
      urls: [
        'https://example.test/smwp-web-editor/img/icon.png',
        'https://example.test/js/app.js',
        'https://other.test/img/x.png',
      ],
    },
    waitUntil(promise) { messagePromise = promise; },
  });
  await messagePromise;
  assert.equal(fetchCount, 2);
  const warmCache = store.get('smwp-images-v1');
  assert.ok(await warmCache.match('https://example.test/smwp-web-editor/img/icon.png'));
  assert.equal(await warmCache.match('https://example.test/js/app.js'), undefined);
  assert.equal(await warmCache.match('https://other.test/img/x.png'), undefined);
});

test('模仿者切换按钮仅在方块或模仿者工具下显示', () => {
  assert.equal(shouldShowImitatorToggle({ kind: 'block', id: 1 }), true);
  assert.equal(shouldShowImitatorToggle({ kind: 'object', cat: 1, code: 42 }), true);
  assert.equal(shouldShowImitatorToggle({ kind: 'object', cat: 0, code: 1 }), false);
  assert.equal(shouldShowImitatorToggle({ kind: 'object', cat: 1, code: 1 }), false);
  assert.equal(shouldShowImitatorToggle({ kind: 'pipe' }), false);
  assert.equal(shouldShowImitatorToggle({ kind: 'eraser' }), false);
  assert.equal(shouldShowImitatorToggle(null), false);
});
