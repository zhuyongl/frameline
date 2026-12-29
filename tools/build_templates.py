#!/usr/bin/env python3
"""定格线离线模板建库 CLI。

流水线：
  1. 加载图片
  2. 检测人数，并按 0 / 1 / >1 人分流
  3. 提取 33 关键点，并把分割轮廓平滑为 SVG 虚线路径
  4. 提取 512d MobileCLIP 场景向量
  5. 写出 SQLite / JSON 模板包
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Iterable, Literal, Sequence

IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
POSE_KEYPOINT_COUNT = 33
SCENE_EMBEDDING_DIM = 512
THUMB_MAX_SIDE = 256

PersonRoute = Literal["landscape", "portrait", "portrait_primary"]
OutputFormat = Literal["json", "sqlite", "both"]
TemplateSource = Literal["builtin", "user"]


@dataclass
class LoadedImage:
    path: Path
    width: int
    height: int
    rgb: object  # numpy.ndarray when imaging deps are available


@dataclass
class PersonDetection:
    count: int
    route: PersonRoute
    boxes: list[tuple[float, float, float, float]] = field(default_factory=list)
    primary_index: int | None = None


@dataclass
class PoseExtraction:
    keypoints: list[dict[str, float]]
    contour_svg_path: str


@dataclass
class FramingSpec:
    cx: float
    cy: float
    height_ratio: float
    headroom: float
    recommended_zoom: float


@dataclass
class TemplateRecord:
    id: str
    source: TemplateSource
    mode: Literal["portrait", "landscape"]
    framing: Literal["env", "full", "half", "closeup"]
    posture: Literal["stand", "sit"] | None
    tags: list[str]
    is_pinned: int
    is_hidden: int
    thumb_uri: str
    bg_embedding: list[float]
    framing_spec: FramingSpec
    pose_spec: dict | None


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="从 Unsplash / Pexels 或个人照片离线生成定格线模板包。",
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=Path(__file__).resolve().parent / "raw_photos",
        help="样片目录（默认 tools/raw_photos）",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(__file__).resolve().parent / "output",
        help="输出目录（默认 tools/output）",
    )
    parser.add_argument(
        "--format",
        choices=("json", "sqlite", "both"),
        default="both",
        help="输出格式（默认 both）",
    )
    parser.add_argument(
        "--source",
        choices=("builtin", "user"),
        default="builtin",
        help="模板来源字段（默认 builtin）",
    )
    parser.add_argument(
        "--clip-model",
        type=Path,
        default=None,
        help="MobileCLIP-S0 图像编码器 ONNX 路径",
    )
    parser.add_argument(
        "--pose-model",
        type=Path,
        default=None,
        help="MediaPipe Pose Landmarker .task 路径",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="只扫描并打印流水线计划，不写输出",
    )
    return parser.parse_args(argv)


def log_stage(index: int, title: str) -> None:
    print(f"[{index}/5] {title}")


def list_image_paths(input_dir: Path) -> list[Path]:
    if not input_dir.exists():
        raise FileNotFoundError(f"输入目录不存在: {input_dir}")
    paths = [
        path
        for path in sorted(input_dir.iterdir())
        if path.is_file() and path.suffix.lower() in IMAGE_SUFFIXES
    ]
    return paths


def load_images(input_dir: Path) -> list[LoadedImage]:
    """阶段 1：扫描并加载样片。"""
    log_stage(1, "加载图片")
    paths = list_image_paths(input_dir)
    if not paths:
        print(f"  未在 {input_dir} 找到图片。请放入 Unsplash / Pexels 或个人照片。")
        return []

    try:
        import numpy as np
        from PIL import Image
    except ImportError as exc:
        raise SystemExit(
            "缺少 Pillow / numpy。请先执行: python -m pip install -r requirements.txt"
        ) from exc

    loaded: list[LoadedImage] = []
    for path in paths:
        with Image.open(path) as image:
            rgb = np.asarray(image.convert("RGB"))
        height, width = rgb.shape[:2]
        loaded.append(LoadedImage(path=path, width=width, height=height, rgb=rgb))
        print(f"  已加载 {path.name} ({width}x{height})")
    return loaded


def _route_for_count(count: int) -> PersonRoute:
    if count <= 0:
        return "landscape"
    if count == 1:
        return "portrait"
    return "portrait_primary"


def _pick_primary_box(
    boxes: Sequence[tuple[float, float, float, float]],
) -> int:
    """多人时锁定最靠近画面中心的人体框。"""
    best_index = 0
    best_dist = float("inf")
    for index, (x1, y1, x2, y2) in enumerate(boxes):
        cx = (x1 + x2) / 2.0
        cy = (y1 + y2) / 2.0
        dist = (cx - 0.5) ** 2 + (cy - 0.5) ** 2
        if dist < best_dist:
            best_dist = dist
            best_index = index
    return best_index


def detect_person_count(image: LoadedImage) -> PersonDetection:
    """阶段 2：检测人数，并给出 0 / 1 / >1 分流结果。"""
    boxes = _detect_person_boxes(image)
    count = len(boxes)
    route = _route_for_count(count)
    primary_index = _pick_primary_box(boxes) if count > 1 else (0 if count == 1 else None)
    detection = PersonDetection(
        count=count,
        route=route,
        boxes=list(boxes),
        primary_index=primary_index,
    )
    print(
        f"  {image.path.name}: {count} 人 -> {route}"
        + (f" (主人物 #{primary_index})" if primary_index is not None and count > 1 else "")
    )
    return detection


def _detect_person_boxes(
    image: LoadedImage,
) -> list[tuple[float, float, float, float]]:
    """返回归一化人体框 (x1, y1, x2, y2)。优先 MediaPipe Pose，失败则视为 0 人。"""
    try:
        import mediapipe as mp
    except ImportError:
        print("  警告: 未安装 mediapipe，本张按 0 人风景图处理。")
        return []

    rgb = image.rgb
    pose_mod = getattr(mp, "solutions", None)
    if pose_mod is None or not hasattr(pose_mod, "pose"):
        print("  警告: 当前 mediapipe 无 solutions.pose，本张按 0 人处理。可改用 --pose-model。")
        return []

    boxes: list[tuple[float, float, float, float]] = []
    with pose_mod.pose.Pose(
        static_image_mode=True,
        model_complexity=1,
        enable_segmentation=False,
        min_detection_confidence=0.5,
    ) as pose:
        result = pose.process(rgb)
        if result.pose_landmarks:
            xs = [lm.x for lm in result.pose_landmarks.landmark]
            ys = [lm.y for lm in result.pose_landmarks.landmark]
            boxes.append((min(xs), min(ys), max(xs), max(ys)))
    return boxes


def extract_pose_and_contour(
    image: LoadedImage,
    detection: PersonDetection,
    pose_model: Path | None,
) -> PoseExtraction | None:
    """阶段 3：提取 33 关键点，并生成平滑 SVG 虚线轮廓。"""
    if detection.route == "landscape":
        print(f"  {image.path.name}: 无人像，跳过姿势层")
        return None

    keypoints = _extract_keypoints(image, pose_model)
    contour = _smooth_contour_svg(image, keypoints)
    print(f"  {image.path.name}: 已提取 {len(keypoints)} 关键点与 SVG 轮廓")
    return PoseExtraction(keypoints=keypoints, contour_svg_path=contour)


def _extract_keypoints(
    image: LoadedImage,
    pose_model: Path | None,
) -> list[dict[str, float]]:
    empty = [
        {"x": 0.0, "y": 0.0, "z": 0.0, "visibility": 0.0}
        for _ in range(POSE_KEYPOINT_COUNT)
    ]
    if pose_model is not None and not pose_model.exists():
        print(f"  警告: 找不到 pose 模型 {pose_model}，关键点填零占位。")
        return empty

    try:
        import mediapipe as mp
    except ImportError:
        print("  警告: 未安装 mediapipe，关键点填零占位。")
        return empty

    pose_mod = getattr(mp, "solutions", None)
    if pose_mod is None or not hasattr(pose_mod, "pose"):
        print("  警告: 无法调用 Pose Landmarker，关键点填零占位。")
        return empty

    with pose_mod.pose.Pose(
        static_image_mode=True,
        model_complexity=1,
        enable_segmentation=True,
        min_detection_confidence=0.5,
    ) as pose:
        result = pose.process(image.rgb)
        if not result.pose_landmarks:
            return empty
        landmarks = list(result.pose_landmarks.landmark)[:POSE_KEYPOINT_COUNT]
        keypoints = [
            {
                "x": float(lm.x),
                "y": float(lm.y),
                "z": float(lm.z),
                "visibility": float(getattr(lm, "visibility", 1.0)),
            }
            for lm in landmarks
        ]
        while len(keypoints) < POSE_KEYPOINT_COUNT:
            keypoints.append({"x": 0.0, "y": 0.0, "z": 0.0, "visibility": 0.0})
        image_mask = getattr(result, "segmentation_mask", None)
        if image_mask is not None:
            # 掩码留给轮廓阶段使用，挂在 LoadedImage 上避免改签名。
            setattr(image, "_segmentation_mask", image_mask)
        return keypoints


def _smooth_contour_svg(
    image: LoadedImage,
    keypoints: Sequence[dict[str, float]],
) -> str:
    """把人体掩码或关键点凸包平滑成闭合 SVG path。"""
    try:
        import cv2
        import numpy as np
    except ImportError:
        return _polyline_svg_from_keypoints(keypoints, image.width, image.height)

    mask = getattr(image, "_segmentation_mask", None)
    if mask is not None:
        binary = (np.asarray(mask) > 0.5).astype("uint8") * 255
        contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        if contours:
            contour = max(contours, key=cv2.contourArea)
            epsilon = 0.004 * cv2.arcLength(contour, True)
            smooth = cv2.approxPolyDP(contour, epsilon, True)
            points = [
                (float(pt[0][0]) / image.width, float(pt[0][1]) / image.height)
                for pt in smooth
            ]
            return _closed_svg_path(points)

    visible = [(kp["x"], kp["y"]) for kp in keypoints if kp["visibility"] >= 0.3]
    if len(visible) >= 3:
        hull = cv2.convexHull(np.array(visible, dtype="float32"))
        points = [(float(pt[0][0]), float(pt[0][1])) for pt in hull]
        return _closed_svg_path(points)
    return _polyline_svg_from_keypoints(keypoints, image.width, image.height)


def _closed_svg_path(points: Sequence[tuple[float, float]]) -> str:
    if not points:
        return ""
    commands = [f"M {points[0][0]:.4f} {points[0][1]:.4f}"]
    for x, y in points[1:]:
        commands.append(f"L {x:.4f} {y:.4f}")
    commands.append("Z")
    return " ".join(commands)


def _polyline_svg_from_keypoints(
    keypoints: Sequence[dict[str, float]],
    width: int,
    height: int,
) -> str:
    del width, height
    visible = [(kp["x"], kp["y"]) for kp in keypoints if kp["visibility"] >= 0.3]
    return _closed_svg_path(visible)


def extract_mobileclip_embedding(
    image: LoadedImage,
    clip_model: Path | None,
) -> list[float]:
    """阶段 4：提取 512d L2 归一化 MobileCLIP 向量。"""
    if clip_model is None:
        print(f"  {image.path.name}: 未提供 --clip-model，写入 {SCENE_EMBEDDING_DIM}d 零向量占位")
        return [0.0] * SCENE_EMBEDDING_DIM
    if not clip_model.exists():
        print(f"  警告: 找不到 CLIP 模型 {clip_model}，写入零向量占位")
        return [0.0] * SCENE_EMBEDDING_DIM

    try:
        import numpy as np
        import onnxruntime as ort
        from PIL import Image
    except ImportError as exc:
        raise SystemExit(
            "缺少 onnxruntime / numpy / Pillow。请先执行: python -m pip install -r requirements.txt"
        ) from exc

    session = ort.InferenceSession(str(clip_model), providers=["CPUExecutionProvider"])
    input_meta = session.get_inputs()[0]
    tensor = _prepare_clip_tensor(image, input_meta.shape)
    outputs = session.run(None, {input_meta.name: tensor})
    vector = np.asarray(outputs[0], dtype="float32").reshape(-1)
    if vector.size != SCENE_EMBEDDING_DIM:
        padded = np.zeros((SCENE_EMBEDDING_DIM,), dtype="float32")
        padded[: min(vector.size, SCENE_EMBEDDING_DIM)] = vector[:SCENE_EMBEDDING_DIM]
        vector = padded
    norm = float(np.linalg.norm(vector))
    if norm > 0:
        vector = vector / norm
    print(f"  {image.path.name}: 已提取 {SCENE_EMBEDDING_DIM}d 场景向量")
    return [float(v) for v in vector.tolist()]


def _prepare_clip_tensor(image: LoadedImage, input_shape: Sequence[object]):
    import numpy as np
    from PIL import Image

    height = 256
    width = 256
    if len(input_shape) == 4:
        # NCHW 或 NHWC，取可解析的空间尺寸。
        dims = [d if isinstance(d, int) and d > 0 else None for d in input_shape]
        if dims[1] == 3 and dims[2] and dims[3]:
            height, width = int(dims[2]), int(dims[3])
            layout = "nchw"
        elif dims[3] == 3 and dims[1] and dims[2]:
            height, width = int(dims[1]), int(dims[2])
            layout = "nhwc"
        else:
            layout = "nchw"
    else:
        layout = "nchw"

    pil = Image.fromarray(image.rgb).resize((width, height))
    array = np.asarray(pil).astype("float32") / 255.0
    if layout == "nchw":
        array = np.transpose(array, (2, 0, 1))
    return array[None, ...]


def infer_framing_spec(
    image: LoadedImage,
    detection: PersonDetection,
    pose: PoseExtraction | None,
) -> tuple[Literal["env", "full", "half", "closeup"], FramingSpec]:
    if pose and pose.keypoints:
        visible = [kp for kp in pose.keypoints if kp["visibility"] >= 0.3]
        if visible:
            ys = [kp["y"] for kp in visible]
            xs = [kp["x"] for kp in visible]
            top, bottom = min(ys), max(ys)
            height_ratio = max(0.05, min(1.0, bottom - top))
            cx = sum(xs) / len(xs)
            cy = sum(ys) / len(ys)
            headroom = max(0.0, top)
            if height_ratio >= 0.75:
                framing: Literal["env", "full", "half", "closeup"] = "full"
                zoom = 1.0
            elif height_ratio >= 0.45:
                framing = "half"
                zoom = 2.0
            elif height_ratio >= 0.28:
                framing = "closeup"
                zoom = 2.0
            else:
                framing = "env"
                zoom = 1.0
            return framing, FramingSpec(cx, cy, height_ratio, headroom, zoom)

    if detection.route == "landscape":
        return "env", FramingSpec(0.5, 0.5, 0.4, 0.0, 1.0)
    return "half", FramingSpec(0.5, 0.45, 0.5, 0.12, 2.0)


def write_thumbnail(image: LoadedImage, thumbs_dir: Path) -> str:
    from PIL import Image

    thumbs_dir.mkdir(parents=True, exist_ok=True)
    thumb_name = f"{image.path.stem}.jpg"
    thumb_path = thumbs_dir / thumb_name
    pil = Image.fromarray(image.rgb)
    pil.thumbnail((THUMB_MAX_SIDE, THUMB_MAX_SIDE))
    pil.convert("RGB").save(thumb_path, format="JPEG", quality=85)
    return str(Path("thumbs") / thumb_name).replace("\\", "/")


def build_record(
    image: LoadedImage,
    detection: PersonDetection,
    pose: PoseExtraction | None,
    embedding: list[float],
    source: TemplateSource,
    thumb_uri: str,
) -> TemplateRecord:
    framing, framing_spec = infer_framing_spec(image, detection, pose)
    mode: Literal["portrait", "landscape"] = (
        "landscape" if detection.route == "landscape" else "portrait"
    )
    pose_spec = None
    posture: Literal["stand", "sit"] | None = None
    if pose is not None:
        pose_spec = {
            "keypoints": pose.keypoints,
            "contourSvgPath": pose.contour_svg_path,
        }
        posture = "stand"
    tags = [mode, detection.route]
    return TemplateRecord(
        id=image.path.stem,
        source=source,
        mode=mode,
        framing=framing,
        posture=posture,
        tags=tags,
        is_pinned=0,
        is_hidden=0,
        thumb_uri=thumb_uri,
        bg_embedding=embedding,
        framing_spec=framing_spec,
        pose_spec=pose_spec,
    )


def emit_bundle(
    records: Iterable[TemplateRecord],
    output_dir: Path,
    output_format: OutputFormat,
) -> None:
    """阶段 5：写出 SQLite / JSON 模板包。"""
    log_stage(5, "写出 SQLite / JSON 模板包")
    output_dir.mkdir(parents=True, exist_ok=True)
    materialised = list(records)

    if output_format in ("json", "both"):
        json_path = output_dir / "templates.json"
        payload = []
        for record in materialised:
            item = asdict(record)
            item["framing_spec"] = asdict(record.framing_spec)
            payload.append(item)
        json_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"  已写入 {json_path}")

    if output_format in ("sqlite", "both"):
        db_path = output_dir / "templates.db"
        _write_sqlite(db_path, materialised)
        print(f"  已写入 {db_path}")


def _write_sqlite(db_path: Path, records: Sequence[TemplateRecord]) -> None:
    import numpy as np

    if db_path.exists():
        db_path.unlink()
    connection = sqlite3.connect(db_path)
    try:
        connection.execute(
            """
            CREATE TABLE templates (
              id TEXT PRIMARY KEY,
              source TEXT NOT NULL,
              mode TEXT NOT NULL,
              framing TEXT NOT NULL,
              posture TEXT,
              tags TEXT NOT NULL,
              is_pinned INTEGER NOT NULL,
              is_hidden INTEGER NOT NULL,
              thumb_uri TEXT NOT NULL,
              bg_embedding BLOB NOT NULL,
              framing_spec TEXT NOT NULL,
              pose_spec TEXT
            )
            """
        )
        for record in records:
            blob = np.asarray(record.bg_embedding, dtype="float32").tobytes()
            connection.execute(
                """
                INSERT INTO templates (
                  id, source, mode, framing, posture, tags,
                  is_pinned, is_hidden, thumb_uri, bg_embedding,
                  framing_spec, pose_spec
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.id,
                    record.source,
                    record.mode,
                    record.framing,
                    record.posture,
                    json.dumps(record.tags, ensure_ascii=False),
                    record.is_pinned,
                    record.is_hidden,
                    record.thumb_uri,
                    blob,
                    json.dumps(asdict(record.framing_spec), ensure_ascii=False),
                    json.dumps(record.pose_spec, ensure_ascii=False)
                    if record.pose_spec is not None
                    else None,
                ),
            )
        connection.commit()
    finally:
        connection.close()


def run_pipeline(args: argparse.Namespace) -> int:
    input_dir = args.input.resolve()
    output_dir = args.output.resolve()

    if args.dry_run:
        log_stage(1, "加载图片（dry-run）")
        paths = list_image_paths(input_dir)
        if not paths:
            print(f"  未在 {input_dir} 找到图片。")
        for path in paths:
            print(f"  将处理 {path.name}")
        log_stage(2, "检测人数并按 0 / 1 / >1 人分流（dry-run 跳过推理）")
        log_stage(3, "提取 33 关键点并平滑 SVG 虚线轮廓（dry-run 跳过推理）")
        log_stage(4, "提取 512d MobileCLIP 向量（dry-run 跳过推理）")
        log_stage(5, f"写出 {args.format} 模板包到 {output_dir}（dry-run 不写盘）")
        return 0

    images = load_images(input_dir)
    records: list[TemplateRecord] = []
    thumbs_dir = output_dir / "thumbs"

    log_stage(2, "检测人数并按 0 / 1 / >1 人分流")
    detections = [detect_person_count(image) for image in images]

    log_stage(3, "提取 33 关键点并平滑 SVG 虚线轮廓")
    poses = [
        extract_pose_and_contour(image, detection, args.pose_model)
        for image, detection in zip(images, detections)
    ]

    log_stage(4, "提取 512d MobileCLIP 向量")
    embeddings = [
        extract_mobileclip_embedding(image, args.clip_model) for image in images
    ]

    for image, detection, pose, embedding in zip(images, detections, poses, embeddings):
        thumb_uri = write_thumbnail(image, thumbs_dir) if images else ""
        records.append(
            build_record(
                image=image,
                detection=detection,
                pose=pose,
                embedding=embedding,
                source=args.source,
                thumb_uri=thumb_uri,
            )
        )

    emit_bundle(records, output_dir, args.format)
    print(f"完成：共 {len(records)} 条模板。")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        return run_pipeline(args)
    except FileNotFoundError as exc:
        print(f"错误: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
