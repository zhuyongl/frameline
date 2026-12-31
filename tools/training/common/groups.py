"""A/B 共用分组清单。先划分原图和会话，派生样本继承原组。"""

from __future__ import annotations

import csv
import hashlib
import random
from pathlib import Path


def split_indices(rows: list[dict], val_ratio: float = 0.15, seed: int = 7) -> tuple[list[int], list[int]]:
    """使用清单指定的划分。未指定时按组随机留出，绝不按行切分。"""
    if not 0 < val_ratio < 1:
        raise ValueError("val_ratio 必须在 0 和 1 之间")
    samples = set()
    groups = {}
    sources = {}
    for row in rows:
        sample = row.get("sample_id")
        group = row.get("group_id")
        split = row.get("split", "")
        if not all(isinstance(x, str) and x.strip() == x and x for x in (sample, group)):
            raise ValueError("缺少有效 sample_id 或 group_id，请用分组清单重新提取")
        if sample in samples:
            raise ValueError(f"重复 sample_id: {sample}")
        samples.add(sample)
        if split not in ("", "train", "val") or groups.setdefault(group, split) != split:
            raise ValueError(f"非法 split 或同组跨集合: {group}")
        for field in ("file", "origin_id", "session_id", "duplicate_id", "image_sha256"):
            value = row.get(field)
            if value and sources.setdefault((field, value), group) != group:
                raise ValueError(f"{field} 跨组: {sample}")
    if len(groups) < 2:
        raise ValueError("至少需要两组独立样本")
    if "" in groups.values():
        if any(groups.values()):
            raise ValueError("split 必须全部指定或全部留空")
        shuffled = sorted(groups)
        random.Random(seed).shuffle(shuffled)
        cut = max(1, int(len(shuffled) * (1 - val_ratio)))
        groups = {g: "train" if i < cut else "val" for i, g in enumerate(shuffled)}
    train, val = [], []
    for i, row in enumerate(rows):
        (train if groups[row["group_id"]] == "train" else val).append(i)
    if not train or not val:
        raise ValueError("训练集与验证集都必须有样本")
    return train, val


def load_manifest(path: Path, root: Path, images: list[Path]) -> dict[str, dict]:
    """文件名以图片根目录为准。清单与目录一一对应，缺分或漏检不会重新洗牌。"""
    records = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            name = (row.get("filename") or "").strip().replace("\\", "/")
            if not name or name in records:
                raise ValueError(f"空白或重复文件名: {name}")
            records[name] = {
                "file": name,
                **{key: (row.get(key) or "").strip() for key in (
                    "sample_id", "group_id", "split", "origin_id", "session_id", "duplicate_id", "positive_id"
                )},
            }
    files = {p.relative_to(root).as_posix(): p for p in images}
    if files.keys() != records.keys():
        raise ValueError(f"清单与图片不匹配: {sorted(files.keys() ^ records.keys())[:5]}")
    for name, row in records.items():
        row["image_sha256"] = hashlib.sha256(files[name].read_bytes()).hexdigest()
    rows = list(records.values())
    train, val = split_indices(rows)
    for split, ids in (("train", train), ("val", val)):
        for i in ids:
            rows[i]["split"] = split
    return records
