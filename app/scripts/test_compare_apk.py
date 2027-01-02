import unittest

from compare_apk import compare, package_fields


class ComparisonTest(unittest.TestCase):
    def test_compile_sdk_codename_does_not_replace_package(self):
        line = "package: name='com.frameline.app' versionCode='4' versionName='1.0.0' compileSdkVersionCodename='17'"
        self.assertEqual(package_fields(line)["name"], "com.frameline.app")

    def test_same_source_required_and_differences_visible(self):
        record = dict(commit="abc", app={"versionCode": "4"}, abi=["arm64-v8a"], models={"scene": "v1"},
                      js="a"*64, jsBytes=10, signature="b"*64, sha256="c"*64, size=100)
        self.assertEqual(compare(record, dict(record, js="f"*64, signature="e"*64)), ["js", "signature"])
        for key in ("commit", "abi", "models", "app", "js"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                compare(record, dict(record, **{key: "bad"}))
