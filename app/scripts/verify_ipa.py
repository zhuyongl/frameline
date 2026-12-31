"""上传前校验真机 IPA，不解压、不读取签名凭据。"""

import plistlib
import sys
import zipfile
from pathlib import PurePosixPath


def verify(path, configuration):
    with zipfile.ZipFile(path) as archive:
        bad = archive.testzip()
        if bad:
            raise ValueError(f"Corrupt file: {bad}")
        entries = {item.filename: item.file_size for item in archive.infolist()}
        plists = [name for name in entries if PurePosixPath(name).match("Payload/*.app/Info.plist")
                  and name.startswith("Payload/") and name.count("/") == 2]
        if len(plists) != 1:
            raise ValueError("Expected exactly one application in Payload")
        root = plists[0][:-len("Info.plist")]
        info = plistlib.loads(archive.read(plists[0]))
        if info.get("CFBundleIdentifier") != "com.frameline.app" or info.get("CFBundlePackageType") != "APPL":
            raise ValueError("Unexpected application target")
        if "iPhoneOS" not in info.get("CFBundleSupportedPlatforms", []):
            raise ValueError("Expected an iPhoneOS device archive")
        for key in ("NSCameraUsageDescription", "NSPhotoLibraryUsageDescription",
                    "NSPhotoLibraryAddUsageDescription", "NSMotionUsageDescription"):
            if not str(info.get(key, "")).strip():
                raise ValueError(f"Missing usage description: {key}")
        if not entries.get(root + info["CFBundleExecutable"]):
            raise ValueError("Missing app executable")
        if configuration == "Release" and not entries.get(root + "main.jsbundle"):
            raise ValueError("Release has no bundled JavaScript")
        print(f"Verified {configuration} {root} ({len(entries)} entries)")


if __name__ == "__main__":
    verify(sys.argv[1], sys.argv[2])
