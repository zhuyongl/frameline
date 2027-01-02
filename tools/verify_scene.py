"""从包内缩略图重建或核验 TinyCLIP 索引，并输出同图检索和换景阈值对照。"""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageEnhance

from template_builder.constants import SCENE_VERSION, CLIP_IMAGE_SIZE
from template_builder.embed import TinyClipEncoder
from template_builder.types import LoadedImage


APP = Path(__file__).resolve().parents[1] / "app"


def replace_json(path, value):
    tmp = path.with_suffix(".json.part")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n", "utf8")
    tmp.replace(path)


def verify(rebuild=False):
    models = json.loads((APP / "scripts/android-models.json").read_text("utf8"))
    spec = next(m for m in models if m["task"] == "scene")
    model = APP / "assets/models" / spec["name"]
    if spec["version"] != SCENE_VERSION or hashlib.sha256(model.read_bytes()).hexdigest() != spec["sha256"]:
        raise ValueError("TinyCLIP version or checksum mismatch")
    folder = APP / "assets/templates"
    index = folder / "templates.json"
    items = json.loads(index.read_bytes())
    manifest_file = folder / "manifest.json"
    manifest = json.loads(manifest_file.read_bytes())
    photos = json.loads((folder / "attribution.json").read_bytes())["photos"]
    labels = {p["id"]: p["scene"] for p in photos}
    count = manifest["count"]
    if (count < 4 or len(items) != count or len(photos) != count or len(labels) != count
            or set(labels) != {item["id"] for item in items}):
        raise ValueError("Unexpected template inventory")
    rows, variations = [], []
    with TinyClipEncoder(model) as encoder:
        blank = np.zeros((1, 3, CLIP_IMAGE_SIZE, CLIP_IMAGE_SIZE), dtype=np.float32)
        probe = encoder.run_tensor(blank)
        for component, expected in spec["probe"]["normalized"].items():
            if not abs(probe[int(component)] - expected) < spec["probe"]["tolerance"]:
                raise ValueError("TinyCLIP startup probe mismatch")
        for item in items:
            path = folder / item["thumbUri"]

            def encode(image):
                return encoder.encode(LoadedImage(path, image.width, image.height, np.asarray(image)))

            with Image.open(path) as source:
                image = source.convert("RGB")
                vector = encode(image)
                # 小幅重构图、曝光改变和镜像应尽量保持当前推荐。
                dx, dy = image.width // 20, image.height // 20
                for alt in [image.crop((dx, dy, image.width-dx, image.height-dy)),
                            ImageEnhance.Brightness(image).enhance(.8),
                            image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)]:
                    variations.append(float(np.dot(encode(alt), vector)))
            rows.append(dict(id=item["id"], sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                             embedding=vector))
            if rebuild:
                item.update(bgEmbedding=vector, embeddingVersion=SCENE_VERSION)
    if rebuild:
        manifest.pop("realMobileClipEmbeddings", None)
        manifest.update(embeddingModel="tinyclip-8m-int8-vision-onnx", embeddingVersion=SCENE_VERSION,
                        realTinyClipEmbeddings=True)
    if manifest.get("embeddingVersion") != SCENE_VERSION or any(
            item.get("embeddingVersion") != SCENE_VERSION for item in items):
        raise ValueError("Template version mismatch")
    pool = np.asarray([item["bgEmbedding"] for item in items], dtype=np.float32)
    if pool.shape != (count, 512) or not np.allclose(np.linalg.norm(pool, axis=1), 1, atol=.001):
        raise ValueError("Invalid embeddings")
    hits, different = 0, []
    for i, row in enumerate(rows):
        scores = pool @ np.asarray(row["embedding"], dtype=np.float32)
        order = np.argsort(-scores, kind="stable")
        if scores[i] < .97 or order[0] != i:
            raise ValueError(f"Stale embedding: {row['id']}")
        row["top3"] = [items[j]["id"] for j in order[:3]]
        row["otherTop3"] = [items[j]["id"] for j in order[1:4]]
        hits += any(labels[j] == labels[row["id"]] for j in row["otherTop3"])
        different.extend(float(scores[j]) for j in range(i) if labels[items[j]["id"]] != labels[row["id"]])
    if hits * 28 < 26 * count:
        raise ValueError(f"Leave-one-out Hit@3 regression: {hits}/{count}")
    stats = {k: np.percentile(v, [0, 5, 50, 95, 100]).round(4).tolist()
             for k, v in [("changed", different), ("stable", variations)]}
    print(f"Self top-1: {count}/{count}, leave-one-out Hit@3: {hits}/{count}, min/p05/p50/p95/max:", stats)
    if rebuild:
        replace_json(index, items)
        replace_json(manifest_file, manifest)
    return dict(model=spec["sha256"], version=SCENE_VERSION, index=hashlib.sha256(index.read_bytes()).hexdigest(),
                hit3=hits, calibration=stats, rows=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--rebuild", action="store_true", help="仅更新内置模板向量和编码器版本")
    args = parser.parse_args()
    result = verify(args.rebuild)
    if args.output:
        args.output.write_text(json.dumps(result, allow_nan=False), encoding="utf8")
