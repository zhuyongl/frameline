"""路线 B 样本：背景向量 + 33 点姿势特征。"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from ..common.groups import split_indices


POSE_FEATURE_DIM = 132


def flatten_keypoints(keypoints: list[dict]) -> np.ndarray:
    values: list[float] = []
    for index in range(33):
        point = keypoints[index] if index < len(keypoints) else {}
        values.extend(
            [
                float(point.get("x", 0.0)),
                float(point.get("y", 0.0)),
                float(point.get("z", 0.0)),
                float(point.get("visibility", 0.0)),
            ]
        )
    return np.asarray(values, dtype=np.float32)


def load_pairs_json(path: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray, list[int], list[int]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    train, val = split_indices(payload)
    # 正例关系单独标注。来自同一会话的照片未必适用同一种姿势。
    positives = [("label", row["positive_id"]) if row.get("positive_id") else ("sample", row["sample_id"])
                 for row in payload]
    lookup = {label: i for i, label in enumerate(dict.fromkeys(positives))}
    labels = np.asarray([lookup[key] for key in positives], dtype=np.int64)
    scenes = []
    poses = []
    for row in payload:
        scenes.append(np.asarray(row["sceneEmbedding"], dtype=np.float32))
        poses.append(flatten_keypoints(row["keypoints"]))
    return np.stack(scenes), np.stack(poses), labels, train, val


def make_demo_pairs(count: int = 128, seed: int = 11) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    scenes = rng.normal(0, 1, size=(count, 512)).astype(np.float32)
    scenes /= np.linalg.norm(scenes, axis=1, keepdims=True) + 1e-8
    poses = rng.uniform(0.1, 0.9, size=(count, POSE_FEATURE_DIM)).astype(np.float32)
    # 让姿势特征与场景向量的前几维相关，便于演示通路收敛。
    poses[:, :8] = scenes[:, :8]
    return scenes, poses
