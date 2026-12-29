"""MediaPipe Tasks PoseLandmarker 多人检测与姿势提取。"""

from __future__ import annotations

from pathlib import Path

from .constants import DEFAULT_NUM_POSES, POSE_KEYPOINT_COUNT
from .geometry import (
    contour_from_keypoints,
    contour_from_mask,
    normalize_keypoints,
    skeleton_from_keypoints,
)
from .routing import box_from_keypoints, person_geometry, pick_primary_person, route_for_count
from .types import DetectedPerson, LoadedImage, PersonDetection, PoseExtraction, PoseKeypoint, PrimaryStrategy


class PoseLandmarkerEngine:
    """懒加载 PoseLandmarker，整批图片共用一个实例。"""

    def __init__(
        self,
        model_path: Path,
        num_poses: int = DEFAULT_NUM_POSES,
        min_confidence: float = 0.4,
    ) -> None:
        self.model_path = model_path
        self.num_poses = max(1, int(num_poses))
        self.min_confidence = min_confidence
        self._landmarker = None

    def __enter__(self) -> "PoseLandmarkerEngine":
        self.open()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()

    def open(self) -> None:
        if self._landmarker is not None:
            return
        try:
            from mediapipe.tasks.python.core.base_options import BaseOptions
            from mediapipe.tasks.python.vision import (
                PoseLandmarker,
                PoseLandmarkerOptions,
                RunningMode,
            )
        except ImportError as exc:
            raise SystemExit(
                "缺少 mediapipe。请先执行: python -m pip install -r requirements.txt"
            ) from exc

        options = PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(self.model_path)),
            running_mode=RunningMode.IMAGE,
            num_poses=self.num_poses,
            min_pose_detection_confidence=self.min_confidence,
            min_pose_presence_confidence=self.min_confidence,
            output_segmentation_masks=True,
        )
        self._landmarker = PoseLandmarker.create_from_options(options)

    def close(self) -> None:
        if self._landmarker is not None:
            self._landmarker.close()
            self._landmarker = None

    def detect(self, image: LoadedImage) -> list[DetectedPerson]:
        self.open()
        import numpy as np
        import mediapipe as mp

        rgb = np.ascontiguousarray(image.rgb)
        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        result = self._landmarker.detect(mp_image)
        people: list[DetectedPerson] = []
        landmarks_list = list(result.pose_landmarks or [])
        masks = list(result.segmentation_masks or [])
        for index, landmarks in enumerate(landmarks_list):
            raw = []
            for landmark in list(landmarks)[:POSE_KEYPOINT_COUNT]:
                visibility = getattr(landmark, "visibility", None)
                if visibility is None:
                    visibility = getattr(landmark, "presence", 1.0)
                raw.append(
                    PoseKeypoint(
                        x=float(landmark.x),
                        y=float(landmark.y),
                        z=float(landmark.z),
                        visibility=float(visibility if visibility is not None else 0.0),
                    )
                )
            keypoints = [
                PoseKeypoint(**point) for point in normalize_keypoints(raw)
            ]
            box = box_from_keypoints(keypoints)
            area, center = person_geometry(box)
            mask = None
            if index < len(masks) and masks[index] is not None:
                mask_obj = masks[index]
                mask = mask_obj.numpy_view() if hasattr(mask_obj, "numpy_view") else mask_obj
            people.append(
                DetectedPerson(
                    index=index,
                    keypoints=keypoints,
                    box=box,
                    area=area,
                    center=center,
                    score=0.0,
                    mask=mask,
                )
            )
        return people


def detect_people(
    image: LoadedImage,
    engine: PoseLandmarkerEngine,
    strategy: PrimaryStrategy = "largest_centered",
    override_index: int | None = None,
) -> PersonDetection:
    people = engine.detect(image)
    count = len(people)
    route = route_for_count(count)
    primary_index = pick_primary_person(people, strategy=strategy, override_index=override_index)
    return PersonDetection(
        count=count,
        route=route,
        people=people,
        primary_index=primary_index,
    )


def extract_pose(
    image: LoadedImage,
    detection: PersonDetection,
) -> PoseExtraction | None:
    if detection.route == "landscape" or detection.primary_index is None:
        return None
    person = detection.people[detection.primary_index]
    keypoints = normalize_keypoints(person.keypoints)
    contour = None
    if person.mask is not None:
        contour = contour_from_mask(person.mask, image.width, image.height)
    if not contour:
        contour = contour_from_keypoints(keypoints)
    return PoseExtraction(
        keypoints=keypoints,
        contour_svg_path=contour,
        skeleton=skeleton_from_keypoints(keypoints),
    )


def people_report_rows(image_name: str, detection: PersonDetection) -> list[dict]:
    rows = []
    for person in detection.people:
        rows.append(
            {
                "file": image_name,
                "index": person.index,
                "primary": person.index == detection.primary_index,
                "area": round(person.area, 6),
                "cx": round(person.center[0], 6),
                "cy": round(person.center[1], 6),
                "score": round(person.score, 6),
                "box": [round(v, 6) for v in person.box],
            }
        )
    if detection.count == 0:
        rows.append(
            {
                "file": image_name,
                "index": None,
                "primary": False,
                "area": 0.0,
                "cx": None,
                "cy": None,
                "score": 0.0,
                "box": None,
            }
        )
    return rows
