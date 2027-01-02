"""在本地验证定格线授权清单、标签、画幅及同源样本隔离。"""

import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
from PIL import Image

def require(ok, reason):
    if not ok:
        raise ValueError(reason)

def check_box(box, sid):
    require(isinstance(box, list) and len(box) == 4, sid)
    require(all(type(v) in (float, int) and math.isfinite(v) for v in box), sid)
    x1, y1, x2, y2 = box
    require(0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1, sid)
    return x2 - x1, y2 - y1

def check_labels(root, *, cloud=False, teacher=False, publish=False, aspect_tol=0.02):
    root = Path(root).resolve()
    images = (root / "images").resolve()
    require(root in images.parents, "invalid image root")
    paths = set()
    rights, seen, groups, origins, copies = {}, set(), {}, {}, {}
    sessions = {}
    with (root / "sources.csv").open(encoding="utf-8-sig", newline="") as stream:
        for item in csv.DictReader(stream):
            key = item["source_id"], item["sample_id"]
            require(all(key) and key not in rights and item["license_ref"].strip(), key)
            rights[key] = item

    for line in (root / "labels.jsonl").read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        require(row.get("schema_version") == 1, "unsupported schema")
        sid, gid, split = row["sample_id"], row["group_id"], row["split"]
        require(all(isinstance(v, str) and v and v.strip() == v for v in (sid, gid)), "invalid id")
        require(sid not in seen, sid)
        seen.add(sid)
        require(split in {"train", "val", "test", "audit", "pool"}, sid)
        require(groups.setdefault(gid, split) == split, f"group leak: {gid}")
        permission = rights.get((row["source_id"], sid))
        require(permission is not None, f"permission: {sid}")
        for source in (row, permission):
            for field in ("session_id", "duplicate_id", "origin_id"):
                value = source.get(field)
                if value:
                    require(isinstance(value, str) and value.strip() == value, f"invalid {field}: {sid}")
                    require(sessions.setdefault((field, value), gid) == gid, f"{field} leak: {sid}")
        needed = {"allowed_train" if split in {"train", "pool"} else "allowed_eval"}
        if cloud:
            needed.add("allowed_cloud")
        if teacher or split in {"audit", "pool"}:
            require(split in {"audit", "pool"}, f"teacher split: {sid}")
            needed.add("allowed_teacher")
        if publish:
            needed.add("allowed_redistribute")
        require(all(permission.get(k) == "1" for k in needed), f"permission: {sid}")
        origin = permission["origin_sha256"].lower()
        require(len(origin) == 64 and all(c in "0123456789abcdef" for c in origin), sid)
        require(origins.setdefault(origin, gid) == gid, f"origin leak: {sid}")

        im = row["image"]
        path = (root / im["path"]).resolve()
        require(images in path.parents and im["mirrored"] is False, sid)
        paths.add(path)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        require(copies.setdefault(digest, gid) == gid, f"image leak: {sid}")
        with Image.open(path) as photo:
            w, h = photo.size
            require((w, h) == (im["width"], im["height"]), sid)
            require(photo.getexif().get(274, 1) == 1, sid)
            require(34853 not in photo.getexif(), f"GPS: {sid}")
            photo.load()

        a, b = row["target_aspect"]
        require(all(type(v) is int and v > 0 for v in (a, b)), sid)
        require((a,b) in {(3,4), (4,3), (1,1), (16,9), (9,16)}, sid)
        valid, decision = row["valid"], row["decision"]
        require(all(type(valid[k]) is bool for k in ("decision","crop","subject","action")), sid)
        require(decision in {"keep","refine","reframe","unknown"}, sid)
        require(valid["decision"] == (decision != "unknown"), sid)
        boxes, people, actions = row["crop_boxes"], row["subjects"], row["actions"]
        require(boxes is None or isinstance(boxes, list), sid)
        require(people is None or isinstance(people, list), sid)
        require(valid["crop"] == bool(boxes) and (not boxes or decision == "refine"), sid)
        require(valid["subject"] == (people is not None), sid)
        require(actions is None or isinstance(actions, list), sid)
        require(valid["action"] == (actions is not None), sid)
        ids, primary = set(), 0
        for person in people or []:
            require(person["id"] and person["id"] not in ids, sid)
            ids.add(person["id"])
            require(type(person["primary"]) is bool, sid)
            primary += int(person["primary"])
            check_box(person["box"], sid)
        require(primary <= 1, sid)
        for box in boxes or []:
            bw, bh = check_box(box, sid)
            require(abs((bw*w)/(bh*h)/(a/b) - 1) <= aspect_tol, f"aspect: {sid}")

    require(seen and len(rights) == len(seen), "empty or unmatched metadata")
    files = {p.resolve() for p in images.rglob("*") if p.is_file()}
    require(paths == files, "unregistered files in images")
    return len(seen), len(groups)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    for name in ("cloud", "teacher", "publish"):
        parser.add_argument("--" + name, action="store_true")
    count, groups = check_labels(**vars(parser.parse_args()))
    print(f"检查通过，共 {count} 条记录，{groups} 个独立组")
