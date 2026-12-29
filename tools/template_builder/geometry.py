"""关键点归一化、景别、坐站与平滑轮廓。"""

from __future__ import annotations

from typing import Sequence

from .constants import (
    LEFT_ANKLE,
    LEFT_HIP,
    LEFT_KNEE,
    LEFT_SHOULDER,
    NOSE,
    POSE_KEYPOINT_COUNT,
    RIGHT_ANKLE,
    RIGHT_HIP,
    RIGHT_KNEE,
    RIGHT_SHOULDER,
)
from .types import FramingKind, FramingSpec, PoseKeypoint, PostureKind


def clamp01(value: float) -> float:
    return max(0.0, min(1.0, float(value)))


def normalize_keypoints(
    raw_points: Sequence[dict[str, float] | PoseKeypoint | object],
) -> list[dict[str, float]]:
    keypoints: list[dict[str, float]] = []
    for item in raw_points:
        if isinstance(item, PoseKeypoint):
            point = item.as_dict()
        elif isinstance(item, dict):
            point = {
                "x": float(item.get("x", 0.0)),
                "y": float(item.get("y", 0.0)),
                "z": float(item.get("z", 0.0)),
                "visibility": float(item.get("visibility", 0.0)),
            }
        else:
            visibility = getattr(item, "visibility", None)
            if visibility is None:
                visibility = getattr(item, "presence", 1.0)
            point = {
                "x": float(getattr(item, "x", 0.0)),
                "y": float(getattr(item, "y", 0.0)),
                "z": float(getattr(item, "z", 0.0)),
                "visibility": float(visibility if visibility is not None else 0.0),
            }
        point["x"] = clamp01(point["x"]) if -0.05 <= point["x"] <= 1.05 else float(point["x"])
        point["y"] = clamp01(point["y"]) if -0.05 <= point["y"] <= 1.05 else float(point["y"])
        keypoints.append(point)
        if len(keypoints) >= POSE_KEYPOINT_COUNT:
            break
    while len(keypoints) < POSE_KEYPOINT_COUNT:
        keypoints.append({"x": 0.0, "y": 0.0, "z": 0.0, "visibility": 0.0})
    return keypoints


def visible_points(
    keypoints: Sequence[dict[str, float]],
    threshold: float = 0.3,
) -> list[dict[str, float]]:
    return [kp for kp in keypoints if kp.get("visibility", 0.0) >= threshold]


def _point(keypoints: Sequence[dict[str, float]], index: int) -> dict[str, float] | None:
    if index >= len(keypoints):
        return None
    point = keypoints[index]
    if point.get("visibility", 0.0) < 0.3:
        return None
    return point


def _avg_y(points: Sequence[dict[str, float]]) -> float:
    return sum(p["y"] for p in points) / len(points)


def pose_is_plausible(keypoints: Sequence[dict[str, float]]) -> bool:
    """过滤明显颠倒或挤在画面边缘的误检。"""
    nose = _point(keypoints, NOSE)
    shoulders = [p for p in (_point(keypoints, LEFT_SHOULDER), _point(keypoints, RIGHT_SHOULDER)) if p]
    hips = [p for p in (_point(keypoints, LEFT_HIP), _point(keypoints, RIGHT_HIP)) if p]
    if shoulders and hips and _avg_y(hips) + 0.02 < _avg_y(shoulders):
        return False
    if nose and shoulders and nose["y"] > _avg_y(shoulders) + 0.08:
        return False
    visible = visible_points(keypoints)
    if len(visible) < 8:
        return False
    xs = [p["x"] for p in visible]
    if max(xs) - min(xs) < 0.04:
        return False
    return True


def infer_posture(
    keypoints: Sequence[dict[str, float]],
    scene: str | None = None,
) -> PostureKind:
    shoulders = [p for p in (_point(keypoints, LEFT_SHOULDER), _point(keypoints, RIGHT_SHOULDER)) if p]
    hips = [p for p in (_point(keypoints, LEFT_HIP), _point(keypoints, RIGHT_HIP)) if p]
    knees = [p for p in (_point(keypoints, LEFT_KNEE), _point(keypoints, RIGHT_KNEE)) if p]
    ankles = [p for p in (_point(keypoints, LEFT_ANKLE), _point(keypoints, RIGHT_ANKLE)) if p]
    torso = None
    if shoulders and hips:
        torso = max(0.04, _avg_y(hips) - _avg_y(shoulders))
    if hips and knees and torso:
        thigh = abs(_avg_y(knees) - _avg_y(hips))
        # 坐姿大腿接近水平，髋膝垂直距离相对躯干更短。
        if thigh < 0.55 * torso:
            return "sit"
    if hips and not knees and not ankles:
        return "sit"
    if scene == "cafe" and not ankles:
        return "sit"
    return "stand"


def mask_bounds(mask: object | None) -> tuple[float, float, float, float] | None:
    if mask is None:
        return None
    try:
        import numpy as np
    except ImportError:
        return None
    array = np.asarray(mask)
    if array.ndim == 3:
        array = array[:, :, 0]
    binary = array > 0.5
    rows = np.any(binary, axis=1)
    cols = np.any(binary, axis=0)
    if not bool(rows.any()) or not bool(cols.any()):
        return None
    y_idx = np.where(rows)[0]
    x_idx = np.where(cols)[0]
    height, width = binary.shape[:2]
    return (
        float(x_idx[0]) / float(width),
        float(y_idx[0]) / float(height),
        float(x_idx[-1] + 1) / float(width),
        float(y_idx[-1] + 1) / float(height),
    )


def infer_framing(
    keypoints: Sequence[dict[str, float]] | None,
    mode: str,
    mask: object | None = None,
) -> tuple[FramingKind, FramingSpec]:
    if not keypoints:
        if mode == "landscape":
            return "env", FramingSpec(0.5, 0.5, 0.4, 0.0, 1.0)
        return "half", FramingSpec(0.5, 0.45, 0.5, 0.12, 2.0)

    visible = visible_points(keypoints)
    bounds = mask_bounds(mask)
    if not visible and bounds is None:
        return "half", FramingSpec(0.5, 0.45, 0.5, 0.12, 2.0)

    if bounds is not None:
        x1, top, x2, bottom = bounds
        cx = (x1 + x2) / 2.0
        cy = (top + bottom) / 2.0
        height_ratio = max(0.05, min(1.0, bottom - top))
        headroom = max(0.0, min(1.0, top))
    else:
        xs = [kp["x"] for kp in visible]
        ys = [kp["y"] for kp in visible]
        top, bottom = min(ys), max(ys)
        height_ratio = max(0.05, min(1.0, bottom - top))
        cx = sum(xs) / len(xs)
        cy = sum(ys) / len(ys)
        face = [kp for i, kp in enumerate(keypoints[:11]) if kp.get("visibility", 0.0) >= 0.3]
        head_top = min((kp["y"] for kp in face), default=top) - 0.03
        headroom = max(0.0, min(1.0, head_top))

    ankles_visible = any(_point(keypoints, idx) for idx in (LEFT_ANKLE, RIGHT_ANKLE))
    knees_visible = any(_point(keypoints, idx) for idx in (LEFT_KNEE, RIGHT_KNEE))
    hips_visible = any(_point(keypoints, idx) for idx in (LEFT_HIP, RIGHT_HIP))
    shoulders_visible = any(_point(keypoints, idx) for idx in (LEFT_SHOULDER, RIGHT_SHOULDER))

    if height_ratio < 0.34:
        framing: FramingKind = "env"
        zoom = 1.0
    elif ankles_visible and height_ratio >= 0.55:
        framing = "full"
        zoom = 1.0
    elif hips_visible or knees_visible:
        framing = "half" if height_ratio < 0.82 else "full"
        zoom = 2.0 if framing == "half" else 1.0
    elif shoulders_visible:
        framing = "half" if height_ratio >= 0.38 else "closeup"
        zoom = 2.0
    else:
        framing = "closeup"
        zoom = 3.0
    return framing, FramingSpec(cx, cy, height_ratio, headroom, zoom)


def closed_svg_path(points: Sequence[tuple[float, float]]) -> str:
    if not points:
        return ""
    commands = [f"M {points[0][0]:.4f} {points[0][1]:.4f}"]
    for x, y in points[1:]:
        commands.append(f"L {x:.4f} {y:.4f}")
    commands.append("Z")
    return " ".join(commands)


def chaikin_smooth(
    points: Sequence[tuple[float, float]],
    iterations: int = 2,
) -> list[tuple[float, float]]:
    if len(points) < 3:
        return list(points)
    current = list(points)
    for _ in range(iterations):
        nxt: list[tuple[float, float]] = []
        count = len(current)
        for i in range(count):
            x0, y0 = current[i]
            x1, y1 = current[(i + 1) % count]
            nxt.append((0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1))
            nxt.append((0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1))
        current = nxt
    return current


def contour_from_mask(mask: object, width: int, height: int) -> str | None:
    try:
        import cv2
        import numpy as np
    except ImportError:
        return None

    array = np.asarray(mask)
    if array.ndim == 3:
        array = array[:, :, 0]
    binary = (array > 0.5).astype("uint8") * 255
    if binary.size == 0 or int(binary.max()) == 0:
        return None
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    binary = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return None
    contour = max(contours, key=cv2.contourArea)
    if cv2.contourArea(contour) < 32:
        return None
    epsilon = 0.0035 * cv2.arcLength(contour, True)
    approx = cv2.approxPolyDP(contour, epsilon, True)
    mask_h, mask_w = binary.shape[:2]
    scale_x = mask_w if mask_w else width
    scale_y = mask_h if mask_h else height
    points = [
        (float(pt[0][0]) / float(scale_x), float(pt[0][1]) / float(scale_y))
        for pt in approx
    ]
    smoothed = chaikin_smooth(points, iterations=2)
    return closed_svg_path(smoothed)


def contour_from_keypoints(keypoints: Sequence[dict[str, float]]) -> str:
    visible = [(kp["x"], kp["y"]) for kp in keypoints if kp.get("visibility", 0.0) >= 0.3]
    if len(visible) >= 3:
        try:
            import cv2
            import numpy as np

            hull = cv2.convexHull(np.array(visible, dtype="float32"))
            points = [(float(pt[0][0]), float(pt[0][1])) for pt in hull]
            return closed_svg_path(chaikin_smooth(points, iterations=2))
        except ImportError:
            return closed_svg_path(visible)
    return closed_svg_path(visible)


def skeleton_from_keypoints(keypoints: Sequence[dict[str, float]]) -> list[dict[str, float]]:
    """给 M3 虚线骨架用的归一化坐标副本。"""
    return [
        {
            "x": round(float(kp["x"]), 6),
            "y": round(float(kp["y"]), 6),
            "z": round(float(kp["z"]), 6),
            "visibility": round(float(kp["visibility"]), 6),
        }
        for kp in keypoints
    ]
