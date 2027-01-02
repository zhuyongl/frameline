import unittest

from release_audit import APP, approvals, audit, check_photos, read


class ReleaseAuditTest(unittest.TestCase):
    def test_inventory(self):
        report = audit()
        self.assertGreater(len(report["npm"]), 0)
        self.assertEqual(report["photos"], 28)

    def test_duplicate_or_uncredited_photo(self):
        photos = read("assets/templates/attribution.json")["photos"]
        templates = read("assets/templates/templates.json")
        for bad in [photos[0], dict(photos[1], author=""), dict(photos[1], pageUrl="https://example.org")]:
            with self.assertRaises(ValueError):
                check_photos([photos[0], bad, *photos[2:]], templates, APP / "assets/templates")

    def test_review_requires_evidence(self):
        self.assertFalse(approvals({"distributionReview": "approved"}))
        self.assertFalse(approvals({"distributionReview": "pending", "evidenceRef": "ref"}))
        self.assertTrue(approvals({"distributionReview": "approved", "evidenceRef": "ref"}))
