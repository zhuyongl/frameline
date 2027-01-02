import csv
import json

import pytest
from PIL import Image

from training.common.audit_labels import check_labels


def dataset(root, groups=("a", "b", "c"), origins=("1", "2", "3"), same=False):
    (root / "images").mkdir()
    labels = []
    with (root / "sources.csv").open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file)
        writer.writerow(["source_id", "sample_id", "license_ref", "origin_sha256", "allowed_train", "allowed_eval"])
        for i, split in enumerate(("train", "val", "test")):
            writer.writerow(["demo", split, "test-only", origins[i] * 64, 1, 1])
            path = "images/" + split + ".png"
            Image.new("RGB", (30, 40), color=0 if same else i).save(root / path)
            labels.append(json.dumps(dict(
                schema_version=1, source_id="demo", sample_id=split, split=split, group_id=groups[i],
                image=dict(path=path, mirrored=False, width=30, height=40), target_aspect=[3,4],
                decision="keep", subjects=[], crop_boxes=None, actions=None,
                valid=dict(decision=True, subject=True, crop=False, action=False),
            )))
    (root / "labels.jsonl").write_text("\n".join(labels), encoding="utf-8")


@pytest.mark.parametrize("kwargs", [{"groups": ("a","b","a")}, {"origins": ("1","2","2")}, {"same": True}])
def test_holdout_leak(tmp_path, kwargs):
    dataset(tmp_path, **kwargs)
    with pytest.raises(ValueError, match="leak"):
        check_labels(tmp_path)


@pytest.mark.parametrize("field", ["session_id", "duplicate_id", "origin_id"])
def test_related_photos_cannot_cross_groups(tmp_path, field):
    dataset(tmp_path)
    path = tmp_path / "labels.jsonl"
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    rows[0][field] = rows[-1][field] = "same-shoot"
    path.write_text("\n".join(map(json.dumps, rows)), encoding="utf-8")
    with pytest.raises(ValueError, match="leak"):
        check_labels(tmp_path)


def test_requires_permission_and_complete_inventory(tmp_path):
    dataset(tmp_path)
    assert check_labels(tmp_path) == (3, 3)
    with pytest.raises(ValueError, match="permission"):
        check_labels(tmp_path, cloud=True)
    with pytest.raises(ValueError, match="permission"):
        check_labels(tmp_path, publish=True)
    (tmp_path / "images" / "extra.jpg").touch()
    with pytest.raises(ValueError, match="unregistered"):
        check_labels(tmp_path)
