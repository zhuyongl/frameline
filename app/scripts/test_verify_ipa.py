"""构造内存 ZIP，覆盖发布包校验的成功和失败分支。"""

import io
import plistlib
import unittest
import zipfile

from verify_ipa import verify


class IPACheck(unittest.TestCase):
    def package(self, *, bundle=True, binary=True, **fields):
        info = dict(CFBundleIdentifier="com.frameline.app", CFBundlePackageType="APPL",
                    CFBundleExecutable="app", CFBundleSupportedPlatforms=["iPhoneOS"],
                    NSCameraUsageDescription="camera", NSPhotoLibraryUsageDescription="import",
                    NSPhotoLibraryAddUsageDescription="save", NSMotionUsageDescription="level")
        info.update(fields)
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as archive:
            archive.writestr("Payload/app.app/Info.plist", plistlib.dumps(info))
            if binary:
                archive.writestr("Payload/app.app/app", b"binary")
            if bundle:
                archive.writestr("Payload/app.app/main.jsbundle", b"bundle")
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
