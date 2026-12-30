#!/usr/bin/env python3
"""把 tools/build_templates.py 生成的个人模板包同步进 App 资源目录。"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "app" / "assets" / "templates" / "user"
THUMBS_TS = ROOT / "app" / "src" / "storage" / "userThumbs.ts"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="同步个人离线模板包到定格线 App。")
    parser.add_argument("--input", required=True, help="含 templates.json 与 thumbs/ 的模板包目录")
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT), help="App 内个人模板资源目录")
    return parser.parse_args()


def write_thumbs_ts(thumb_files: list[Path]) -> None:
    lines = [
        "import type { ImageSourcePropType } from 'react-native';",
        "",
        "/** 由 tools/sync_user_pack.py 生成。默认空包，避免 Metro 静态资源缺失。 */",
        "export const USER_TEMPLATE_THUMBS: Record<string, ImageSourcePropType> = {",
    ]
    for thumb in thumb_files:
        template_id = thumb.stem
        rel = f"../../assets/templates/user/thumbs/{thumb.name}"
        lines.append(f"  '{template_id}': require('{rel}'),")
    lines.append("};")
    lines.append("")
    THUMBS_TS.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    args = parse_args()
    source = Path(args.input).expanduser().resolve()
    output = Path(args.output).expanduser().resolve()
    templates_path = source / "templates.json"
    thumbs_dir = source / "thumbs"
    if not templates_path.is_file():
        raise SystemExit(f"找不到 {templates_path}")
    payload = json.loads(templates_path.read_text(encoding="utf-8"))
    if not isinstance(payload, list):
        raise SystemExit("templates.json 必须是模板数组")

    if output.exists():
        shutil.rmtree(output)
    output.mkdir(parents=True, exist_ok=True)
    (output / "thumbs").mkdir(parents=True, exist_ok=True)
    shutil.copy2(templates_path, output / "templates.json")
    copied: list[Path] = []
    if thumbs_dir.is_dir():
        for thumb in sorted(thumbs_dir.iterdir()):
            if thumb.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
                continue
            target = output / "thumbs" / thumb.name
            shutil.copy2(thumb, target)
            copied.append(target)
    write_thumbs_ts(copied)
    print(f"已同步 {len(payload)} 个模板到 {output}")
    print(f"已更新 {THUMBS_TS}")


if __name__ == "__main__":
    main()
