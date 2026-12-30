"""路线 A 数据：CADB / 本地照片 / 演示合成样本。"""

from __future__ import annotations

import json
import random
from pathlib import Path

import numpy as np


def l2_normalize(vector: np.ndarray) -> np.ndarray:
    norm = float(np.linalg.norm(vector))
    if norm < 1e-8:
        return vector.astype(np.float32)
    return (vector / norm).astype(np.float32)


def load_embedding_json(path: Path) -> tuple[np.ndarray, np.ndarray]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    embeddings = np.asarray([row["embedding"] for row in payload], dtype=np.float32)
    scores = np.asarray([float(row["score"]) for row in payload], dtype=np.float32)
    return embeddings, scores


def make_demo_samples(count: int = 256, dim: int = 512, seed: int = 7) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    good = rng.normal(0.4, 0.2, size=(count, dim)).astype(np.float32)
    bad = rng.normal(-0.2, 0.25, size=(count, dim)).astype(np.float32)
    good = np.stack([l2_normalize(row) for row in good])
    bad = np.stack([l2_normalize(row) for row in bad])
    good_scores = np.clip(rng.normal(0.82, 0.06, size=(count,)), 0.55, 0.99).astype(np.float32)
    bad_scores = np.clip(rng.normal(0.28, 0.08, size=(count,)), 0.01, 0.5).astype(np.float32)
    embeddings = np.concatenate([good, bad], axis=0)
    scores = np.concatenate([good_scores, bad_scores], axis=0)
    pair_index = np.arange(count)
    return embeddings, scores, pair_index


def split_indices(count: int, val_ratio: float = 0.15, seed: int = 7) -> tuple[list[int], list[int]]:
    ids = list(range(count))
    random.Random(seed).shuffle(ids)
    cut = max(1, int(count * (1.0 - val_ratio)))
    return ids[:cut], ids[cut:]
