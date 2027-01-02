"""用小型 ZIP 检查 APK / AAB 校验，测试不依赖 Android SDK 和真实权重。"""

import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zipfile

import build_android as android
from scene_notice import NOTICE


class AndroidArchiveTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.weights = {"pose.task": b"pose", "scene.onnx": b"scene"}
        models = [{"name": name, "sha256": hashlib.sha256(data).hexdigest()}
                  for name, data in self.weights.items()]
        mock_models = patch.object(android, "MODELS", models)
        mock_models.start()
        self.addCleanup(mock_models.stop)

    def package(self, *, bundle=False, omit=None, corrupt=False, stripped=False):
        path = self.folder / ("test.aab" if bundle else "test.apk")
        files = {
            "manifest/AndroidManifest.xml" if bundle else "AndroidManifest.xml": b"manifest",
            "dex/classes.dex" if bundle else "classes.dex": b"Lai/onnxruntime/OnnxTensor;Lai/onnxruntime/NodeInfo;",
            "assets/index.android.bundle": b"js",
            "assets/" + NOTICE.name: NOTICE.read_bytes(),
            "lib/arm64-v8a/libmediapipe_tasks_vision_jni.so": b"jni",
            "lib/arm64-v8a/libonnxruntime.so": b"runtime",
            "lib/arm64-v8a/libonnxruntime4j_jni.so": b"jni",
        }
        if not stripped:
            files["dex/classes2.dex" if bundle else "classes2.dex"] = b"Lai/onnxruntime/TensorInfo;"
        for name, data in self.weights.items():
            files["assets/frameline-models/" + name] = data
        if corrupt:
            files["assets/frameline-models/scene.onnx"] = b"wrong"
        with zipfile.ZipFile(path, "w") as archive:
            for name, data in files.items():
                if name != omit:
                    archive.writestr(("base/" if bundle else "") + name, data)
        return path

    def test_release_formats(self):
        for bundle in (False, True):
            android.verify_archive(self.package(bundle=bundle), "release")

    def test_prune_only_obsolete_generated_templates(self):
        generated = self.folder / "drawable-mdpi"
        generated.mkdir()
        old = generated / "assets_templates_thumbs_street01.jpg"
        old.touch()
        keep = ["assets_templates_thumbs_streetink01.jpg", "assets_templates_lines_streetink01.png",
                "assets_templates_user_custom.jpg", "other.jpg"]
        for name in keep:
            (generated / name).touch()
        android.prune_template_cache(self.folder, [{"thumbUri": "thumbs/street-ink-01.jpg",
                                                    "overlayUri": "lines/street-ink-01.png"}])
        self.assertEqual(sorted(p.name for p in generated.iterdir()), sorted(keep))

    def test_rejects_missing_guide_or_stale_photo_even_with_optimized_names(self):
        photos = [{"artSha256": hashlib.sha256(b"comic").hexdigest()}]
        for bundle in (False, True):
            path = self.package(bundle=bundle)
            prefix = "base/res/" if bundle else "res/"
            with zipfile.ZipFile(path, "a") as archive:
                archive.writestr(prefix + "1a.jpg", b"comic")
            with self.assertRaises(ValueError):
                android.verify_template_assets(path, photos)
            with zipfile.ZipFile(path, "a") as archive:
                archive.write(android.APP / "assets/templates/lines/street-ink-01.png", prefix + "2b.png")
            android.verify_template_assets(path, photos)
            with zipfile.ZipFile(path, "a") as archive:
                archive.writestr(prefix + "3c.jpg", b"stale")
            with self.assertRaises(ValueError):
                android.verify_template_assets(path, photos)

    def test_model_outside_manifest_directory(self):
        path = self.package()
        with zipfile.ZipFile(path, "a") as archive:
            archive.writestr("assets/other/model.ONNX", b"other")
        with self.assertRaisesRegex(ValueError, "model.ONNX"):
            android.verify_archive(path, "release")

    def test_javascript_required_for_release(self):
        path = self.package(omit="assets/index.android.bundle")
        android.verify_archive(path, "debug")
        with self.assertRaisesRegex(KeyError, "index.android.bundle"):
            android.verify_archive(path, "release")

    def test_missing_or_corrupt_weights(self):
        for name in self.weights:
            with self.assertRaisesRegex(ValueError, name):
                android.verify_archive(self.package(omit="assets/frameline-models/" + name), "release")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            android.verify_archive(self.package(corrupt=True), "release")

    def test_unlisted_experimental_weights_are_debug_only(self):
        for bundle in (False, True):
            path = self.package(bundle=bundle)
            with zipfile.ZipFile(path, "a") as archive:
                prefix = "base/" if bundle else ""
                archive.writestr(prefix + "assets/frameline-models/pose_tower.onnx", b"local")
            android.verify_archive(path, "debug")
            with self.assertRaisesRegex(ValueError, "pose_tower"):
                android.verify_archive(path, "release")

    def test_missing_license(self):
        for bundle in (False, True):
            with self.assertRaisesRegex(ValueError, "license"):
                android.verify_archive(self.package(bundle=bundle, omit="assets/" + NOTICE.name), "release")

    def test_missing_runtime(self):
        with self.assertRaisesRegex(KeyError, "libonnxruntime.so"):
            android.verify_archive(self.package(omit="lib/arm64-v8a/libonnxruntime.so"), "release")

    def test_missing_jni_type_after_shrinking(self):
        with self.assertRaisesRegex(ValueError, "TensorInfo"):
            android.verify_archive(self.package(stripped=True), "release")
