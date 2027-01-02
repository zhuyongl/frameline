"""上传前校验真机 IPA，不解压、不读取签名凭据。"""

import hashlib
import json
import plistlib
import sys
import zipfile

from scene_notice import verify_notice
from pathlib import Path, PurePosixPath

SCENE = next(model for model in json.loads(Path(__file__).with_name("android-models.json").read_text("utf-8"))
             if model["task"] == "scene")
TEMPLATES = Path(__file__).resolve().parents[1] / "assets/templates"
ILLUSTRATIONS = json.loads((TEMPLATES / "attribution.json").read_bytes())["photos"]


def verify_template_assets(archive, root, photos):
    """只检查 Metro 导出的内置模板，排除用户包。"""
    expected = {p[field]: p[sha] for p in photos
                for field, sha in (("thumbUri", "artSha256"), ("overlayUri", "lineSha256"))}
    for entry in archive.infolist():
        if entry.is_dir() or not entry.filename.startswith(root):
            continue
        _, sep, name = entry.filename.rpartition("/templates/")
        if sep and name.startswith(("thumbs/", "lines/")):
            if hashlib.sha256(archive.read(entry)).hexdigest() != expected.pop(name, None):
                raise ValueError(f"Unexpected or corrupt template asset: {name}")
    if expected:
        raise ValueError(f"Missing template assets: {list(expected)[:3]}")
    print(f"Verified {len(photos)} illustration pairs")


def verify_scene(archive, root):
    verify_notice(archive, root)
    expected = root + SCENE["name"]
    weights = [name for name in archive.namelist()
               if name.lower().endswith((".onnx", ".ort", ".task", ".tflite", ".mlmodel", ".mlpackage", ".mlmodel.bin"))
               or ".mlmodelc/" in name.lower() or ".mlpackage/" in name.lower()]
    if weights != [expected]:
        raise ValueError(f"Missing, duplicate or unapproved model: {weights[:5]}")
    digest = hashlib.sha256()
    with archive.open(expected) as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != SCENE["sha256"]:
        raise ValueError("TinyCLIP SHA-256 mismatch")


def verify(path, configuration):
    with zipfile.ZipFile(path) as archive:
        bad = archive.testzip()
        if bad:
            raise ValueError(f"Corrupt file: {bad}")
        entries = {item.filename: item.file_size for item in archive.infolist()}
        plists = [name for name in entries if PurePosixPath(name).match("Payload/*.app/Info.plist")
                  and name.startswith("Payload/") and name.count("/") == 2]
        if len(plists) != 1:
            raise ValueError("Expected exactly one application in Payload")
        root = plists[0][:-len("Info.plist")]
        info = plistlib.loads(archive.read(plists[0]))
        if info.get("CFBundleIdentifier") != "com.frameline.app" or info.get("CFBundlePackageType") != "APPL":
            raise ValueError("Unexpected application target")
        if "iPhoneOS" not in info.get("CFBundleSupportedPlatforms", []):
            raise ValueError("Expected an iPhoneOS device archive")
        for key in ("NSCameraUsageDescription", "NSPhotoLibraryUsageDescription",
                    "NSPhotoLibraryAddUsageDescription", "NSMotionUsageDescription"):
            if not str(info.get(key, "")).strip():
                raise ValueError(f"Missing usage description: {key}")
        if not entries.get(root + info["CFBundleExecutable"]):
            raise ValueError("Missing app executable")
        if configuration == "Release" and not entries.get(root + "main.jsbundle"):
            raise ValueError("Release has no bundled JavaScript")
        if configuration == "Release":
            verify_scene(archive, root)
            verify_template_assets(archive, root, ILLUSTRATIONS)
            # onnxruntime-objc 静态链接进应用。检查 Objective-C 类名，防止仅复制权重。
            binary = archive.read(root + info["CFBundleExecutable"])
            if any(marker not in binary for marker in (b"ORTSession", b"ORTValue", b"ORTEnv")):
                raise ValueError("Missing ONNX Runtime")
        print(f"Verified {configuration} {root} ({len(entries)} entries)")


if __name__ == "__main__":
    verify(sys.argv[1], sys.argv[2])
