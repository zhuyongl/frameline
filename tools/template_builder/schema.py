"""对照 app/src/types/template.ts 的 TemplateSpec 做导出校验。"""

from __future__ import annotations

import math
from typing import Any

from .constants import POSE_KEYPOINT_COUNT, SCENE_EMBEDDING_DIM

TEMPLATE_SOURCES = {"builtin", "user"}
CAPTURE_MODES = {"portrait", "landscape"}
FRAMING_KINDS = {"env", "full", "half", "closeup"}
POSTURE_KINDS = {"stand", "sit"}
REQUIRED_FIELDS = (
    "id",
    "source",
    "mode",
    "framing",
    "posture",
    "tags",
    "isPinned",
    "isHidden",
    "thumbUri",
    "bgEmbedding",
    "framingSpec",
    "poseSpec",
)
FRAMING_SPEC_FIELDS = ("cx", "cy", "heightRatio", "headroom", "recommendedZoom")
KEYPOINT_FIELDS = ("x", "y", "z", "visibility")


class TemplateSpecError(ValueError):
    """模板记录不符合 TemplateSpec。"""


def l2_norm(vector: list[float]) -> float:
    return math.sqrt(sum(float(v) * float(v) for v in vector))


def validate_template_spec(record: dict[str, Any], *, require_unit_embedding: bool = True) -> None:
    missing = [field for field in REQUIRED_FIELDS if field not in record]
    if missing:
        raise TemplateSpecError(f"缺少 TemplateSpec 字段: {', '.join(missing)}")

    if not isinstance(record["id"], str) or not record["id"]:
        raise TemplateSpecError("id 必须是非空字符串")
    if record["source"] not in TEMPLATE_SOURCES:
        raise TemplateSpecError(f"source 非法: {record['source']}")
    if record["mode"] not in CAPTURE_MODES:
        raise TemplateSpecError(f"mode 非法: {record['mode']}")
    if record["framing"] not in FRAMING_KINDS:
        raise TemplateSpecError(f"framing 非法: {record['framing']}")
    if record["posture"] not in POSTURE_KINDS and record["posture"] is not None:
        raise TemplateSpecError(f"posture 非法: {record['posture']}")
    if not isinstance(record["tags"], list) or not all(isinstance(tag, str) for tag in record["tags"]):
        raise TemplateSpecError("tags 必须是字符串数组")
    if not isinstance(record["isPinned"], bool) or not isinstance(record["isHidden"], bool):
        raise TemplateSpecError("isPinned / isHidden 必须是布尔值")
    if not isinstance(record["thumbUri"], str) or not record["thumbUri"]:
        raise TemplateSpecError("thumbUri 必须是非空字符串")

    embedding = record["bgEmbedding"]
    if not isinstance(embedding, list) or len(embedding) != SCENE_EMBEDDING_DIM:
        raise TemplateSpecError(f"bgEmbedding 必须是 {SCENE_EMBEDDING_DIM} 维数组")
    if not all(isinstance(v, (int, float)) and math.isfinite(float(v)) for v in embedding):
        raise TemplateSpecError("bgEmbedding 含有非有限数值")
    if require_unit_embedding:
        norm = l2_norm([float(v) for v in embedding])
        if abs(norm - 1.0) > 1e-3:
            raise TemplateSpecError(f"bgEmbedding 必须 L2 归一化，当前模长 {norm:.6f}")
        if all(abs(float(v)) < 1e-12 for v in embedding):
            raise TemplateSpecError("bgEmbedding 不能是全零占位向量")

    framing_spec = record["framingSpec"]
    if not isinstance(framing_spec, dict):
        raise TemplateSpecError("framingSpec 必须是对象")
    for field in FRAMING_SPEC_FIELDS:
        if field not in framing_spec:
            raise TemplateSpecError(f"framingSpec 缺少 {field}")
        value = framing_spec[field]
        if not isinstance(value, (int, float)) or not math.isfinite(float(value)):
            raise TemplateSpecError(f"framingSpec.{field} 必须是有限数值")

    pose_spec = record["poseSpec"]
    if record["mode"] == "landscape":
        if pose_spec is not None:
            raise TemplateSpecError("风景模板的 poseSpec 必须为 null")
        return

    if not isinstance(pose_spec, dict):
        raise TemplateSpecError("人像模板必须包含 poseSpec")
    keypoints = pose_spec.get("keypoints")
    contour = pose_spec.get("contourSvgPath")
    if not isinstance(keypoints, list) or len(keypoints) != POSE_KEYPOINT_COUNT:
        raise TemplateSpecError(f"poseSpec.keypoints 必须恰好 {POSE_KEYPOINT_COUNT} 个点")
    for index, point in enumerate(keypoints):
        if not isinstance(point, dict):
            raise TemplateSpecError(f"关键点 #{index} 必须是对象")
        for field in KEYPOINT_FIELDS:
            if field not in point:
                raise TemplateSpecError(f"关键点 #{index} 缺少 {field}")
            value = point[field]
            if not isinstance(value, (int, float)) or not math.isfinite(float(value)):
                raise TemplateSpecError(f"关键点 #{index}.{field} 必须是有限数值")
    if not isinstance(contour, str) or not contour.startswith("M "):
        raise TemplateSpecError("poseSpec.contourSvgPath 必须是以 M 开头的 SVG path")
