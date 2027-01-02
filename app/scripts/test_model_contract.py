"""无需下载权重，检查双端适配器、打包清单和私人索引版本是否同步。"""

import json
from pathlib import Path
import unittest


class ModelContractTest(unittest.TestCase):
    def test_native_versions_and_index(self):
        app = Path(__file__).resolve().parents[1]
        native = app / "modules/frameline-vision"
        kotlin = next(native.rglob("FramelineVisionModule.kt")).read_text("utf8")
        swift = (native / "ios/FramelineVisionModule.swift").read_text("utf8")
        registry = json.loads((app / "scripts/android-models.json").read_text("utf8"))
        self.assertEqual({item["task"] for item in registry}, {"pose", "scene"})
        for entry in registry:
            for platform, source in [("ios", swift), ("android", kotlin)]:
                if platform in entry["platforms"]:
                    self.assertIn(entry["sha256"], source)
        scene = next(item for item in registry if item["task"] == "scene")
        self.assertIn(scene["sha256"][:16], scene["version"])
        self.assertIn(scene["version"], (app / "src/storage/parseTemplates.ts").read_text("utf8"))
        constants = (app.parent / "tools/template_builder/constants.py").read_text("utf8")
        for field in ("version", "name", "sha256"):
            self.assertIn(scene[field], constants)
        for source in [swift, kotlin]:
            self.assertIn(scene["version"], source)
            self.assertIn("1, 3, 224, 224", source)
            self.assertIn(scene["name"].split(".")[0], source)
            for value in scene["mean"] + scene["std"]:
                self.assertIn(str(value), source)
                self.assertIn(str(value), constants)
            self.assertIn('"pixel_values"', source)
            self.assertIn('"image_embeds"', source)
            for index, expected in scene["probe"]["normalized"].items():
                self.assertIn(f"[{index}]", source)
                self.assertIn(str(abs(expected)), source)
            self.assertIn(str(scene["probe"]["tolerance"]), source)
        self.assertIn("tensorData.asFloatBuffer()", kotlin)
        runtime = scene["runtime"].split()[-1]
        self.assertIn("onnxruntime-android:" + runtime, (native / "android/build.gradle").read_text("utf8"))
        self.assertIn("'onnxruntime-objc', '" + runtime + "'", (native / "ios/FramelineVision.podspec").read_text("utf8"))
