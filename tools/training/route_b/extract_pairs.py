"""从个人收藏人像照拆出 (背景向量, 姿势关键点) 正样本对。"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parents[2]
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from training.common.groups import load_manifest, split_indices  # noqa: E402
from template_builder.embed import MobileClipEncoder  # noqa: E402
from template_builder.images import list_image_paths, load_image  # noqa: E402
from template_builder.models import default_cache_dir, resolve_clip_model, resolve_pose_model  # noqa: E402
from template_builder.pose import PoseLandmarkerEngine, detect_people, extract_pose  # noqa: E402


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="从个人照片提取双塔训练对")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True, help="分组与正例 CSV")
    parser.add_argument("--output", type=Path, default=Path("pairs.json"))
    parser.add_argument("--clip-model", type=Path)
    parser.add_argument("--pose-model", type=Path)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    images = list_image_paths(args.input)
    manifest = load_manifest(args.manifest, args.input, images)
    cache_dir = default_cache_dir()
    pose_model = resolve_pose_model(args.pose_model, cache_dir, download=True)
    clip_model = resolve_clip_model(args.clip_model, cache_dir, download=True)
    rows = []
    with PoseLandmarkerEngine(pose_model) as engine:
        encoder = MobileClipEncoder(clip_model)
        for path in images:
            image = load_image(path)
            detection = detect_people(image, engine)
            pose = extract_pose(image, detection)
            if pose is None:
                continue
            embedding = encoder.encode(image)
            rows.append(
                {
                    **manifest[path.relative_to(args.input).as_posix()],
                    "sceneEmbedding": [float(v) for v in embedding],
                    "keypoints": pose.skeleton,
                }
            )
            print(f"提取 {path.name}")
    split_indices(rows)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    print(f"写出 {len(rows)} 对到 {args.output}")


if __name__ == "__main__":
    main()
