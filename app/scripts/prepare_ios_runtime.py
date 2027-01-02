"""用微软 NuGet 中的 XCFramework 和同一发行版源码组装 iOS 本地 Pods。"""

from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import zipfile


VERSION = "1.24.3"
COMMIT = "3a728b75062256951b6e19ce718907cf1a1d4cf0"
ROOT = Path(__file__).resolve().parents[1] / ".cache" / "ios-ort"
NUGET = f"https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/{VERSION}/microsoft.ml.onnxruntime.{VERSION}.nupkg"
NUGET_SHA = "e4ab3b236c1b803e1e7167fe9a75caa1b82a2fd4ae82abbd130937c07517bcdb"


def matches(path, expected):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest() == expected


def fetch(url, path, expected=None):
    if expected and path.exists() and matches(path, expected):
        return
    path.parent.mkdir(exist_ok=True, parents=True)
    tmp = path.with_suffix(path.suffix + ".part")
    subprocess.run(["curl", "--proto", "=https", "-fsSL", "--retry", "3", "--max-time", "240",
                    url, "-o", str(tmp)], check=True)
    if expected and not matches(tmp, expected):
        raise ValueError(f"Unexpected SHA-256 for {path.name}")
    tmp.replace(path)


def spec(name, prefix, sha):
    filename = f"{name}.podspec.json"
    path = ROOT / name / filename
    fetch(f"https://cdn.cocoapods.org/Specs/{prefix}/{name}/{VERSION}/{filename}", path, sha)
    return json.loads(path.read_text(encoding="utf-8"))


def main():
    # 只用 CocoaPods 的原始编译配置。两个 Pod 都由 Podfile 的 :path 指向本地。
    spec("onnxruntime-c", "3/a/a", "e6322defedbbf5dd0562b456aed36b43a9096434f9a4a72d1407f23fca15f82f")
    objc = spec("onnxruntime-objc", "8/2/b", "ffca84dbe4b06426683a69fde6368ea1ab71714d4485c326a0add3385ad626f4")
    package = ROOT / "runtime.nupkg"
    fetch(NUGET, package, NUGET_SHA)
    c_dir = ROOT / "onnxruntime-c"
    with zipfile.ZipFile(package) as nuget:
        for name in ("LICENSE", "ThirdPartyNotices.txt"):
            nuget.extract(name, c_dir)
        data = nuget.read("runtimes/ios/native/onnxruntime.xcframework.zip")
    with zipfile.ZipFile(io.BytesIO(data)) as framework:
        framework.extractall(c_dir)
    headers = c_dir / "onnxruntime.xcframework/ios-arm64/onnxruntime.framework/Headers"
    shutil.copytree(headers, c_dir / "Headers", dirs_exist_ok=True)
    if not (c_dir / "Headers/onnxruntime_cxx_api.h").is_file():
        raise ValueError("Missing ARM64 ONNX Runtime headers")

    def source(name):
        fetch(f"https://raw.githubusercontent.com/microsoft/onnxruntime/{COMMIT}/{name}",
              ROOT / "onnxruntime-objc" / name)

    core = next(sub for sub in objc["subspecs"] if sub["name"] == "Core")
    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(source, ["LICENSE", *core["source_files"]]))
    print(f"Prepared ONNX Runtime {VERSION} iOS Pods at {ROOT}")


if __name__ == "__main__":
    main()
