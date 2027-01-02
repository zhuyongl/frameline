"""模型缓存与自动下载。权重只落在本机缓存，不进入 git。"""

from __future__ import annotations

import hashlib
import sys
import urllib.error
import urllib.request
from pathlib import Path

from .constants import (
    CLIP_MODEL_FILENAME,
    CLIP_MODEL_SHA256,
    CLIP_MODEL_URLS,
    DEFAULT_CACHE_DIR,
    POSE_MODEL_FILENAME,
    POSE_MODEL_URLS,
)

USER_AGENT = "FrameLineTemplateBuilder/1.0 (offline; +https://github.com/zhuyongl/frameline)"


class ModelDownloadError(RuntimeError):
    """模型下载或校验失败。"""


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_file(url: str, dest: Path, timeout: int = 120) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = dest.with_suffix(dest.suffix + ".part")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response, tmp_path.open("wb") as handle:
            while True:
                chunk = response.read(1024 * 256)
                if not chunk:
                    break
                handle.write(chunk)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        if tmp_path.exists():
            tmp_path.unlink()
        raise ModelDownloadError(f"下载失败 {url}: {exc}") from exc
    tmp_path.replace(dest)


def ensure_model(
    dest: Path,
    urls: tuple[str, ...],
    expected_sha256: str | None = None,
    label: str = "model",
) -> Path:
    if dest.exists() and dest.stat().st_size > 0:
        if expected_sha256:
            actual = sha256_file(dest)
            if actual != expected_sha256:
                print(f"  警告: {label} 校验和不匹配，重新下载。")
                dest.unlink()
            else:
                return dest
        else:
            return dest

    last_error: Exception | None = None
    for url in urls:
        print(f"  正在下载 {label}: {url}")
        try:
            download_file(url, dest)
            if dest.stat().st_size <= 0:
                raise ModelDownloadError(f"{label} 下载结果为空")
            if expected_sha256:
                actual = sha256_file(dest)
                if actual != expected_sha256:
                    dest.unlink(missing_ok=True)
                    raise ModelDownloadError(
                        f"{label} SHA256 不匹配: 期望 {expected_sha256} 实际 {actual}"
                    )
            print(f"  已缓存 {label}: {dest}")
            return dest
        except Exception as exc:  # noqa: BLE001 - 逐个镜像重试
            last_error = exc
            print(f"  下载未成功: {exc}")
            if dest.exists():
                dest.unlink()
    raise ModelDownloadError(f"无法获取 {label}: {last_error}")


def resolve_pose_model(explicit: Path | None, cache_dir: Path, download: bool) -> Path:
    if explicit is not None:
        if not explicit.exists():
            raise FileNotFoundError(f"找不到 pose 模型: {explicit}")
        return explicit
    cached = cache_dir / POSE_MODEL_FILENAME
    if cached.exists():
        return cached
    if not download:
        raise FileNotFoundError(
            "未找到 Pose Landmarker 模型。请去掉 --no-download-models，或通过 --pose-model 指定 .task 文件。"
        )
    return ensure_model(cached, POSE_MODEL_URLS, label="MediaPipe Pose Landmarker")


def resolve_clip_model(explicit: Path | None, cache_dir: Path, download: bool) -> Path:
    if explicit is not None:
        if not explicit.exists():
            raise FileNotFoundError(f"找不到 CLIP 模型: {explicit}")
        if sha256_file(explicit) != CLIP_MODEL_SHA256:
            raise ValueError("TinyCLIP 模型 SHA-256 不符")
        return explicit
    cached = cache_dir / CLIP_MODEL_FILENAME
    if cached.exists():
        if sha256_file(cached) == CLIP_MODEL_SHA256:
            return cached
        print("  警告: 缓存的 TinyCLIP-8M INT8 校验和不匹配，重新下载。")
        cached.unlink()
    if not download:
        raise FileNotFoundError(
            "未找到 TinyCLIP-8M INT8 ONNX。请去掉 --no-download-models，或通过 --clip-model 指定文件。"
        )
    return ensure_model(
        cached,
        CLIP_MODEL_URLS,
        expected_sha256=CLIP_MODEL_SHA256,
        label="TinyCLIP-8M INT8 vision encoder",
    )


def default_cache_dir() -> Path:
    return DEFAULT_CACHE_DIR


def windows_hint() -> str:
    if sys.platform.startswith("win"):
        return "Windows 可将模型缓存在 tools\\.cache\\models\\"
    return "模型缓存在 tools/.cache/models/"
