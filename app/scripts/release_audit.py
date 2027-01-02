"""核对随包素材来源、依赖清单和分发凭据。默认只审计，--distribution 严格检查。"""

import argparse
import json
from pathlib import Path
import re
from urllib.parse import urlparse

from build_android import APP, file_hash
from scene_notice import NOTICE


def read(path):
    return json.loads((APP / path).read_text("utf8"))


def approvals(entry):
    # 证据只保存引用，授权书原件不入库。
    return entry.get("distributionReview") == "approved" and bool(entry.get("evidenceRef", "").strip())


def check_photos(photos, templates, root):
    expected = {item["id"]: item["thumbUri"] for item in templates}
    if len(expected) != 28 or len(templates) != 28 or len(photos) != 28:
        raise ValueError("Expected 28 unique builtin templates")
    files = {f.relative_to(root).as_posix() for f in (root / "thumbs").rglob("*") if f.is_file()}
    for photo in photos:
        path = photo["thumbUri"]
        url = urlparse(photo["pageUrl"])
        if (expected.pop(photo["id"], None) != path or path not in files or
                not photo["author"].strip() or photo["license"] != "Pexels License" or
                url.scheme != "https" or url.hostname != "www.pexels.com" or not url.path.startswith("/photo/")):
            raise ValueError("Missing or mismatched attribution " + photo["id"])
        files.remove(path)
    if expected or files:
        raise ValueError("Unlisted photo or template")


def audit():
    source = read("assets/templates/attribution.json")
    check_photos(source["photos"], read("assets/templates/templates.json"), APP / "assets/templates")
    models = read("scripts/android-models.json")
    blockers = []
    scene = next(model for model in models if model["task"] == "scene")
    if "Copyright (c) Microsoft Corporation" not in NOTICE.read_text("utf8"):
        raise ValueError("Missing TinyCLIP copyright")
    if (read("assets/templates/manifest.json").get("embeddingVersion") != scene["version"] or
            any(t.get("embeddingVersion") != scene["version"] for t in read("assets/templates/templates.json"))):
        raise ValueError("Incompatible scene index")
    for model in models:
        if not re.fullmatch("[a-f0-9]{64}", model["sha256"]) or not model["licenseUrl"].startswith("https://"):
            raise ValueError("Incomplete model inventory")
        if not approvals(model):
            blockers.append(model["name"])
    if not approvals(source):
        blockers.append("Pexels templates")
    locked = read("package-lock.json")["packages"]
    packages = {}
    for path, dep in locked.items():
        if path and not dep.get("dev") and not dep.get("link"):
            name = path.split("node_modules/")[-1]
            packages[name + "@" + dep["version"]] = dep.get("license", "REVIEW")
    if any(license_id == "REVIEW" for license_id in packages.values()):
        blockers.append("npm license metadata")
    return dict(photos=28, models=models, npm=packages, blockers=blockers)


def notices(directory, result):
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "inventory.json").write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", "utf8")
    files = [NOTICE, APP / "modules/frameline-vision/LICENSE", APP.parent / "LICENSE",
             APP / "assets/templates/attribution.json", APP.parent / "THIRD_PARTY_NOTICES.md"]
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
