import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  Level, decodeCoord, encodeCoord, decodeBlockPair, encodeBlock,
  decodeLevelFile, encodeLevelFile, validateLevel, CURRENT_VERSION,
} from '../js/level.js';
import { readExtra, writeExtra, toEditor, toStored } from '../js/items.js';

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

test('修改地形 / 添加物件后能重新解析', async () => {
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

test('全景图特殊素材清单包含 GM82 精灵库', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'js', 'manifest.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(src, sandbox);
  const banks = sandbox.window.SMWP_MANIFEST.banks;
  const required = [
    's_roto', 's_troopagoldfly', 's_fishlabel', 's_swimfishbegin', 's_swimfishend',
    's_flyfishbegin', 's_flyfishend', 's_spike', 's_mfc', 's_troopashell', 's_trooparedshell',
    's_troopablueshell', 's_troopashellgold', 's_buzzyshell', 's_spinyshell',
    's_enemiesblock2', 's_enemiesblock3', 's_platforms', 's_platformlabels',
  ];
  for (const bank of required) assert.ok(banks[bank] && banks[bank].frames > 0, `缺少 ${bank}`);
});
