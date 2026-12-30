"""导出 pose_tower.onnx 与 scene_proj.onnx。"""

from __future__ import annotations

import argparse
from pathlib import Path

from .model import PoseTower, SceneProj


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="导出双塔 ONNX")
    parser.add_argument("--scene-weights", type=Path, required=True)
    parser.add_argument("--pose-weights", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, default=Path("."))
    parser.add_argument("--dim", type=int, default=512)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    import torch

    args.output_dir.mkdir(parents=True, exist_ok=True)
    scene = SceneProj(args.dim)
    pose = PoseTower(132, args.dim)
    scene.load_state_dict(torch.load(args.scene_weights, map_location="cpu"))
    pose.load_state_dict(torch.load(args.pose_weights, map_location="cpu"))
    scene.eval()
    pose.eval()
    torch.onnx.export(
        scene,
        torch.zeros(1, args.dim),
        str(args.output_dir / "scene_proj.onnx"),
        input_names=["embedding"],
        output_names=["projected"],
        opset_version=17,
    )
    torch.onnx.export(
        pose,
        torch.zeros(1, 132),
        str(args.output_dir / "pose_tower.onnx"),
        input_names=["features"],
        output_names=["pose_embedding"],
        opset_version=17,
    )
    print(f"已写出 {args.output_dir / 'scene_proj.onnx'} 与 pose_tower.onnx")
    print("把这两个文件放到手机 frameline-trained/ 后，重新进入人像模式或重启 App。")


if __name__ == "__main__":
    main()
