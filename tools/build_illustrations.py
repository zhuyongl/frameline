"""从已配对的正式漫画和透明线稿重建离线索引、Metro 映射与质量报告。"""
import hashlib
import json
from collections import Counter
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from template_builder.constants import SCENE_VERSION
from template_builder.embed import TinyClipEncoder
from template_builder.geometry import pose_is_plausible
from template_builder.pipeline import build_record
from template_builder.pose import PoseLandmarkerEngine, detect_people, extract_pose
from template_builder.schema import validate_template_spec
from template_builder.types import LoadedImage

APP = Path(__file__).resolve().parents[1] / "app"
ROOT = APP / "assets/templates"

# 逐图复核时，标记被桌面、衣裙遮挡或模型错认的关节。保留原坐标以便追溯。
HIDDEN = {
    "street-ink-12": range(13, 23),
    "outdoor-ink-10": range(13, 23),
    "outdoor-ink-11": range(13, 23),
    "outdoor-ink-12": range(13, 23),
    "cafe-ink-07": (23, 24),
    "cafe-ink-08": (23, 24),
    "cafe-ink-09": (23, 24),
    "night-ink-05": (25, 26),
    "night-ink-10": (13,),
    "night-ink-12": range(13, 23),
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(name, data):
    (ROOT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n", "utf8")


def check_pair(image, line, mask):
    """把分割边界到墨线的距离作为复查指标。衣摆、帽子、道具仍须目检。"""
    if line.mode != "RGBA" or image.size != line.size or image.size != (640, 960):
        raise ValueError("Expected matching 640 × 960 RGB and RGBA assets")
    alpha = np.asarray(line.getchannel("A"))
    ink = (alpha >= 96).astype("uint8")
    if not .003 < ink.mean() < .20 or np.mean(alpha < 16) < .75:
        raise ValueError("Missing strokes or non-transparent background")
    silhouette = (np.asarray(mask).squeeze() > .5).astype("uint8")
    edge = cv2.morphologyEx(silhouette, cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8))
    boundary = edge.astype(bool)
    if not boundary.any():
        raise ValueError("Empty segmentation")
    distances = cv2.distanceTransform(1 - ink, cv2.DIST_L2, 5)[boundary]
    median, p90 = np.percentile(distances, [50, 90])
    if median > 16 or p90 > 96:
        raise ValueError(f"Review alignment of {line.filename}: {median=}, {p90=}")
    return {"inkFraction": round(float(ink.mean()), 4), "medianPx": round(float(median), 1),
            "p90Px": round(float(p90), 1)}


def build():
    sources = json.loads((ROOT / "attribution.json").read_bytes())["photos"]
    models = json.loads((APP / "scripts/android-models.json").read_bytes())
    paths = {entry["task"]: APP / "assets/models" / entry["name"] for entry in models}
    for entry in models:
        if digest(paths[entry["task"]]) != entry["sha256"]:
            raise ValueError(entry["name"])
    records, report, invalid = [], [], []
    with PoseLandmarkerEngine(paths["pose"]) as detector, TinyClipEncoder(paths["scene"]) as encoder:
        for source in sources:
            key, scene = source["id"], source["scene"]
            art, line = (ROOT / source[f] for f in ("thumbUri", "overlayUri"))
            if digest(art) != source["artSha256"] or digest(line) != source["lineSha256"]:
                raise ValueError(f"Unreviewed asset {key}")
            with Image.open(art) as im, Image.open(line) as overlay:
                frame = LoadedImage(art, *im.size, np.asarray(im.convert("RGB")))
                result = detect_people(frame, detector)
                pose = extract_pose(frame, result)
                if result.count != 1 or not pose or not pose_is_plausible(pose.keypoints):
                    invalid.append(key)
                    print("Review pose", key, result.count)
                    continue
                qa = check_pair(im, overlay, result.people[0].mask)
            # 画外的肘、腕、膝等可能仍有较高模型置信度，不能用于角度比较。
            limit = {"closeup": 23, "half": 25}.get(source["framing"], 33)
            for index, p in enumerate(pose.keypoints):
                if (index >= limit or index in HIDDEN.get(key, ())
                        or not (0 < p["x"] < 1 and 0 < p["y"] < 1)):
                    p["visibility"] = 0.
            row = build_record(key, result, pose, encoder.encode(frame), "builtin", source["thumbUri"],
                               ["portrait", scene, source["title"]]).as_template_spec()
            row.update(framing=source["framing"], posture=source["posture"], overlayUri=source["overlayUri"],
                       overlayWidth=frame.width, overlayHeight=frame.height)
            row["framingSpec"]["recommendedZoom"] = 1 if row["framing"] in ("env", "full") else 2
            validate_template_spec(row)
            records.append(row)
            report.append(dict(id=key, people=result.count, visibleJoints=[
                j for j in (11,12,13,14,15,16,23,24,25,26,27,28) if pose.keypoints[j]["visibility"] >= .35
            ], **qa))
            print(key, qa["medianPx"], qa["p90Px"], round(row["framingSpec"]["heightRatio"], 2))
    if invalid:
        raise ValueError(f"Invalid poses: {invalid}")
    counts = Counter(item["scene"] for item in sources)
    write("templates.json", records)
    write("people_report.json", report)
    write("build_report.json", dict(count=len(records), sceneCounts=counts,
          framingCounts=Counter(item["framing"] for item in records), poseEngine="MediaPipe Pose Full",
          alignmentMetric="silhouette boundary to nearest guide stroke (640x960 pixels)"))
    write("manifest.json", dict(version=2, schema="TemplateSpec", count=len(records), embeddingDim=512,
          poseKeypointCount=33, templatesFile="templates.json", thumbsDir="thumbs", linesDir="lines",
          source="builtin", poseModel="mediapipe-pose-landmarker-full", embeddingModel="tinyclip-8m-int8-vision-onnx",
          embeddingVersion=SCENE_VERSION, sceneCounts=counts, realPoseLandmarks=True, realTinyClipEmbeddings=True))
    ts = ["import type { ImageSourcePropType } from 'react-native';", "", "// 由 tools/build_illustrations.py 生成。"]
    for name, field in [("THUMBS", "thumbUri"), ("LINES", "overlayUri")]:
        ts.append(f"export const TEMPLATE_{name}: Record<string, ImageSourcePropType> = {{")
        ts.extend(f"  '{r['id']}': require('../../assets/templates/{r[field]}')," for r in records)
        ts.extend(["};", ""])
    (APP / "src/storage/thumbs.ts").write_text("\n".join(ts), "utf8")


if __name__ == "__main__":
    build()
