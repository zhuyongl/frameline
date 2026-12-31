"""把构图打分头导出为手机可加载的 ONNX。"""

from __future__ import annotations

import argparse
from pathlib import Path

from .model import CompositionHead


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="导出 composition_head.onnx")
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("composition_head.onnx"))
    parser.add_argument("--dim", type=int, default=512)
    return parser.parse_args()


def embed_external_weights(path: Path) -> None:
    """新版 PyTorch 可能把权重写到旁边的 .onnx.data。手机只加载单个 onnx，所以合并回一个文件。"""
    import onnx

    sidecar = path.with_name(path.name + ".data")
    model = onnx.load(str(path), load_external_data=True)
    onnx.save(model, str(path), save_as_external_data=False)
    if sidecar.exists():
        sidecar.unlink()

    checked = onnx.load(str(path), load_external_data=False)
    external = [
        tensor.name
        for tensor in checked.graph.initializer
        if tensor.data_location == onnx.TensorProto.EXTERNAL or tensor.external_data
    ]
    if external or sidecar.exists():
        raise RuntimeError(f"{path} 仍然依赖外部权重文件，不能放到手机上。")


def main() -> None:
    args = parse_args()
    import torch

    model = CompositionHead(args.dim)
    model.load_state_dict(torch.load(args.weights, map_location="cpu"))
    model.eval()
    dummy = torch.zeros(1, args.dim, dtype=torch.float32)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        model,
        dummy,
        str(args.output),
        input_names=["embedding"],
        output_names=["score"],
        dynamic_axes={"embedding": {0: "batch"}, "score": {0: "batch"}},
        opset_version=17,
    )
    embed_external_weights(args.output)
    print(f"已写出 {args.output}")
    print("把 composition_head.onnx 放到手机 frameline-trained/ 后，重新进入风景模式或重启 App。")


if __name__ == "__main__":
    main()
