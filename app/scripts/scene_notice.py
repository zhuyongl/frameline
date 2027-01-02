"""检查本地 TinyCLIP 许可与实际交付的资源一致。"""

from pathlib import Path


NOTICE = Path(__file__).resolve().parents[1] / "modules/frameline-vision/ios/Resources/TinyCLIP-LICENSE.txt"


def verify_notice(archive, folder):
    path = folder + NOTICE.name
    if archive.namelist().count(path) != 1 or archive.read(path).replace(b"\r\n", b"\n") != NOTICE.read_bytes().replace(b"\r\n", b"\n"):
        raise ValueError("TinyCLIP license missing, duplicate or modified")
