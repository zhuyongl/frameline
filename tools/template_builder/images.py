"""样片扫描、加载与缩略图。"""

from __future__ import annotations

from pathlib import Path

from .constants import IMAGE_SUFFIXES, THUMB_JPEG_QUALITY, THUMB_MAX_SIDE
from .types import LoadedImage


def list_image_paths(input_dir: Path) -> list[Path]:
    if not input_dir.exists():
        raise FileNotFoundError(f"输入目录不存在: {input_dir}")
    if not input_dir.is_dir():
        raise FileNotFoundError(f"输入路径不是目录: {input_dir}")
    paths = [
        path
        for path in sorted(input_dir.rglob("*"))
        if path.is_file() and path.suffix.lower() in IMAGE_SUFFIXES
    ]
    return paths


def load_image(path: Path) -> LoadedImage:
    try:
        import numpy as np
        from PIL import Image, ImageOps
    except ImportError as exc:
        raise SystemExit(
            "缺少 Pillow / numpy。请先执行: python -m pip install -r requirements.txt"
        ) from exc

    with Image.open(path) as image:
        image = ImageOps.exif_transpose(image)
        rgb = np.asarray(image.convert("RGB"))
    height, width = rgb.shape[:2]
    return LoadedImage(path=path, width=width, height=height, rgb=rgb)


def write_thumbnail(image: LoadedImage, thumbs_dir: Path, stem: str | None = None) -> str:
    from PIL import Image

    thumbs_dir.mkdir(parents=True, exist_ok=True)
    thumb_name = f"{stem or image.path.stem}.jpg"
    thumb_path = thumbs_dir / thumb_name
    pil = Image.fromarray(image.rgb)
    pil.thumbnail((THUMB_MAX_SIDE, THUMB_MAX_SIDE))
    pil.convert("RGB").save(
        thumb_path,
        format="JPEG",
        quality=THUMB_JPEG_QUALITY,
        optimize=True,
        progressive=True,
    )
    return str(Path("thumbs") / thumb_name).replace("\\", "/")
