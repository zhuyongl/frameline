"""定格线离线模板建库核心库。"""

from .constants import POSE_KEYPOINT_COUNT, SCENE_EMBEDDING_DIM
from .pipeline import run_pipeline
from .routing import pick_primary_person, route_for_count
from .schema import validate_template_spec

__all__ = [
    "POSE_KEYPOINT_COUNT",
    "SCENE_EMBEDDING_DIM",
    "pick_primary_person",
    "route_for_count",
    "run_pipeline",
    "validate_template_spec",
]
