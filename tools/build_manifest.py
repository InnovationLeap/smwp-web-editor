#!/usr/bin/env python3
"""由 GM82 工程导出的源数据生成 Web Editor 用的素材清单。

输入（相对仓库根目录）：
  source/blocks_palette_data.gml          方块面板 5 页 84 格 -> 方块编号 + 中文名
  source/blocks_sheet_build.gml           大表布局（12 列、每页 1 空行 + 7 行）与别名表（当前脚本内置别名）
  source/background_table_init.gml        背景 id -> 图层表
  source/names.md                         物品中文名对照表（从 AGENTS.md 摘录）
  assets/sprites/<bank>/sprite.txt        frames / origin
  assets/backgrounds/<name>.png           背景图尺寸

输出：
  js/manifest.js   window.SMWP_MANIFEST = {...}
"""
from __future__ import annotations

import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                    # 仓库根目录
OUT = HERE.parent / "js" / "manifest.js"

PALETTE_GML = ROOT / "source" / "blocks_palette_data.gml"
BG_TABLE_GML = ROOT / "source" / "background_table_init.gml"
AGENTS_MD = ROOT / "source" / "names.md"
SPRITES = ROOT / "assets" / "sprites"
BACKGROUNDS = ROOT / "assets" / "backgrounds"

BANKS = [
    "s_blocks_sheet", "s_enemiesbank", "s_edbonusbank", "s_sceneriesbank",
    "s_markersbank", "s_markersbank2", "s_markersbank3", "s_markersbank4",
    "s_checkpoint", "s_sealroof", "s_scrollcenter", "s_onlyyou",
    "s_platforms", "s_platformlabels", "s_pointblock5", "s_pointblock6",
    "s_yinyang", "s_ice", "s_ledge", "s_waterchanger", "s_waterbegin",
    "s_waterend", "s_bgmchange", "s_weathericon", "s_tankwheel",
    "s_flamegun", "s_flameguncycleb",
]

# blocks_sheet_build.gml 末尾的历史编号别名
ALIASES = {7: 17, 8: 18, 31: 30, 43: 42, 60: 4, 82: 80, 210: 21}


def parse_palette():
    text = PALETTE_GML.read_text(encoding="utf-8")
    pages = [[0] * 84 for _ in range(5)]
    labels: dict[int, str] = {}
    page = 0
    row = 0
    for line in text.splitlines():
        m = re.match(r"\s*_p\s*=\s*(\d+)\s*;\s*_r\s*=\s*(\d+)", line)
        if m:
            page, row = int(m.group(1)), int(m.group(2))
            continue
        m = re.match(r"\s*_r\s*=\s*(\d+)\s*;", line)
        if m:
            row = int(m.group(1))
            continue
        m = re.match(
            r"\s*global\.blocks_palette\[_p,\s*_r\s*\*\s*12\s*\+\s*(\d+)\]\s*=\s*(\d+)\s*;\s*(?://\s*(.*))?$",
            line,
        )
        if not m:
            continue
        col, block_id, label = int(m.group(1)), int(m.group(2)), (m.group(3) or "").strip()
        if col >= 12 or block_id <= 0:
            continue
        pages[page][row * 12 + col] = block_id
        if label:
            labels.setdefault(block_id, label)
    return pages, labels


def parse_agents_names():
    """从 names.md 的三张表提取 3 位代码 -> 中文名。"""
    names: dict[str, str] = {}
    if not AGENTS_MD.exists():
        return names
    text = AGENTS_MD.read_text(encoding="utf-8")
    for line in text.splitlines():
        m = re.match(r"\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([0-9/]+)\s*\|", line)
        if not m:
            continue
        obj, cn, codes = m.group(1), m.group(2), m.group(3)
        if obj.strip() in ("本地对象", "本地对象", "---"):
            continue
        if cn.strip() in ("中文名称", "---"):
            continue
        for code in codes.split("/"):
            code = code.strip()
            if code.isdigit() and 1 <= int(code) <= 999:
                names[code.zfill(3)] = cn.strip()
    return names


def parse_backgrounds():
    """解析 background_table_init.gml 的 bg_addrow 调用，得到 id -> 图层行。"""
    from PIL import Image

    table: dict[str, list[dict]] = {}
    if not BG_TABLE_GML.exists():
        return table, {}

    pattern = re.compile(
        r"r\s*=\s*bg_addrow\(\s*([^)]+?)\s*\)\s*;",
        re.S,
    )
    for m in pattern.finditer(BG_TABLE_GML.read_text(encoding="utf-8")):
        args = [a.strip() for a in m.group(1).split(",")]
        if len(args) < 12:
            continue
        try:
            bg_id = int(args[1])
            layer = int(args[2])
            sprite = args[3]
            vtiled = int(args[4])
            y_mode = int(args[5])
            y_value = float(args[6])
            x_mode = int(args[7])
            parallax = float(args[8])
            drift = float(args[9])
            alpha = float(args[10])
            scale = int(args[11])
        except ValueError:
            continue
        table.setdefault(str(bg_id), []).append({
            "lay": layer,
            "spr": sprite,
            "vt": vtiled,
            "yMode": y_mode,
            "yValue": y_value,
            "xMode": x_mode,
            "k": parallax,
            "d": drift,
            "alpha": alpha,
            "scale": scale,
        })

    sizes: dict[str, dict] = {}
    for name in {row["spr"] for rows in table.values() for row in rows}:
        path = BACKGROUNDS / f"{name}.png"
        if not path.exists():
            continue
        with Image.open(path) as im:
            sizes[name] = {"w": im.width, "h": im.height}
    return table, sizes


def parse_sprite(bank: str):
    txt = SPRITES / bank / "sprite.txt"
    if not txt.exists():
        return None
    data = {}
    for line in txt.read_text(encoding="utf-8", errors="replace").splitlines():
        if "=" not in line:
            continue
        k, v = line.split("=", 1)
        try:
            data[k.strip()] = int(v.strip())
        except ValueError:
            pass
    frames = data.get("frames", 1)
    # 列表里可能缺帧文件，按实际存在的 0.png... 计数
    exist = sum(1 for i in range(frames) if (SPRITES / bank / f"{i}.png").exists())
    return {
        "frames": frames,
        "available": exist,
        "origin": [data.get("origin_x", 0), data.get("origin_y", 0)],
    }


def parse_frame_boxes(bank: str, frames: int):
    """返回 (图像尺寸, 每帧内容包围盒列表)。调色板按包围盒裁剪，避免 320x372 画布里只占 32px 的图标缩成一点。"""
    from PIL import Image

    size = None
    boxes = []
    for i in range(frames):
        path = SPRITES / bank / f"{i}.png"
        if not path.exists():
            boxes.append(None)
            continue
        with Image.open(path) as im:
            if size is None:
                size = [im.width, im.height]
            rgba = im.convert("RGBA")
            boxes.append(list(rgba.getbbox()) if rgba.getbbox() else None)
    return size, boxes


def main():
    pages, block_labels = parse_palette()
    cells: dict[str, dict] = {}
    for p, page in enumerate(pages):
        for idx, block_id in enumerate(page):
            if block_id <= 0 or str(block_id) in cells:
                continue
            r, c = divmod(idx, 12)
            cells[str(block_id)] = {
                "x": c * 32,
                "y": (p * 8 + 1 + r) * 32,
                "label": block_labels.get(block_id, ""),
            }
    for src, dst in ALIASES.items():
        if str(dst) in cells and str(src) not in cells:
            cells[str(src)] = dict(cells[str(dst)])

    banks = {}
    bank_sizes = {}
    bank_boxes = {}
    for bank in BANKS:
        info = parse_sprite(bank)
        if not info:
            continue
        banks[bank] = info
        if bank != "s_blocks_sheet":
            size, boxes = parse_frame_boxes(bank, info["frames"])
            bank_sizes[bank] = size
            bank_boxes[bank] = boxes

    bg_table, bg_sizes = parse_backgrounds()

    names = parse_agents_names()
    # 常用标记/奖励的补充名（AGENTS 表未覆盖或代码不同）
    names.update({
        "217": "通关器", "219": "起始点", "220": "中途点", "223": "强制卷轴",
        "225": "运输桥", "226": "信息砖", "227": "开关砖", "228": "阴阳砖（阴）",
        "229": "阴阳砖（阳）", "230": "冰块", "231": "特殊实心块",
        "232": "流体控制", "233": "场景控制", "234": "镜头控制",
        "242": "模仿者", "301": "火力花", "302": "甜菜", "303": "绿果",
        "304": "无敌星", "305": "绿蘑菇", "306": "毒蘑菇", "313": "问号砖",
        "314": "隐藏砖", "315": "砖头", "316": "金砖", "317": "金砖",
        "318": "金币", "326": "浣熊叶",
    })

    manifest = {
        "generatedFrom": "scripts/blocks_palette_data.gml + scripts/background_table_init.gml + sprites/*/sprite.txt + names.md",
        "blockSheet": banks.get("s_blocks_sheet", {"frames": 1, "origin": [0, 0]}),
        "blockPages": pages,
        "blockCells": cells,
        "banks": banks,
        "bankSizes": bank_sizes,
        "bankFrames": bank_boxes,
        "bgTable": bg_table,
        "bgs": bg_sizes,
        "names": names,
    }
    js = "// 由 tools/build_manifest.py 生成，请勿手改。\nwindow.SMWP_MANIFEST = " + \
        json.dumps(manifest, ensure_ascii=False, separators=(",", ":")) + ";\n"
    OUT.write_text(js, encoding="utf-8")
    print(f"wrote {OUT} ({len(js)} bytes), blocks={len(cells)}, banks={len(banks)}, "
          f"backgrounds={len(bg_table)} ids / {len(bg_sizes)} images, names={len(names)}")


if __name__ == "__main__":
    main()
