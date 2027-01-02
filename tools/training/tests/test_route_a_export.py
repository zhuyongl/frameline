"""路线 A 导出必须得到手机可加载的单文件 ONNX。"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

TRAINING_DIR = Path(__file__).resolve().parents[1]
TOOLS_DIR = TRAINING_DIR.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))


def _require_onnx() -> None:
    try:
        import onnx  # noqa: F401
        import torch  # noqa: F401
    except ImportError:
        raise unittest.SkipTest("onnx / torch 未安装")


def _external_tensor_names(path: Path) -> list[str]:
    import onnx

    model = onnx.load(str(path), load_external_data=False)
    return [
        tensor.name
        for tensor in model.graph.initializer
        if tensor.data_location == onnx.TensorProto.EXTERNAL or tensor.external_data
    ]


def _write_split_onnx(path: Path) -> Path:
    import numpy as np
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    weights = numpy_helper.from_array(np.arange(16, dtype=np.float32).reshape(4, 4), name="weight")
    graph = helper.make_graph(
        [helper.make_node("Identity", ["weight"], ["weight_out"])],
        "split-export",
        [],
        [helper.make_tensor_value_info("weight_out", TensorProto.FLOAT, [4, 4])],
        [weights],
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
    sidecar = path.with_name(path.name + ".data")
    onnx.save_model(
        model,
        str(path),
        save_as_external_data=True,
        all_tensors_to_one_file=True,
        location=sidecar.name,
        size_threshold=0,
    )
    return sidecar


class RouteAExportTest(unittest.TestCase):
    def test_embed_external_weights_merges_sidecar_into_one_file(self) -> None:
        _require_onnx()
        from training.route_a.export import embed_external_weights

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "composition_head.onnx"
            sidecar = _write_split_onnx(path)
            split_size = path.stat().st_size
            self.assertTrue(sidecar.exists())
            self.assertTrue(_external_tensor_names(path))

            embed_external_weights(path)

            self.assertFalse(sidecar.exists())
            self.assertEqual(_external_tensor_names(path), [])
            import onnx

            loaded = onnx.load(str(path), load_external_data=False)
            self.assertTrue(loaded.graph.initializer[0].raw_data)

    def test_embed_external_weights_fails_if_still_split(self) -> None:
        _require_onnx()
        import onnx
        from training.route_a.export import embed_external_weights

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "composition_head.onnx"
            _write_split_onnx(path)

            def keep_external(model, dest, save_as_external_data=False):
                onnx.save_model(
                    model,
                    dest,
                    save_as_external_data=True,
                    all_tensors_to_one_file=True,
                    location=Path(dest).name + ".data",
                    size_threshold=0,
                )

            with patch("onnx.save", side_effect=keep_external):
                with self.assertRaises(RuntimeError):
                    embed_external_weights(path)
            self.assertTrue(_external_tensor_names(path))

    def test_route_a_export_writes_self_contained_onnx(self) -> None:
        try:
            import numpy as np
            import onnxruntime as ort
            import torch
        except ImportError:
            self.skipTest("torch / onnxruntime 未安装")

        from training.route_a.model import CompositionHead
        from training.route_a import export as route_a_export

        with tempfile.TemporaryDirectory() as tmp:
            weights = Path(tmp) / "composition_head.pt"
            output = Path(tmp) / "composition_head.onnx"
            sidecar = output.with_name(output.name + ".data")
            model = CompositionHead(512)
            torch.save(model.state_dict(), weights)

            argv = ["export.py", "--weights", str(weights), "--output", str(output)]
            with patch.object(sys, "argv", argv):
                route_a_export.main()

            self.assertTrue(output.is_file())
            self.assertFalse(sidecar.exists())
            self.assertEqual(_external_tensor_names(output), [])
            self.assertGreater(output.stat().st_size, 100_000)

            session = ort.InferenceSession(str(output), providers=["CPUExecutionProvider"])
            probe = np.zeros((1, 512), dtype=np.float32)
            actual = session.run(["score"], {"embedding": probe})[0]
            model.eval()
            with torch.no_grad():
                expected = model(torch.from_numpy(probe)).numpy()
            np.testing.assert_allclose(actual, expected, rtol=1e-4, atol=1e-5)


if __name__ == "__main__":
    unittest.main()
