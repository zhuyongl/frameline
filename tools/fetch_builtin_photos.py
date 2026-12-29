#!/usr/bin/env python3
"""下载内置模板用的 Pexels 样片到 tools/raw_photos/。原图不提交 git。"""

from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
SOURCES = TOOLS_DIR / "builtin_sources.json"
RAW_DIR = TOOLS_DIR / "raw_photos"
USER_AGENT = "FrameLineTemplateBuilder/1.0 (offline sample fetch)"


def main() -> int:
    payload = json.loads(SOURCES.read_text(encoding="utf-8"))
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    failed = 0
    for photo in payload["photos"]:
        dest = RAW_DIR / photo["file"]
        if dest.exists() and dest.stat().st_size > 10_000:
            print(f"已存在 {dest.name}")
            continue
        print(f"下载 {photo['file']} <- {photo['downloadUrl']}")
        request = urllib.request.Request(photo["downloadUrl"], headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                data = response.read()
            if len(data) < 10_000:
                raise RuntimeError(f"文件过小 ({len(data)} bytes)")
            dest.write_bytes(data)
            print(f"  写入 {dest} ({len(data)} bytes)")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            print(f"  失败 {photo['file']}: {exc}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
