"""路线 B 训练入口：InfoNCE 对比学习。"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from .dataset import load_pairs_json, make_demo_pairs
from .model import PoseTower, SceneProj
from ..common.metrics import recall_at_k


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="训练场景到姿势双塔检索")
    parser.add_argument("--pairs", type=Path, help="extract_pairs.py 生成的 JSON")
    parser.add_argument("--demo", action="store_true", help="合成样本通路检查，不代表真实训练结果")
    parser.add_argument("--epochs", type=int, default=16)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--output", type=Path, default=Path("tools/training/output/route_b"))
    return parser.parse_args()


def info_nce(scene_vec, pose_vec, temperature: float = 0.07):
    import torch

    logits = scene_vec @ pose_vec.T / temperature
    labels = torch.arange(scene_vec.size(0), device=scene_vec.device)
    return torch.nn.functional.cross_entropy(logits, labels)


def retrieval_ranks(scene_vec: np.ndarray, pose_vec: np.ndarray) -> list[int]:
    sims = scene_vec @ pose_vec.T
    ranks = []
    for i in range(len(scene_vec)):
        order = np.argsort(-sims[i])
        ranks.append(int(np.where(order == i)[0][0]))
    return ranks


def main() -> None:
    args = parse_args()
    import torch
    from torch.utils.data import DataLoader, TensorDataset

    if args.demo:
        scenes, poses = make_demo_pairs()
        print("使用合成演示样本，仅验证训练与导出通路，不能当作真实指标。")
    elif args.pairs:
        scenes, poses = load_pairs_json(args.pairs)
        print(f"加载 {len(scenes)} 对个人/自备样本。")
    else:
        raise SystemExit("请提供 --pairs，或使用 --demo 做通路检查。")

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    scene_tower = SceneProj(scenes.shape[1]).to(device)
    pose_tower = PoseTower(poses.shape[1], scenes.shape[1]).to(device)
    optim = torch.optim.Adam(list(scene_tower.parameters()) + list(pose_tower.parameters()), lr=args.lr)
    loader = DataLoader(
        TensorDataset(torch.tensor(scenes), torch.tensor(poses)),
        batch_size=min(args.batch_size, len(scenes)),
        shuffle=True,
        drop_last=len(scenes) >= 4,
    )

    for epoch in range(args.epochs):
        scene_tower.train()
        pose_tower.train()
        total = 0.0
        steps = 0
        for batch_scene, batch_pose in loader:
            if batch_scene.size(0) < 2:
                continue
            batch_scene = batch_scene.to(device)
            batch_pose = batch_pose.to(device)
            loss = info_nce(scene_tower(batch_scene), pose_tower(batch_pose))
            optim.zero_grad()
            loss.backward()
            optim.step()
            total += float(loss.item())
            steps += 1
        print(f"epoch {epoch + 1}/{args.epochs} loss={total / max(1, steps):.4f}")

    scene_tower.eval()
    pose_tower.eval()
    with torch.no_grad():
        scene_out = scene_tower(torch.tensor(scenes, device=device)).cpu().numpy()
        pose_out = pose_tower(torch.tensor(poses, device=device)).cpu().numpy()
    ranks = retrieval_ranks(scene_out, pose_out)
    metrics = {
        "pairs": int(len(scenes)),
        "recall_at_3": float(recall_at_k(ranks, 3)),
        "demo": bool(args.demo),
        "device": str(device),
    }
    args.output.mkdir(parents=True, exist_ok=True)
    torch.save(scene_tower.state_dict(), args.output / "scene_proj.pt")
    torch.save(pose_tower.state_dict(), args.output / "pose_tower.pt")
    (args.output / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(metrics, ensure_ascii=False, indent=2))
    if args.demo:
        print("这是演示通路指标，不是个人照片真实训练结果。")


if __name__ == "__main__":
    main()
