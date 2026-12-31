"""构图打分与检索评估指标。"""

from __future__ import annotations

import math
from typing import Sequence


def _rank(values: Sequence[float]) -> list[float]:
    indexed = sorted(enumerate(values), key=lambda item: item[1])
    ranks = [0.0] * len(values)
    i = 0
    while i < len(indexed):
        j = i
        while j + 1 < len(indexed) and indexed[j + 1][1] == indexed[i][1]:
            j += 1
        avg = (i + j) / 2.0 + 1.0
        for k in range(i, j + 1):
            ranks[indexed[k][0]] = avg
        i = j + 1
    return ranks


def pearson(xs: Sequence[float], ys: Sequence[float]) -> float:
    n = min(len(xs), len(ys))
    if n < 2:
        return 0.0
    mean_x = sum(xs[:n]) / n
    mean_y = sum(ys[:n]) / n
    num = sum((xs[i] - mean_x) * (ys[i] - mean_y) for i in range(n))
    den_x = math.sqrt(sum((xs[i] - mean_x) ** 2 for i in range(n)))
    den_y = math.sqrt(sum((ys[i] - mean_y) ** 2 for i in range(n)))
    if den_x < 1e-12 or den_y < 1e-12:
        return 0.0
    return num / (den_x * den_y)


def spearman(xs: Sequence[float], ys: Sequence[float]) -> float:
    return pearson(_rank(xs), _rank(ys))


def recall_at_k(ranks: Sequence[int], k: int = 3) -> float:
    """兼容旧的单正例、从 0 起算的排名。多正例评估使用 retrieval_metrics。"""
    if not ranks:
        return 0.0
    return sum(1 for rank in ranks if 0 <= rank < k) / len(ranks)


def retrieval_metrics(scenes, poses, labels, k: int = 3) -> tuple[float, float]:
    """按查询平均。Hit 看是否命中任一正例，Recall 看找回的正例比例。"""
    import numpy as np

    labels = np.asarray(labels)
    if k <= 0 or not len(labels) or len(scenes) != len(poses) or len(labels) != len(scenes):
        raise ValueError("查询、候选与正例标签必须一一对应，k 必须为正")
    hits = 0
    recall = 0.0
    for query, label in zip(scenes, labels):
        order = np.argsort(-(poses @ query), kind="stable")[:k]
        found = int(np.count_nonzero(labels[order] == label))
        hits += int(found > 0)
        recall += found / int(np.count_nonzero(labels == label))
    return hits / len(labels), recall / len(labels)
