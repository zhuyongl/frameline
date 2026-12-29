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

CLIP_MODEL_FILENAME = "mobileclip_s0_vision.onnx"
CLIP_MODEL_URLS = (
    "https://huggingface.co/Xenova/mobileclip_s0/resolve/main/onnx/vision_model.onnx",
)
CLIP_MODEL_SHA256 = "17d3c037b1d488c10c50e09f6009ea5a198caef4e0e8f4ea5617b7cb2d067ac0"
CLIP_INPUT_NAME = "pixel_values"
CLIP_IMAGE_SIZE = 256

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
