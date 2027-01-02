"""构造内存 ZIP，覆盖发布包校验的成功和失败分支。"""

import io
import hashlib
from unittest.mock import patch
import plistlib
import unittest
import zipfile

from verify_ipa import SCENE, verify
from scene_notice import NOTICE


class IPACheck(unittest.TestCase):
    def setUp(self):
        fake = patch.dict(SCENE, sha256=hashlib.sha256(b"model").hexdigest())
        fake.start()
        self.addCleanup(fake.stop)
        inventory = patch("verify_ipa.ILLUSTRATIONS", [{
            "thumbUri": "thumbs/a.jpg", "overlayUri": "lines/a.png",
            "artSha256": hashlib.sha256(b"art").hexdigest(), "lineSha256": hashlib.sha256(b"line").hexdigest(),
        }])
        inventory.start()
        self.addCleanup(inventory.stop)

    def package(self, *, bundle=True, binary=True, scene=b"model", extra=None, runtime=True, license_file=True,
                line=b"line", **fields):
        info = dict(CFBundleIdentifier="com.frameline.app", CFBundlePackageType="APPL",
                    CFBundleExecutable="app", CFBundleSupportedPlatforms=["iPhoneOS"],
                    NSCameraUsageDescription="camera", NSPhotoLibraryUsageDescription="import",
                    NSPhotoLibraryAddUsageDescription="save", NSMotionUsageDescription="level")
        info.update(fields)
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as archive:
            archive.writestr("Payload/app.app/Info.plist", plistlib.dumps(info))
            if binary:
                archive.writestr("Payload/app.app/app", b"ORTSession ORTValue ORTEnv" if runtime else b"binary")
            if bundle:
                archive.writestr("Payload/app.app/main.jsbundle", b"bundle")
                archive.writestr("Payload/app.app/assets/assets/templates/thumbs/a.jpg", b"art")
                if line:
                    archive.writestr("Payload/app.app/assets/assets/templates/lines/a.png", line)
            if license_file:
                archive.writestr("Payload/app.app/" + NOTICE.name, NOTICE.read_bytes())
            if scene is not None:
                archive.writestr("Payload/app.app/" + SCENE["name"], scene)
            if extra:
                archive.writestr("Payload/app.app/" + extra, b"other")
        data.seek(0)
        return data

    def test_bundle_required_only_for_release(self):
        verify(self.package(), "Release")
        verify(self.package(bundle=False), "Debug")
        with self.assertRaises(ValueError):
            verify(self.package(bundle=False), "Release")

    def test_invalid_package(self):
        for override in (dict(binary=False), dict(NSCameraUsageDescription=""),
                         dict(CFBundleSupportedPlatforms=["iPhoneSimulator"]),
                         dict(CFBundleIdentifier="wrong.app")):
            with self.subTest(override=override), self.assertRaises(ValueError):
                verify(self.package(**override), "Release")

    def test_stale_or_incomplete_template_pack(self):
        for args in (dict(line=None), dict(line=b"wrong"), dict(extra="assets/assets/templates/thumbs/old.jpg")):
            with self.assertRaisesRegex(ValueError, "template asset"):
                verify(self.package(**args), "Release")

    def test_release_requires_exact_scene_model(self):
        with self.assertRaisesRegex(ValueError, "ONNX Runtime"):
            verify(self.package(runtime=False), "Release")
        verify(self.package(scene=None), "Debug")
        for args in (dict(license_file=False), dict(scene=None), dict(scene=b"bad"), dict(extra="experimental.onnx"),
                     dict(extra="other.mlmodelc/weights/weight.bin"), dict(extra="nested/" + SCENE["name"])):
            with self.subTest(args=args), self.assertRaises(ValueError):
                verify(self.package(**args), "Release")
