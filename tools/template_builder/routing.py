"""0 / 1 / 多人分流与主人物选择。"""

from __future__ import annotations

from typing import Sequence

from .types import DetectedPerson, PersonRoute, PrimaryStrategy, ZeroPersonPolicy


def route_for_count(count: int) -> PersonRoute:
    if count <= 0:
        return "landscape"
    if count == 1:
        return "portrait"
    return "portrait_primary"


def box_from_keypoints(
    keypoints: Sequence[dict[str, float] | object],
    visibility_threshold: float = 0.3,
) -> tuple[float, float, float, float]:
    xs: list[float] = []
    ys: list[float] = []
    for item in keypoints:
        if isinstance(item, dict):
            visibility = float(item.get("visibility", 1.0))
            x = float(item["x"])
            y = float(item["y"])
        else:
            visibility = float(getattr(item, "visibility", 1.0) or 0.0)
            x = float(getattr(item, "x"))
            y = float(getattr(item, "y"))
        if visibility >= visibility_threshold:
            xs.append(x)
            ys.append(y)
    if not xs:
        for item in keypoints:
            if isinstance(item, dict):
                xs.append(float(item["x"]))
                ys.append(float(item["y"]))
            else:
                xs.append(float(getattr(item, "x")))
                ys.append(float(getattr(item, "y")))
    if not xs:
        return (0.0, 0.0, 0.0, 0.0)
    return (min(xs), min(ys), max(xs), max(ys))


def person_geometry(
    box: tuple[float, float, float, float],
) -> tuple[float, tuple[float, float]]:
    x1, y1, x2, y2 = box
    width = max(0.0, x2 - x1)
    height = max(0.0, y2 - y1)
    area = width * height
    center = ((x1 + x2) / 2.0, (y1 + y2) / 2.0)
    return area, center


def score_person(
    area: float,
    center: tuple[float, float],
    strategy: PrimaryStrategy = "largest_centered",
) -> float:
    cx, cy = center
    dist = ((cx - 0.5) ** 2 + (cy - 0.5) ** 2) ** 0.5
    centered = max(0.0, 1.0 - dist / 0.7072)
    if strategy == "largest":
        return area
    if strategy == "centered":
        return centered
    # 默认：面积为主，中心位置作加权，保证合照里又大又靠近中间的人胜出。
    return (0.7 * area) + (0.3 * centered)


def pick_primary_person(
    people: Sequence[DetectedPerson],
    strategy: PrimaryStrategy = "largest_centered",
    override_index: int | None = None,
) -> int | None:
    if not people:
        return None
    if override_index is not None:
        if override_index < 0 or override_index >= len(people):
            raise ValueError(
                f"主人物序号 {override_index} 超出检测范围 0..{len(people) - 1}"
            )
        return override_index

    ranked: list[tuple[float, float, int]] = []
    for list_index, person in enumerate(people):
        score = score_person(person.area, person.center, strategy)
        person.score = score
        dist2 = (person.center[0] - 0.5) ** 2 + (person.center[1] - 0.5) ** 2
        ranked.append((score, -dist2, -list_index))
    best = max(range(len(ranked)), key=lambda i: ranked[i])
    return best


def apply_zero_person_policy(
    policy: ZeroPersonPolicy,
    portrait_only: bool,
) -> tuple[bool, str | None]:
    """返回 (是否跳过, 原因)。"""
    if policy == "skip" or portrait_only:
        return True, "未检测到人物，已按设置跳过，不写入人像模板"
    return False, None
