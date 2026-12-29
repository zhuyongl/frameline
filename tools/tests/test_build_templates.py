"""tools/build_templates.py 单元测试：分流、归一化与 TemplateSpec 校验。"""

from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parents[1]
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from template_builder.embed import l2_normalize  # noqa: E402
from template_builder.geometry import (  # noqa: E402
    infer_framing,
    infer_posture,
    normalize_keypoints,
    pose_is_plausible,
)
from template_builder.routing import (  # noqa: E402
    apply_zero_person_policy,
    pick_primary_person,
    route_for_count,
)
from template_builder.schema import TemplateSpecError, validate_template_spec  # noqa: E402
from template_builder.types import DetectedPerson, PoseKeypoint, TemplateRecord, FramingSpec  # noqa: E402


def _person(index: int, box: tuple[float, float, float, float]) -> DetectedPerson:
    x1, y1, x2, y2 = box
    area = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    center = ((x1 + x2) / 2.0, (y1 + y2) / 2.0)
    keypoints = [PoseKeypoint(0.5, 0.5, 0.0, 1.0) for _ in range(33)]
    return DetectedPerson(
        index=index,
        keypoints=keypoints,
        box=box,
        area=area,
        center=center,
        score=0.0,
    )


def _unit_embedding() -> list[float]:
    vector = [0.0] * 512
    vector[0] = 1.0
    return vector


def _portrait_spec(**overrides):
    keypoints = [{"x": 0.5, "y": 0.2 + i * 0.01, "z": 0.0, "visibility": 0.9} for i in range(33)]
    record = {
        "id": "street-01",
        "source": "builtin",
        "mode": "portrait",
        "framing": "full",
        "posture": "stand",
        "tags": ["portrait", "street", "街头"],
        "isPinned": False,
        "isHidden": False,
        "thumbUri": "thumbs/street-01.jpg",
        "bgEmbedding": _unit_embedding(),
        "framingSpec": {
            "cx": 0.5,
            "cy": 0.48,
            "heightRatio": 0.72,
            "headroom": 0.12,
            "recommendedZoom": 1.0,
        },
        "poseSpec": {
            "keypoints": keypoints,
            "contourSvgPath": "M 0.4000 0.2000 L 0.6000 0.2000 L 0.5000 0.8000 Z",
        },
    }
    record.update(overrides)
    return record


class RoutingTests(unittest.TestCase):
    def test_zero_one_many_routes(self) -> None:
        self.assertEqual(route_for_count(0), "landscape")
        self.assertEqual(route_for_count(1), "portrait")
        self.assertEqual(route_for_count(2), "portrait_primary")
        self.assertEqual(route_for_count(5), "portrait_primary")

    def test_zero_person_defaults_to_landscape_reference(self) -> None:
        skip, reason = apply_zero_person_policy("landscape", portrait_only=False)
        self.assertFalse(skip)
        self.assertIsNone(reason)

    def test_zero_person_skip_and_portrait_only(self) -> None:
        skip, reason = apply_zero_person_policy("skip", portrait_only=False)
        self.assertTrue(skip)
        self.assertIn("跳过", reason or "")
        skip, reason = apply_zero_person_policy("landscape", portrait_only=True)
        self.assertTrue(skip)
        self.assertIsNotNone(reason)

    def test_primary_prefers_large_centered_person(self) -> None:
        people = [
            _person(0, (0.02, 0.10, 0.18, 0.40)),  # 左边较小路人
            _person(1, (0.35, 0.12, 0.68, 0.88)),  # 中间主体
            _person(2, (0.78, 0.20, 0.96, 0.70)),  # 右边次要人物
        ]
        self.assertEqual(pick_primary_person(people, strategy="largest_centered"), 1)

    def test_primary_override_index(self) -> None:
        people = [
            _person(0, (0.35, 0.12, 0.68, 0.88)),
            _person(1, (0.02, 0.10, 0.18, 0.40)),
        ]
        self.assertEqual(pick_primary_person(people, override_index=1), 1)

    def test_primary_override_out_of_range(self) -> None:
        people = [_person(0, (0.3, 0.2, 0.7, 0.9))]
        with self.assertRaises(ValueError):
            pick_primary_person(people, override_index=3)


class NormalizationTests(unittest.TestCase):
    def test_pads_to_33_and_keeps_visibility(self) -> None:
        raw = [{"x": 0.2, "y": 0.3, "z": -0.1, "visibility": 0.8}]
        keypoints = normalize_keypoints(raw)
        self.assertEqual(len(keypoints), 33)
        self.assertAlmostEqual(keypoints[0]["x"], 0.2)
        self.assertAlmostEqual(keypoints[0]["visibility"], 0.8)
        self.assertEqual(keypoints[-1]["visibility"], 0.0)

    def test_clamps_near_border_coordinates(self) -> None:
        raw = [{"x": -0.01, "y": 1.02, "z": 0.0, "visibility": 1.0}]
        keypoints = normalize_keypoints(raw)
        self.assertEqual(keypoints[0]["x"], 0.0)
        self.assertEqual(keypoints[0]["y"], 1.0)

    def test_l2_normalize_unit_length(self) -> None:
        vector = l2_normalize([3.0, 4.0] + [0.0] * 510)
        self.assertAlmostEqual(math.sqrt(sum(v * v for v in vector)), 1.0, places=6)
        self.assertAlmostEqual(vector[0], 0.6, places=6)
        self.assertAlmostEqual(vector[1], 0.8, places=6)

    def test_l2_normalize_rejects_zero_vector(self) -> None:
        with self.assertRaises(Exception):
            l2_normalize([0.0] * 512)


class FramingTests(unittest.TestCase):
    def test_small_person_is_environmental(self) -> None:
        keypoints = [{"x": 0.5, "y": 0.40 + i * 0.005, "z": 0.0, "visibility": 0.9} for i in range(33)]
        framing, spec = infer_framing(keypoints, "portrait")
        self.assertEqual(framing, "env")
        self.assertLess(spec.height_ratio, 0.34)

    def test_sit_when_thigh_is_short_relative_to_torso(self) -> None:
        keypoints = [{"x": 0.5, "y": 0.5, "z": 0.0, "visibility": 0.0} for _ in range(33)]
        keypoints[11] = {"x": 0.42, "y": 0.40, "z": 0.0, "visibility": 0.9}
        keypoints[12] = {"x": 0.58, "y": 0.40, "z": 0.0, "visibility": 0.9}
        keypoints[23] = {"x": 0.46, "y": 0.62, "z": 0.0, "visibility": 0.9}
        keypoints[24] = {"x": 0.54, "y": 0.62, "z": 0.0, "visibility": 0.9}
        keypoints[25] = {"x": 0.45, "y": 0.66, "z": 0.0, "visibility": 0.9}
        keypoints[26] = {"x": 0.55, "y": 0.66, "z": 0.0, "visibility": 0.9}
        self.assertEqual(infer_posture(keypoints), "sit")

    def test_stand_when_small_full_body_has_short_absolute_thigh(self) -> None:
        keypoints = [{"x": 0.5, "y": 0.5, "z": 0.0, "visibility": 0.0} for _ in range(33)]
        keypoints[11] = {"x": 0.48, "y": 0.43, "z": 0.0, "visibility": 0.9}
        keypoints[12] = {"x": 0.52, "y": 0.43, "z": 0.0, "visibility": 0.9}
        keypoints[23] = {"x": 0.48, "y": 0.53, "z": 0.0, "visibility": 0.9}
        keypoints[24] = {"x": 0.52, "y": 0.53, "z": 0.0, "visibility": 0.9}
        keypoints[25] = {"x": 0.48, "y": 0.62, "z": 0.0, "visibility": 0.9}
        keypoints[26] = {"x": 0.52, "y": 0.62, "z": 0.0, "visibility": 0.9}
        keypoints[27] = {"x": 0.48, "y": 0.70, "z": 0.0, "visibility": 0.9}
        keypoints[28] = {"x": 0.52, "y": 0.70, "z": 0.0, "visibility": 0.9}
        self.assertEqual(infer_posture(keypoints), "stand")

    def test_rejects_inverted_pose(self) -> None:
        keypoints = [{"x": 0.5, "y": 0.5, "z": 0.0, "visibility": 0.9} for _ in range(33)]
        keypoints[0] = {"x": 0.90, "y": 0.31, "z": 0.0, "visibility": 0.9}
        keypoints[11] = {"x": 0.88, "y": 0.29, "z": 0.0, "visibility": 0.9}
        keypoints[12] = {"x": 0.95, "y": 0.29, "z": 0.0, "visibility": 0.9}
        keypoints[23] = {"x": 0.90, "y": 0.15, "z": 0.0, "visibility": 0.9}
        keypoints[24] = {"x": 0.96, "y": 0.15, "z": 0.0, "visibility": 0.9}
        self.assertFalse(pose_is_plausible(keypoints))


class SchemaTests(unittest.TestCase):
    def test_valid_portrait_template_spec(self) -> None:
        validate_template_spec(_portrait_spec())

    def test_landscape_requires_null_pose(self) -> None:
        spec = _portrait_spec(mode="landscape", poseSpec=None, posture=None, framing="env")
        validate_template_spec(spec)

    def test_rejects_zero_embedding(self) -> None:
        spec = _portrait_spec(bgEmbedding=[0.0] * 512)
        with self.assertRaises(TemplateSpecError):
            validate_template_spec(spec)

    def test_rejects_wrong_keypoint_count(self) -> None:
        spec = _portrait_spec()
        spec["poseSpec"]["keypoints"] = spec["poseSpec"]["keypoints"][:10]
        with self.assertRaises(TemplateSpecError):
            validate_template_spec(spec)

    def test_record_export_matches_templatespec_fields(self) -> None:
        record = TemplateRecord(
            id="cafe-01",
            source="builtin",
            mode="portrait",
            framing="half",
            posture="sit",
            tags=["portrait", "cafe"],
            is_pinned=False,
            is_hidden=False,
            thumb_uri="thumbs\\cafe-01.jpg",
            bg_embedding=_unit_embedding(),
            framing_spec=FramingSpec(0.51, 0.47, 0.58, 0.11, 2.0),
            pose_spec={
                "keypoints": [
                    {"x": 0.5, "y": 0.3, "z": 0.0, "visibility": 1.0} for _ in range(33)
                ],
                "contourSvgPath": "M 0.4000 0.2000 L 0.6000 0.8000 Z",
            },
        )
        exported = record.as_template_spec()
        self.assertEqual(exported["thumbUri"], "thumbs/cafe-01.jpg")
        self.assertIn("framingSpec", exported)
        self.assertIn("heightRatio", exported["framingSpec"])
        self.assertIn("contourSvgPath", exported["poseSpec"])
        validate_template_spec(exported)


if __name__ == "__main__":
    unittest.main()
