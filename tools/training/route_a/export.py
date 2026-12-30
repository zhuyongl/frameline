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
    print(f"已写出 {args.output}")
    print("把 composition_head.onnx 放到手机 frameline-trained/ 或 App 的 frameline-models/ 后重启识别。")


if __name__ == "__main__":
    main()
