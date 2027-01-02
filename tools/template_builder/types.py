"""流水线内部数据结构。JSON 导出时再转成 TemplateSpec 驼峰字段。"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from .constants import SCENE_VERSION

PersonRoute = Literal["landscape", "portrait", "portrait_primary"]
OutputFormat = Literal["json", "sqlite", "both"]
TemplateSource = Literal["builtin", "user"]
CaptureMode = Literal["portrait", "landscape"]
FramingKind = Literal["env", "full", "half", "closeup"]
PostureKind = Literal["stand", "sit"]
ZeroPersonPolicy = Literal["landscape", "skip"]
PrimaryStrategy = Literal["largest_centered", "largest", "centered"]


@dataclass
class LoadedImage:
    path: Path
    width: int
    height: int
    rgb: object


@dataclass
class PoseKeypoint:
    x: float
    y: float
    z: float
    visibility: float

    def as_dict(self) -> dict[str, float]:
        return {
            "x": float(self.x),
            "y": float(self.y),
            "z": float(self.z),
            "visibility": float(self.visibility),
        }


@dataclass
class DetectedPerson:
    index: int
    keypoints: list[PoseKeypoint]
    box: tuple[float, float, float, float]
    area: float
    center: tuple[float, float]
    score: float
    mask: object | None = None


@dataclass
class PersonDetection:
    count: int
    route: PersonRoute
    people: list[DetectedPerson] = field(default_factory=list)
    primary_index: int | None = None
    skipped: bool = False
    skip_reason: str | None = None


@dataclass
class PoseExtraction:
    keypoints: list[dict[str, float]]
    contour_svg_path: str
    skeleton: list[dict[str, float]]


@dataclass
class FramingSpec:
    cx: float
    cy: float
    height_ratio: float
    headroom: float
    recommended_zoom: float

    def as_template_dict(self) -> dict[str, float]:
        return {
            "cx": round(float(self.cx), 6),
            "cy": round(float(self.cy), 6),
            "heightRatio": round(float(self.height_ratio), 6),
            "headroom": round(float(self.headroom), 6),
            "recommendedZoom": float(self.recommended_zoom),
        }


@dataclass
class TemplateRecord:
    id: str
    source: TemplateSource
    mode: CaptureMode
    framing: FramingKind
    posture: PostureKind | None
    tags: list[str]
    is_pinned: bool
    is_hidden: bool
    thumb_uri: str
    bg_embedding: list[float]
    framing_spec: FramingSpec
    pose_spec: dict | None

    def as_template_spec(self) -> dict:
        """导出与 app/src/types/template.ts 中 TemplateSpec 对齐的 JSON 对象。"""
        return {
            "id": self.id,
            "source": self.source,
            "mode": self.mode,
            "framing": self.framing,
            "posture": self.posture,
            "tags": list(self.tags),
            "isPinned": bool(self.is_pinned),
            "isHidden": bool(self.is_hidden),
            "thumbUri": self.thumb_uri.replace("\\", "/"),
            "embeddingVersion": SCENE_VERSION,
            "bgEmbedding": [float(v) for v in self.bg_embedding],
            "framingSpec": self.framing_spec.as_template_dict(),
            "poseSpec": self.pose_spec,
        }
