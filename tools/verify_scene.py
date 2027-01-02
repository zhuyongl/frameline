"""在 CPU 上用内置缩略图做真实 MobileCLIP 检索，导出双端同图对照数据。"""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image

from template_builder.embed import MobileClipEncoder
from template_builder.types import LoadedImage


APP = Path(__file__).resolve().parents[1] / "app"


def verify():
    models = json.loads((APP / "scripts/android-models.json").read_text("utf8"))
    spec = next(m for m in models if m["name"] == "mobileclip_s0_vision.onnx")
    model = APP / "assets/models" / spec["name"]
    if hashlib.sha256(model.read_bytes()).hexdigest() != spec["sha256"]:
        raise ValueError("MobileCLIP checksum mismatch")
    folder = APP / "assets/templates"
    index = (folder / "templates.json").read_bytes()
    items = json.loads(index)
    pool = np.array([item["bgEmbedding"] for item in items], dtype=np.float32)
    if pool.shape != (28, 512) or not np.allclose(np.linalg.norm(pool, axis=1), 1, atol=.01):
        raise ValueError("invalid template embeddings")
    rows = []
    with MobileClipEncoder(model) as encoder:
        blank = np.zeros((256, 256, 3), dtype=np.uint8)
        probe = encoder.encode(LoadedImage(model, 256, 256, blank))
        for component, expected in spec["probe"]["normalized"].items():
            if not abs(probe[int(component)] - expected) < spec["probe"]["tolerance"]:
                raise ValueError("MobileCLIP startup probe mismatch")
        for item in items:
            path = folder / item["thumbUri"]
            with Image.open(path) as source:
                rgb = np.asarray(source.convert("RGB"))
                vector = encoder.encode(LoadedImage(path, source.width, source.height, rgb))
            scores = pool @ np.asarray(vector, dtype=np.float32)
            top = [items[i]["id"] for i in np.argsort(-scores, kind="stable")[:3]]
            rows.append(dict(id=item["id"], sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                             embedding=vector, top3=top))
    hits = sum(row["id"] in row["top3"] for row in rows)
    print(f"Desktop thumbnail retrieval: {hits}/{len(rows)} self hits in Top-3")
    if len({r["top3"][0] for r in rows}) == 1 or hits != len(items):
        raise ValueError("constant or unrelated retrieval")
    return dict(model=spec["sha256"], index=hashlib.sha256(index).hexdigest(), rows=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    result = verify()
    if args.output:
        args.output.write_text(json.dumps(result, allow_nan=False), encoding="utf8")
