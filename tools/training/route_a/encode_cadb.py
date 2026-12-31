"""用 MobileCLIP-S0 把 CADB / 本地照片编成打分头训练 JSON。"""

from __future__ import annotations

import argparse
import csv
import json
import math
import sys
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parents[2]
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from template_builder.embed import MobileClipEncoder  # noqa: E402
from training.common.groups import load_manifest, split_indices  # noqa: E402
from template_builder.images import list_image_paths, load_image  # noqa: E402
from template_builder.models import default_cache_dir, resolve_clip_model  # noqa: E402


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="编码构图打分样本")
    parser.add_argument("--images", type=Path, required=True, help="图片目录")
    parser.add_argument("--scores", type=Path, required=True, help="CSV: filename,score")
    parser.add_argument("--score-scale", choices=["1-5", "0-1"], required=True, help="整个来源的原始量纲")
    parser.add_argument("--manifest", type=Path, required=True, help="分组 CSV")
    parser.add_argument("--output", type=Path, default=Path("embeddings.json"))
    parser.add_argument("--clip-model", type=Path)
    return parser.parse_args()


def load_scores(path: Path, scale: str) -> dict[str, float]:
    if scale not in ("1-5", "0-1"):
        raise ValueError("请声明来源量纲 1-5 或 0-1")
    scores = {}
    seen = set()
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            name = (row.get("filename") or row.get("image") or row.get("file") or "").strip().replace("\\", "/")
            if not name or name in seen:
                raise ValueError(f"空白或重复评分文件名: {name}")
            seen.add(name)
            raw = (row.get("score") or row.get("mos") or row.get("mean") or "").strip()
            if not raw:
                continue
            value = float(raw)
            if scale == "1-5":
                value = (value - 1) / 4
            if not math.isfinite(value) or not 0 <= value <= 1:
                raise ValueError(f"{name} 评分不符合 {scale}: {raw}")
            scores[name] = value
    return scores


def match_scores_to_manifest(manifest: dict[str, dict], scores: dict[str, float]) -> tuple[list[dict], list[str]]:
    extra = sorted(scores.keys() - manifest.keys())
    if extra:
        raise ValueError(f"评分 CSV 包含未匹配到清单/图片目录的文件（请检查相对路径）: {extra[:5]}")
    rows = []
    missing = []
    for name, metadata in manifest.items():
        if name not in scores:
            missing.append(name)
            continue
        rows.append({**metadata, "score": scores[name]})
    return rows, missing


def main() -> None:
    args = parse_args()
    scores = load_scores(args.scores, args.score_scale)
    images = list_image_paths(args.images)
    manifest = load_manifest(args.manifest, args.images, images)
    rows, missing = match_scores_to_manifest(manifest, scores)
    for name in missing:
        print(f"跳过缺分图片: {name}", file=sys.stderr)
    split_indices(rows)
    encoder = MobileClipEncoder(resolve_clip_model(args.clip_model, default_cache_dir(), download=True))
    for row in rows:
        image = load_image(args.images / row["file"])
        row["embedding"] = [float(v) for v in encoder.encode(image)]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(rows), encoding="utf-8")
    print(f"写出 {len(rows)} 条到 {args.output}，缺分隔离 {len(missing)} 条")


if __name__ == "__main__":
    main()
