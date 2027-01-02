from pathlib import Path

import numpy as np
import pytest

from template_builder.constants import CLIP_MEAN, CLIP_STD
from template_builder.embed import EmbeddingError, TinyClipEncoder, prepare_clip_tensor
from template_builder.models import resolve_clip_model
from template_builder.types import LoadedImage


def test_center_crop_and_rgb_normalization():
    pixels = np.zeros((224, 448, 3), dtype=np.uint8)
    pixels[:, 112:336] = [255, 128, 0]
    tensor = prepare_clip_tensor(LoadedImage(Path("example.jpg"), 448, 224, pixels))
    assert tensor.shape == (1, 3, 224, 224) and tensor.dtype == np.float32
    assert tensor.flags.c_contiguous
    expected = (np.array([1., 128/255, 0]) - CLIP_MEAN) / CLIP_STD
    assert np.allclose(tensor[0].transpose(1, 2, 0), expected, atol=1e-6)


def test_explicit_model_cannot_bypass_version(tmp_path):
    path = tmp_path / "wrong.onnx"
    path.write_bytes(b"obsolete")
    with pytest.raises(ValueError, match="SHA-256"):
        resolve_clip_model(path, tmp_path, False)


def test_rejects_retired_shape_before_runtime():
    with pytest.raises(EmbeddingError, match="224"):
        TinyClipEncoder(Path("unused")).run_tensor(np.zeros((1, 3, 256, 256), dtype=np.float32))
