"""MobileCLIP-S0 图像向量提取。真实建库禁止静默写全零向量。"""

from __future__ import annotations

from pathlib import Path

from .constants import CLIP_IMAGE_SIZE, CLIP_INPUT_NAME, SCENE_EMBEDDING_DIM
from .types import LoadedImage


class EmbeddingError(RuntimeError):
    """场景向量提取失败。"""


def l2_normalize(vector: list[float]) -> list[float]:
    import math

    norm = math.sqrt(sum(v * v for v in vector))
    if not math.isfinite(norm) or norm <= 1e-12:
        raise EmbeddingError("MobileCLIP 输出接近零向量，拒绝写入模板包")
    return [v / norm for v in vector]


class MobileClipEncoder:
    def __init__(self, model_path: Path) -> None:
        self.model_path = model_path
        self._session = None
        self._input_name = CLIP_INPUT_NAME

    def open(self) -> None:
        if self._session is not None:
            return
        try:
            import onnxruntime as ort
        except ImportError as exc:
            raise SystemExit(
                "缺少 onnxruntime。请先执行: python -m pip install -r requirements.txt"
            ) from exc
        self._session = ort.InferenceSession(
            str(self.model_path),
            providers=["CPUExecutionProvider"],
        )
        inputs = self._session.get_inputs()
        outputs = self._session.get_outputs()
        if (len(inputs) != 1 or inputs[0].name != CLIP_INPUT_NAME or
                inputs[0].type != "tensor(float)" or inputs[0].shape[1:] != [3, 256, 256] or
                len(outputs) != 1 or outputs[0].name != "image_embeds" or
                outputs[0].type != "tensor(float)" or outputs[0].shape[1:] != [512]):
            self.close()
            raise EmbeddingError("MobileCLIP ONNX 输入或输出不符合场景编码协议")
        self._input_name = inputs[0].name

    def close(self) -> None:
        self._session = None

    def __enter__(self) -> "MobileClipEncoder":
        self.open()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()

    def encode(self, image: LoadedImage) -> list[float]:
        self.open()
        import numpy as np

        tensor = prepare_clip_tensor(image)
        outputs = self._session.run(None, {self._input_name: tensor})
        vector = np.asarray(outputs[0], dtype="float32").reshape(-1)
        if vector.size != SCENE_EMBEDDING_DIM:
            raise EmbeddingError(
                f"MobileCLIP 输出维度是 {vector.size}，期望 {SCENE_EMBEDDING_DIM}"
            )
        normalized = l2_normalize([float(v) for v in vector.tolist()])
        if all(abs(v) < 1e-12 for v in normalized):
            raise EmbeddingError("拒绝写入全零场景向量")
        return normalized


def prepare_clip_tensor(image: LoadedImage):
    """按 Xenova/mobileclip_s0 preprocessor_config 做 CLIP 预处理。

    shortest_edge=256 → 中心裁剪 256 → rescale 1/255，不做 mean/std。
    """
    import numpy as np
    from PIL import Image

    pil = Image.fromarray(image.rgb).convert("RGB")
    width, height = pil.size
    size = CLIP_IMAGE_SIZE
    if width <= 0 or height <= 0:
        raise EmbeddingError("图片尺寸无效")
    scale = size / float(min(width, height))
    resized_w = max(size, int(round(width * scale)))
    resized_h = max(size, int(round(height * scale)))
    pil = pil.resize((resized_w, resized_h), Image.Resampling.BILINEAR)
    left = max(0, (resized_w - size) // 2)
    top = max(0, (resized_h - size) // 2)
    pil = pil.crop((left, top, left + size, top + size))
    array = np.asarray(pil).astype("float32") / 255.0
    chw = np.transpose(array, (2, 0, 1))
    return chw[None, ...]
