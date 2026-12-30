"""构图负样本自动破坏：旋转、偏心裁切。"""

from __future__ import annotations

import random
from typing import Any


def rotate_image(image: Any, degrees: float) -> Any:
    return image.rotate(degrees, expand=False, fillcolor=(0, 0, 0))


def eccentric_crop(image: Any, shift: float = 0.18) -> Any:
    width, height = image.size
    dx = int(width * shift)
    dy = int(height * shift)
    left = min(width - 8, max(0, dx if random.random() > 0.5 else 0))
    top = min(height - 8, max(0, dy if random.random() > 0.5 else 0))
    cropped = image.crop((left, top, min(width, left + int(width * 0.82)), min(height, top + int(height * 0.82))))
    return cropped.resize((width, height))


def make_negative(image: Any, rng: random.Random | None = None) -> Any:
    rng = rng or random.Random()
    if rng.random() < 0.5:
        degrees = rng.choice([-15, -10, -7, 7, 10, 15])
        return rotate_image(image, degrees)
    return eccentric_crop(image, shift=rng.uniform(0.12, 0.22))
