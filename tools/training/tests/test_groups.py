"""验证编码、同源拆分与多正例评估，不下载权重。"""

import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from training.common.groups import load_manifest, split_indices
from training.common.metrics import retrieval_metrics
from training.route_a.dataset import demo_split, load_embedding_json, make_demo_samples
from training.route_a.encode_cadb import load_scores, match_scores_to_manifest
from training.route_b.dataset import load_pairs_json


def sample(i, group, split=""):
    return {
        "sample_id": str(i), "group_id": group, "split": split,
        "score": 0.5, "embedding": [1, 0], "sceneEmbedding": [1, 0], "keypoints": [],
    }


class ScoreTests(unittest.TestCase):
    def read_scores(self, csv_text, scale="1-5"):
        with patch.object(Path, "open", return_value=io.StringIO("filename,score\n" + csv_text)):
            return load_scores(Path("scores.csv"), scale)

    def test_scale_applies_to_whole_source_and_empty_is_skipped(self):
        self.assertEqual(self.read_scores("a,1\nb,3\nc,5\nd,\n"), {"a": 0, "b": 0.5, "c": 1})
        self.assertEqual(self.read_scores("a,1\nb,0\n", "0-1"), {"a": 1, "b": 0})

    def test_invalid_scale_duplicates_and_invalid_values(self):
        for data in ("a,0", "a,5.1", "a,nan", "a,inf", "a,1\na,3"):
            with self.subTest(data=data), self.assertRaises(ValueError):
                self.read_scores(data)
        with self.assertRaises(ValueError):
            self.read_scores("a,1", "auto")

    def test_match_scores_rejects_unmatched_rows_and_isolates_missing(self):
        manifest = {
            "outdoor/a.jpg": {"sample_id": "a", "group_id": "g1", "file": "outdoor/a.jpg"},
            "outdoor/b.jpg": {"sample_id": "b", "group_id": "g2", "file": "outdoor/b.jpg"},
        }
        rows, missing = match_scores_to_manifest(manifest, {"outdoor/a.jpg": 0.8})
        self.assertEqual([r["sample_id"] for r in rows], ["a"])
        self.assertEqual(missing, ["outdoor/b.jpg"])
        with self.assertRaisesRegex(ValueError, "未匹配"):
            match_scores_to_manifest(manifest, {"a.jpg": 0.8})


class SplitTests(unittest.TestCase):
    def test_pair_indices_are_disjoint(self):
        _, _, pair_ids = make_demo_samples(count=32)
        train, val = demo_split(pair_ids)
        self.assertFalse(set(train) & set(val))
        self.assertEqual(sorted(train + val), list(range(64)))
        for i in pair_ids:
            self.assertEqual(i in train, i + len(pair_ids) in train)

    def test_split_does_not_depend_on_row_order(self):
        rows = [sample(i, str(i // 2)) for i in range(20)]
        def held_out(records):
            train, val = split_indices(records)
            groups = {records[i]["group_id"] for i in val}
            self.assertTrue(groups.isdisjoint(records[i]["group_id"] for i in train))
            return groups
        self.assertEqual(held_out(rows), held_out(rows[::-1]))

    def test_real_loaders_reject_leakage_and_legacy_inputs(self):
        for loader in (load_embedding_json, load_pairs_json):
            for field in ("group_id", "origin_id", "session_id", "duplicate_id", "image_sha256", "sample_id"):
                rows = [sample(0, "a", "train"), sample(1, "b", "val")]
                for row in rows:
                    row[field] = "same"
                with self.subTest(field=field, loader=loader), patch.object(Path, "read_text", return_value=json.dumps(rows)):
                    with self.assertRaises(ValueError):
                        loader(Path("samples.json"))
            rows = [sample(0, "a"), sample(1, "b")]
            del rows[0]["group_id"]
            with patch.object(Path, "read_text", return_value=json.dumps(rows)), self.assertRaises(ValueError):
                loader(Path("samples.json"))

    def test_forbids_partial_splits_and_test_samples(self):
        for split in ("", "test", "train"):
            with self.assertRaises(ValueError):
                split_indices([sample(0, "a", "train"), sample(1, "b", split)])

    def test_manifest_checks_image_bytes_before_extraction(self):
        csv_text = "filename,sample_id,group_id,split\na.jpg,a,g1,train\nb.jpg,b,g2,val\n"
        files = [Path("images/a.jpg"), Path("images/b.jpg")]
        with patch.object(Path, "open", return_value=io.StringIO(csv_text)), patch.object(Path, "read_bytes", return_value=b"same"):
            with self.assertRaisesRegex(ValueError, "image_sha256"):
                load_manifest(Path("groups.csv"), Path("images"), files)

    def test_real_loader_preserves_split_and_positive_sets(self):
        rows = [sample(i, "a" if i < 2 else "b", "train" if i < 2 else "val") for i in range(6)]
        rows[2]["positive_id"] = rows[3]["positive_id"] = "outdoor"
        with patch.object(Path, "read_text", return_value=json.dumps(rows)):
            _, _, labels, train, val = load_pairs_json(Path("pairs.json"))
            self.assertEqual(load_embedding_json(Path("a.json"))[2:], (train, val))
        self.assertEqual(train, [0, 1])
        self.assertEqual(val, [2, 3, 4, 5])
        self.assertEqual(labels[2], labels[3])
        self.assertNotEqual(labels[4], labels[5])
        poses = np.eye(4)
        scenes = poses.copy()
        scenes[0] = [1, 0, 0.5, 0.4]
        scenes[1] = [0.9, 1, 0, 0]
        hit, recall = retrieval_metrics(scenes, poses, labels[val], k=3)
        self.assertEqual(hit, 1.0)
        self.assertEqual(recall, 0.875)
