"""运行 Expo 和 Gradle，校验后发布到仓库根目录的 dist/android。"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

from scene_notice import verify_notice

APP = Path(__file__).resolve().parents[1]
ANDROID = APP / "android"
DIST = APP.parent / "dist" / "android"
MODELS = json.loads((APP / "scripts" / "android-models.json").read_text(encoding="utf-8"))
if os.environ.get("FRAMELINE_DIAGNOSTICS") == "1":
    MODELS.extend(json.loads((APP / "scripts" / "android-diagnostics.json").read_text(encoding="utf-8")))
WINDOWS = os.name == "nt"
ARCH = "arm64-v8a"


def run(*command, cwd=APP, **kwargs):
    print("+", *command, flush=True)
    return subprocess.run(command, check=True, cwd=cwd, **kwargs)


def digest(stream):
    result = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        result.update(block)
    return result.hexdigest()


def file_hash(path):
    with path.open("rb") as stream:
        return digest(stream)


def prune_template_cache(folder, photos):
    """Metro 增量导出不会清除已下架的图片。仅清理生成目录中的旧内置模板。"""
    keep = {re.sub(r"[^a-z0-9_.]", "", "assets_templates_" + row[field].replace("/", "_"))
            for row in photos for field in ("thumbUri", "overlayUri")}
    for path in folder.glob("drawable-*/assets_templates_*"):
        if (path.name.startswith(("assets_templates_thumbs_", "assets_templates_lines_"))
                and path.name not in keep and path.is_file()):
            path.unlink()


def verify_template_assets(package, photos):
    # AAPT 会改写资源名并重压 PNG。核实 JPEG 全集摘要和同尺寸透明线稿数量。
    prefix = "base/res/" if package.suffix == ".aab" else "res/"
    comics = []
    guides = 0
    with zipfile.ZipFile(package) as archive:
        for entry in archive.infolist():
            if not entry.filename.startswith(prefix):
                continue
            if entry.filename.endswith(".jpg"):
                with archive.open(entry) as stream:
                    comics.append(digest(stream))
            elif entry.filename.endswith(".png"):
                with archive.open(entry) as stream:
                    header = stream.read(26)
                if header[16:24] == b"\x00\x00\x02\x80\x00\x00\x03\xc0":
                    guides += 1
    if sorted(comics) != sorted(p["artSha256"] for p in photos) or guides != len(photos):
        raise ValueError(f"内置图片与清单不符，请检查旧资源缓存。漫画 {len(comics)}，线稿 {guides}")
    print(f"内置图片校验通过，漫画 {len(comics)}，线稿 {guides}")


def verify_archive(path, variant):
    bundle = path.suffix == ".aab"
    prefix = "base/" if bundle else ""
    with zipfile.ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise ValueError("压缩包数据损坏")
        required = ["manifest/AndroidManifest.xml" if bundle else "AndroidManifest.xml",
                    "dex/classes.dex" if bundle else "classes.dex"]
        if variant == "release":
            required.append("assets/index.android.bundle")
        for lib in ("libmediapipe_tasks_vision_jni.so", "libonnxruntime.so", "libonnxruntime4j_jni.so"):
            required.append(f"lib/{ARCH}/{lib}")
        for entry in required:
            if not archive.getinfo(prefix + entry).file_size:
                raise ValueError(f"空文件 {entry}")
        # JNI 直接使用类名。R8 可能在保留 .so 的同时删除或改名 Java 类型。
        dex_dir = "base/dex/" if bundle else ""
        missing = {"TensorInfo", "OnnxTensor", "NodeInfo"}
        for entry in archive.namelist():
            if missing and re.fullmatch(dex_dir + r"classes\d*\.dex", entry):
                data = archive.read(entry)
                missing = {name for name in missing if f"Lai/onnxruntime/{name};".encode() not in data}
        if missing:
            raise ValueError(f"DEX 缺少 ONNX JNI 引用的类型，请检查 R8 保留规则 {sorted(missing)}")
        if variant == "release":
            verify_notice(archive, prefix + "assets/")
            folder = prefix + "assets/frameline-models/"
            allowed = {folder + model["name"] for model in MODELS}
            unexpected = [entry for entry in archive.namelist()
                          if (entry.startswith(folder) or entry.lower().endswith((".onnx", ".ort", ".task", ".tflite")))
                          and not entry.endswith("/") and entry not in allowed]
            if unexpected:
                raise ValueError(f"Release 包含清单外的模型资源 {unexpected}")
        for model in MODELS:
            name = prefix + "assets/frameline-models/" + model["name"]
            if archive.namelist().count(name) != 1:
                raise ValueError(f"缺少模型或重复打包 {name}")
            with archive.open(name) as stream:
                if digest(stream) != model["sha256"]:
                    raise ValueError(f"模型 SHA-256 校验失败 {name}")
            print(f"模型校验通过 {name} ({archive.getinfo(name).file_size} bytes)")


def sdk_tools():
    home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if not home:
        raise RuntimeError("请设置 ANDROID_HOME 指向 Android SDK")
    tools = Path(home) / "build-tools" / "37.0.0"
    signer = tools / "lib" / "apksigner.jar"
    aapt = tools / ("aapt2.exe" if WINDOWS else "aapt2")
    if not signer.is_file() or not aapt.is_file():
        raise RuntimeError(f"缺少 SDK Build Tools 37.0.0，请检查 {tools}")
    return signer, aapt


def verify_apk(path, variant):
    signer, aapt = sdk_tools()
    run("java", "-jar", signer, "verify", "--print-certs", path)
    info = run(aapt, "dump", "badging", path, stdout=subprocess.PIPE).stdout.decode("utf-8", "replace")
    if "package: name='com.frameline.app'" not in info:
        raise ValueError("APK 应用标识不匹配")
    if ("application-debuggable" in info) != (variant == "debug"):
        raise ValueError("APK 调试标记与目标不一致")
    print(info.splitlines()[0])


def output_path(variant, kind):
    return DIST / f"FrameLine-{variant.capitalize()}.{kind}"


def install():
    path = output_path("release", "apk")
    checksum = path.with_suffix(".apk.sha256").read_text(encoding="ascii").split()
    if checksum != [file_hash(path), path.name]:
        raise ValueError("APK 校验值不匹配，请重新打包")
    verify_apk(path, "release")
    run("adb", "install", "-r", path)


def build(variant, kind, clean):
    if kind == "apk":
        sdk_tools()
    os.environ["NODE_ENV"] = "production" if variant == "release" else "development"
    expo = APP / "node_modules" / "expo" / "bin" / "cli"
    if not expo.is_file():
        raise RuntimeError("请先在 app 目录运行 npm ci")
    run("node", "scripts/fetch-models.mjs")
    # 重新运行配置插件同步模型。保留已有原生工程，clean 只清理 Gradle 产物。
    run("node", expo, "prebuild", "--platform", "android", "--no-install", "--no-clean")
    assets = ANDROID / "app/src/main/assets/frameline-models"
    for model in MODELS:
        if file_hash(assets / model["name"]) != model["sha256"]:
            raise ValueError(f"原生工程模型与清单不一致 {model['name']}")
    wrapper = ANDROID / ("gradlew.bat" if WINDOWS else "gradlew")
    photos = json.loads((APP / "assets/templates/attribution.json").read_bytes())["photos"]
    if variant == "release":
        prune_template_cache(ANDROID / "app/build/generated/res/react/release", photos)
    task = ":app:" + ("assemble" if kind == "apk" else "bundle") + variant.capitalize()
    run(wrapper, *(["clean"] if clean else []), task, f"-PreactNativeArchitectures={ARCH}",
        "-Pandroid.cmakeVersion=3.31.6", "--max-workers=4", "--console=plain", cwd=ANDROID)
    folder = "apk" if kind == "apk" else "bundle"
    built = ANDROID / f"app/build/outputs/{folder}/{variant}/app-{variant}.{kind}"
    target = output_path(variant, kind)
    DIST.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=DIST) as tmp:
        package = Path(tmp) / target.name
        shutil.copyfile(built, package)
        verify_archive(package, variant)
        if variant == "release":
            verify_template_assets(package, photos)
        if kind == "apk":
            verify_apk(package, variant)
        else:
            run("jarsigner", "-verify", package)
        checksum = package.with_suffix(package.suffix + ".sha256")
        checksum.write_text(f"{file_hash(package)}  {package.name}\n", encoding="ascii")
        package.replace(target)
        checksum.replace(DIST / checksum.name)
    print(f"已生成 {target} ({target.stat().st_size / 1024**2:.1f} MiB)")
    print("默认使用 Expo 工程的调试证书，仅用于测试。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["release", "debug", "bundle", "install"])
    parser.add_argument("--clean", action="store_true")
    args = parser.parse_args()
    try:
        if args.command == "install":
            install()
        elif args.command == "bundle":
            build("release", "aab", args.clean)
        else:
            build(args.command, "apk", args.clean)
    except (OSError, ValueError, KeyError, RuntimeError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        sys.exit(f"Android 操作失败 {error}")
