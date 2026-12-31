"""训练工具单测：指标、破坏法与演示数据形状。不依赖真实数据集。"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

TRAINING_DIR = Path(__file__).resolve().parents[1]
TOOLS_DIR = TRAINING_DIR.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from training.common.corrupt import eccentric_crop, rotate_image  # noqa: E402
from training.common.metrics import pearson, retrieval_metrics, spearman  # noqa: E402
from training.route_a.dataset import make_demo_samples  # noqa: E402
from training.route_b.dataset import flatten_keypoints, make_demo_pairs  # noqa: E402


class TrainingHelpersTest(unittest.TestCase):
    def test_rank_metrics(self) -> None:
        xs = [0.1, 0.4, 0.35, 0.8]
        ys = [1.0, 2.0, 3.0, 4.0]
        self.assertGreater(spearman(xs, ys), 0.7)
        self.assertGreater(pearson(xs, ys), 0.7)
        import numpy as np

        # 前两项互为正例。Top-1 即使只找到另一项，也命中但只召回一半。
        poses = np.eye(4)
        scenes = poses[[1, 0, 2, 0]]
        hit, recall = retrieval_metrics(scenes, poses, [0, 0, 1, 2], k=1)
        self.assertEqual(hit, 0.75)
        self.assertEqual(recall, 0.5)

    def test_demo_route_a_shapes(self) -> None:
        embeddings, scores, pairs = make_demo_samples(count=16)
        self.assertEqual(embeddings.shape, (32, 512))
        self.assertEqual(scores.shape, (32,))
        self.assertEqual(len(pairs), 16)

    def test_demo_route_b_shapes(self) -> None:
        scenes, poses = make_demo_pairs(count=12)
        self.assertEqual(scenes.shape, (12, 512))
        self.assertEqual(poses.shape, (12, 132))
        flat = flatten_keypoints([{"x": 0.2, "y": 0.3, "z": 0.0, "visibility": 1.0}])
        self.assertEqual(flat.shape, (132,))

    def test_corrupt_keeps_image_size(self) -> None:
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow 未安装")
        image = Image.new("RGB", (64, 80), (120, 80, 40))
        rotated = rotate_image(image, 10)
        cropped = eccentric_crop(image, 0.15)
        self.assertEqual(rotated.size, image.size)
        self.assertEqual(cropped.size, image.size)


if __name__ == "__main__":
    unittest.main()
