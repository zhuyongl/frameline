"""建库流水线常量与默认模型地址。"""

from __future__ import annotations

from pathlib import Path

IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
POSE_KEYPOINT_COUNT = 33
SCENE_EMBEDDING_DIM = 512
THUMB_MAX_SIDE = 192
THUMB_JPEG_QUALITY = 72
DEFAULT_NUM_POSES = 4
BUNDLE_VERSION = 1

TOOLS_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CACHE_DIR = TOOLS_DIR / ".cache" / "models"

POSE_MODEL_FILENAME = "pose_landmarker_full.task"
POSE_MODEL_URLS = (
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
    "pose_landmarker_full/float16/1/pose_landmarker_full.task",
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
    "pose_landmarker_full/float16/latest/pose_landmarker_full.task",
    "https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Full/"
    "resolve/main/pose_landmarker_full.task",
)

CLIP_MODEL_FILENAME = "tinyclip_8m_vision_int8.onnx"
CLIP_MODEL_URLS = (
    "https://huggingface.co/rub-1/TinyCLIP-ViT-8M-16-image-encoder-ONNX/resolve/2cf4bbbf7a1e30e05f54b2cf1d5e4340bd1bb73d/onnx/vision_model_quantized.onnx",
)
CLIP_MODEL_SHA256 = "bbf8426b0e548881dcfd9257030dd6139fceeeb4808994968b882ecc3ada291f"
CLIP_INPUT_NAME = "pixel_values"
CLIP_IMAGE_SIZE = 224
SCENE_VERSION = "tinyclip-8m-int8:bbf8426b0e548881:rgb224-v1"
CLIP_MEAN = (0.48145466, 0.4578275, 0.40821073)
CLIP_STD = (0.26862954, 0.26130258, 0.27577711)

# MediaPipe Pose 33 点索引，供景别 / 坐站判断使用。
NOSE = 0
LEFT_SHOULDER = 11
RIGHT_SHOULDER = 12
LEFT_HIP = 23
RIGHT_HIP = 24
LEFT_KNEE = 25
RIGHT_KNEE = 26
LEFT_ANKLE = 27
RIGHT_ANKLE = 28

SCENE_TAGS = {
    "street": ("street", "街头"),
    "outdoor": ("outdoor", "户外大景人像"),
    "cafe": ("cafe", "咖啡馆 / 室内坐姿"),
    "night": ("night", "夜景半身"),
}
