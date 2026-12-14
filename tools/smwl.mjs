#!/usr/bin/env node
/*
 * smwl.mjs —— 无头关卡工具（不需要 GM8.2 IDE）
 *
 * 用法：
 *   node tools/smwl.mjs info  <关卡...>        头部 / 物件统计
 *   node tools/smwl.mjs check <关卡...>        关卡体检（退出码 1 = 有错误）
 *   node tools/smwl.mjs dump  <关卡>           逐条打印物件
 *   node tools/smwl.mjs text  <关卡>           输出解压后的明文（.smwlx）
 *   node tools/smwl.mjs roundtrip <目录|文件...> 解析→序列化逐字节比对
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  Level, decodeLevelFile, validateLevel, formatIssue, CAT_LABEL, CURRENT_VERSION,
} from '../js/level.js';
import { toEditor, codeLabel, itemName } from '../js/items.js';

async function readLevel(file) {
  const bytes = new Uint8Array(fs.readFileSync(file));
  const { text, encoding, gzipped } = await decodeLevelFile(bytes, file);
  const level = Level.parse(text, file);
  level.encoding = encoding;
  level.gzipped = gzipped;
  return { level, text, encoding, gzipped };
}

function collectFiles(targets) {
  const out = [];
  for (const target of targets) {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      const walk = (dir, depth) => {
        if (depth > 6) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, entry.name);
          if (entry.isDirectory()) { if (!entry.name.startsWith('.')) walk(p, depth + 1); }
          else if (/\.(smwl|mfl|smwlx)$/i.test(entry.name)) out.push(p);
        }
      };
      walk(target, 0);
    } else {
      out.push(target);
    }
  }
  return out;
}

async function cmdInfo(files) {
  for (const file of files) {
    try {
      const { level, encoding, gzipped } = await readLevel(file);
      const counts = {};
      for (const it of level.items) counts[it.cat] = (counts[it.cat] || 0) + 1;
      const version = level.settings.has('version') ? level.settings.get('version').value : '无';
      console.log(`\n${file}`);
      console.log(`  格式 ${gzipped ? 'gzip' : '明文'} / 编码 ${encoding} / 版本 ${version}`);
      console.log(`  尺寸 ${level.width}x${level.height} px，网格 ${level.gridWidth}x${level.gridHeight}`);
      console.log(`  物件 ${level.items.length}：` + (Object.entries(counts).map(([c, n]) => `${CAT_LABEL[c] || c}=${n}`).join(' ') || '无'));
      const blocks = level.grid.reduce((sum, row) => sum + row.filter((v) => v > 0).length, 0);
      console.log(`  地形方块 ${blocks}`);
    } catch (err) {
      console.error(`${file}: ${err.message}`);
      process.exitCode = 1;
    }
  }
}

async function cmdCheck(files) {
  let bad = 0;
  for (const file of files) {
    try {
      const { level } = await readLevel(file);
      const result = validateLevel(level);
      const issues = [
        ...result.errors.map((m) => ['错误', formatIssue(m, 'zh')]),
        ...result.warns.map((m) => ['警告', formatIssue(m, 'zh')]),
        ...(level.warnings || []).map((m) => ['警告', formatIssue(m, 'zh')]),
      ];
      if (issues.length) {
        console.log(`\n${file}`);
        for (const [kind, msg] of issues) console.log(`  [${kind}] ${msg}`);
      } else {
        console.log(`OK ${file}`);
      }
      if (result.errors.length) bad++;
    } catch (err) {
      console.error(`${file}: ${err.message}`);
      bad++;
    }
  }
  if (bad) process.exitCode = 1;
}

async function cmdDump(files) {
  for (const file of files) {
    const { level } = await readLevel(file);
    console.log(`\n== ${file} (${level.items.length} 物件)`);
    for (const it of level.items) {
      const [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
      const name = itemName(it.cat, it.code);
      console.log(`  ${codeLabel(it.cat, it.code).padEnd(3)} ${String(CAT_LABEL[it.cat] || it.cat).padEnd(3)}`
        + ` stored=(${it.x},${it.y}) editor=(${ex},${ey})`
        + `${name ? ' ' + name : ''}${it.extra ? ' extra=' + it.extra : ''}`);
    }
  }
}

async function cmdText(files) {
  for (const file of files) {
    const { text } = await readLevel(file);
    process.stdout.write(text);
  }
}

async function cmdRoundtrip(files) {
  let ok = 0;
  let bad = 0;
  let skipped = 0;
  for (const file of files) {
    try {
      const { level, text } = await readLevel(file);
      const out = level.serialize();
      if (out === text) { ok++; continue; }
      bad++;
      let i = 0;
      while (i < Math.min(out.length, text.length) && out[i] === text[i]) i++;
      console.error(`MISMATCH ${file} @${i}`);
      console.error(`  original: ${JSON.stringify(text.slice(i, i + 60))}`);
      console.error(`  output  : ${JSON.stringify(out.slice(i, i + 60))}`);
    } catch (err) {
      skipped++;
    }
  }
  console.log(`roundtrip: ok=${ok} mismatch=${bad} skipped=${skipped} (SMWP ${CURRENT_VERSION})`);
  if (bad) process.exitCode = 1;
}

const [cmd, ...targets] = process.argv.slice(2);
if (!cmd || !targets.length) {
  console.log('用法: node tools/smwl.mjs <info|check|dump|text|roundtrip> <文件或目录...>');
  process.exit(2);
}
const files = collectFiles(targets);
switch (cmd) {
  case 'info': await cmdInfo(files); break;
  case 'check': await cmdCheck(files); break;
  case 'dump': await cmdDump(files); break;
  case 'text': await cmdText(files); break;
  case 'roundtrip': await cmdRoundtrip(files); break;
  default:
    console.error(`未知命令: ${cmd}`);
    process.exit(2);
}
