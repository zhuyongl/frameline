"""用 MobileCLIP-S0 把 CADB / 本地照片编成打分头训练 JSON。"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parents[2]
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from template_builder.embed import MobileClipEncoder  # noqa: E402
from template_builder.images import load_image  # noqa: E402
from template_builder.models import default_cache_dir, resolve_clip_model  # noqa: E402


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="编码构图打分样本")
    parser.add_argument("--images", type=Path, required=True, help="图片目录")
    parser.add_argument("--scores", type=Path, help="CSV: filename,score（1~5 或 0~1）")
    parser.add_argument("--output", type=Path, default=Path("embeddings.json"))
    parser.add_argument("--clip-model", type=Path)
    return parser.parse_args()


def load_scores(path: Path | None) -> dict[str, float]:
    if path is None:
        return {}
    mapping: dict[str, float] = {}
    with path.open(encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            name = row.get("filename") or row.get("image") or row.get("file")
            raw = row.get("score") or row.get("mos") or row.get("mean")
            if not name or raw is None:
                continue
            value = float(raw)
            mapping[name] = value / 5.0 if value > 1.0 else value
    return mapping


def main() -> None:
    args = parse_args()
    scores = load_scores(args.scores)
    encoder = MobileClipEncoder(resolve_clip_model(args.clip_model, default_cache_dir(), download=True))
    rows = []
    for path in sorted(args.images.rglob("*")):
        if path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
            continue
        image = load_image(path)
        embedding = encoder.encode(image)
        score = scores.get(path.name, scores.get(path.stem, 0.7))
        rows.append({"file": path.name, "embedding": [float(v) for v in embedding], "score": float(score)})
        print(f"编码 {path.name}")
    args.output.write_text(json.dumps(rows), encoding="utf-8")
    print(f"写出 {len(rows)} 条到 {args.output}")


if __name__ == "__main__":
    main()
