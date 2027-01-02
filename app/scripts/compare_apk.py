"""G01 对比同一提交的两份 Android Release，保留各自签名、JS 和整包摘要。"""

import argparse
import json
from pathlib import Path
import re
import subprocess
import zipfile

import build_android as android


def package_fields(meta):
    return dict(re.findall(r"\b(name|versionCode|versionName)='([^']+)'", meta.splitlines()[0]))


def report(path):
    path = path.resolve()
    android.verify_archive(path, "release")
    signer, aapt = android.sdk_tools()
    cert = subprocess.check_output(["java", "-jar", signer, "verify", "--print-certs", path]).decode("utf8", "replace")
    meta = subprocess.check_output([aapt, "dump", "badging", path]).decode("utf8", "replace")
    app = json.loads((android.APP / "app.json").read_text("utf8"))["expo"]
    fields = package_fields(meta)
    expected = dict(name=app["android"]["package"], versionName=app["version"],
                    versionCode=str(app["android"]["versionCode"]))
    if fields != expected or "application-debuggable" in meta:
        raise ValueError(f"Unexpected Release metadata: {fields}")
    # 只对当前干净工作树刚构建的 APK 生成报告，避免把未提交的改动归到旧 SHA。
    if subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=no"], cwd=android.APP):
        raise ValueError("Commit tracked changes before generating the G01 report")
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=android.APP, text=True).strip()
    with zipfile.ZipFile(path) as archive:
        abis = sorted({f.split("/")[1] for f in archive.namelist() if f.startswith("lib/") and f.endswith(".so")})
        if abis != [android.ARCH]:
            raise ValueError(f"Unexpected ABI: {abis}")
        bundle = "assets/index.android.bundle"
        if archive.namelist().count(bundle) != 1:
            raise ValueError("Missing or duplicate bundle")
        js_bytes = archive.getinfo(bundle).file_size
        with archive.open(bundle) as stream:
            js = android.digest(stream)
    signature = re.search(r"certificate SHA-256 digest: ([a-fA-F0-9]{64})", cert)
    if not signature:
        raise ValueError("Missing certificate")
    return dict(commit=commit, app=fields, abi=abis, models={m["name"]: m["sha256"] for m in android.MODELS},
                js=js, jsBytes=js_bytes, signature=signature[1],
                sha256=android.file_hash(path), size=path.stat().st_size)


def compare(local, cloud):
    for field in ("commit", "app", "abi", "models"):
        if local[field] != cloud[field]:
            raise ValueError(f"G01 mismatch: {field}")
    for record in (local, cloud):
        if record["jsBytes"] <= 0 or record["size"] <= 0 or not all(
                re.fullmatch("[0-9a-fA-F]{64}", record[key]) for key in ("js", "signature", "sha256")):
            raise ValueError("Invalid artifact digest or size")
    return [field for field in ("js", "jsBytes", "signature", "sha256", "size") if local[field] != cloud[field]]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--compare", type=Path)
    args = parser.parse_args()
    result = report(args.apk)
    payload = json.dumps(result, sort_keys=True, indent=2)
    args.output.write_text(payload + "\n", encoding="utf8")
    print(payload)
    if args.compare:
        other = json.loads(args.compare.read_text("utf8"))
        print("G01 differences (review JS differences separately):", compare(result, other))
