"""核对随包素材来源、依赖清单和分发凭据。默认只审计，--distribution 严格检查。"""

import argparse
import json
from pathlib import Path
import re

from build_android import APP, file_hash
from scene_notice import NOTICE


def read(path):
    return json.loads((APP / path).read_text("utf8"))


def approvals(entry):
    # 证据只保存引用，授权书原件不入库。
    return entry.get("distributionReview") == "approved" and bool(entry.get("evidenceRef", "").strip())


def check_photos(photos, templates, root):
    """按来源、场景和文件内容核对整个内置包，拒绝回流旧图或错用另一套线稿。"""
    expected = {item["id"]: item for item in templates}
    frames = ("env", "full", "half", "closeup")
    quota = {(scene, frame): 3 for scene in ("street", "outdoor", "cafe", "night") for frame in frames}
    count = sum(quota.values())
    if len(expected) != count or len(templates) != count or len(photos) != count:
        raise ValueError("Unexpected builtin template count")
    files = {f.relative_to(root).as_posix() for folder in ("thumbs", "lines")
             for f in (root / folder).rglob("*") if f.is_file()}
    seen = set()
    for photo in photos:
        key = photo["id"]
        row = expected.pop(key, None)
        pair = (photo["scene"], photo["framing"])
        if (not row or pair not in quota or not re.fullmatch(photo["scene"] + r"-ink-\d{2}", key)
                or row["source"] != "builtin" or row["mode"] != "portrait"
                or photo["source"] != "OpenAI ImageGen" or not photo["title"].strip()
                or photo["scene"] not in row["tags"] or photo["title"] not in row["tags"]
                or photo["framing"] != row["framing"] or photo["posture"] != row["posture"]
                or [row.get("overlayWidth"), row.get("overlayHeight")] != [640, 960]
                or not row.get("poseSpec") or len(row["poseSpec"]["keypoints"]) != 33
                or len(row["bgEmbedding"]) != 512):
            raise ValueError("Mismatched illustration " + key)
        quota[pair] -= 1
        for field, asset, sha in (("thumbUri", f"thumbs/{key}.jpg", "artSha256"),
                                  ("overlayUri", f"lines/{key}.png", "lineSha256")):
            if (asset not in files or row.get(field) != asset or photo.get(field) != asset or
                    file_hash(root / asset) != photo.get(sha) or photo[sha] in seen):
                raise ValueError("Missing, stale or duplicate asset " + asset)
            if field == "overlayUri":
                with (root / asset).open("rb") as stream:
                    header = stream.read(26)
                if (header[:8] != b"\x89PNG\r\n\x1a\n" or header[16:24] != b"\x00\x00\x02\x80\x00\x00\x03\xc0"
                        or header[25] not in (4, 6)):
                    raise ValueError("Expected transparent 640x960 PNG " + asset)
            files.remove(asset)
            seen.add(photo[sha])
    if expected or files or any(quota.values()):
        raise ValueError("Unlisted asset or unbalanced scene/framing inventory")


def audit():
    source = read("assets/templates/attribution.json")
    templates = read("assets/templates/templates.json")
    check_photos(source["photos"], templates, APP / "assets/templates")
    metro = (APP / "src/storage/thumbs.ts").read_text("utf8")
    for item in templates:
        for field in ("thumbUri", "overlayUri"):
            binding = f"'{item['id']}': require('../../assets/templates/{item[field]}')"
            if metro.count(binding) != 1:
                raise ValueError("Stale Metro image mapping " + item[field])
    models = read("scripts/android-models.json")
    blockers = []
    scene = next(model for model in models if model["task"] == "scene")
    if "Copyright (c) Microsoft Corporation" not in NOTICE.read_text("utf8"):
        raise ValueError("Missing TinyCLIP copyright")
    if (read("assets/templates/manifest.json").get("embeddingVersion") != scene["version"] or
            any(t.get("embeddingVersion") != scene["version"] for t in templates)):
        raise ValueError("Incompatible scene index")
    for model in models:
        if not re.fullmatch("[a-f0-9]{64}", model["sha256"]) or not model["licenseUrl"].startswith("https://"):
            raise ValueError("Incomplete model inventory")
        if not approvals(model):
            blockers.append(model["name"])
    if (not approvals(source) or source.get("evidenceRef") != "docs/ILLUSTRATIONS.md"
            or not (APP.parent / "docs/ILLUSTRATIONS.md").is_file()
            or not all(approvals(item) and item["evidenceRef"] == source["evidenceRef"] for item in source["photos"])):
        blockers.append("illustration provenance")
    locked = read("package-lock.json")["packages"]
    packages = {}
    for path, dep in locked.items():
        if path and not dep.get("dev") and not dep.get("link"):
            name = path.split("node_modules/")[-1]
            packages[name + "@" + dep["version"]] = dep.get("license", "REVIEW")
    if any(license_id == "REVIEW" for license_id in packages.values()):
        blockers.append("npm license metadata")
    return dict(photos=len(source["photos"]), models=models, npm=packages, blockers=blockers)


def notices(directory, result):
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "inventory.json").write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", "utf8")
    files = [NOTICE, APP / "modules/frameline-vision/LICENSE", APP.parent / "LICENSE",
             APP / "assets/templates/attribution.json", APP.parent / "THIRD_PARTY_NOTICES.md", APP.parent / "docs/ILLUSTRATIONS.md"]
    for name in ("LICENSE", "ThirdPartyNotices.txt"):
        path = APP / ".cache/ios-ort/onnxruntime-c" / name
        if path.is_file():
            files.append(path)
    for path, dep in read("package-lock.json")["packages"].items():
        if path and not dep.get("dev") and not dep.get("link") and (APP / path).is_dir():
            files.extend(f for f in (APP / path).iterdir() if f.is_file() and
                         re.fullmatch(r"(LICENSE|LICENCE|NOTICE|COPYING)([.-].*)?", f.name, re.I))
    with (directory / "notices.txt").open("w", encoding="utf8") as out:
        for file in sorted(files):
            print(file.relative_to(APP.parent).as_posix(), file_hash(file), file.read_text("utf8", errors="replace"),
                  sep="\n", end="\n\n", file=out)
    print("Collected notice files:", len(files))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--distribution", action="store_true")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    result = audit()
    print("Photos:", result["photos"], "npm entries:", len(result["npm"]), "pending:", result["blockers"])
    if args.output:
        notices(args.output, result)
    if args.distribution and result["blockers"]:
        raise SystemExit("Distribution blocked: " + ", ".join(result["blockers"]))
