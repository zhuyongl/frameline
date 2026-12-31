"""路线 B 训练入口：InfoNCE 对比学习。"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from .dataset import load_pairs_json, make_demo_pairs
from .model import PoseTower, SceneProj
from ..common.groups import split_indices
from ..common.metrics import retrieval_metrics


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="训练场景到姿势双塔检索")
    parser.add_argument("--pairs", type=Path, help="extract_pairs.py 生成的 JSON")
    parser.add_argument("--demo", action="store_true", help="合成样本通路检查，不代表真实训练结果")
    parser.add_argument("--epochs", type=int, default=16)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--output", type=Path, default=Path("tools/training/output/route_b"))
    return parser.parse_args()


def info_nce(scene_vec, pose_vec, labels, temperature: float = 0.07):
    logits = scene_vec @ pose_vec.T / temperature
    # 多个已标注正例共享目标概率，避免同批正例互为负样本。
    positives = labels[:, None] == labels[None, :]
    targets = positives.float() / positives.sum(dim=1, keepdim=True)
    return -(targets * logits.log_softmax(dim=1)).sum(dim=1).mean()


def main() -> None:
    args = parse_args()
    import torch
    from torch.utils.data import DataLoader, TensorDataset

    if args.demo:
        scenes, poses = make_demo_pairs()
        labels = np.arange(len(scenes))
        train, val = split_indices([{"sample_id": str(i), "group_id": str(i)} for i in labels])
        print("使用合成演示样本，仅验证训练与导出通路，不能当作真实指标。")
    elif args.pairs:
        scenes, poses, labels, train, val = load_pairs_json(args.pairs)
        print(f"加载 {len(scenes)} 对个人/自备样本。")
    else:
        raise SystemExit("请提供 --pairs，或使用 --demo 做通路检查。")

    if args.batch_size < 2 or len(set(labels[train])) < 2:
        raise ValueError("对比学习至少需要两类训练样本，batch-size 不能小于 2")
    if len(val) <= 3 or len(set(labels[val])) < 2:
        raise ValueError("Top-3 评估至少需要四个留出候选，且必须包含负例")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    scene_tower = SceneProj(scenes.shape[1]).to(device)
    pose_tower = PoseTower(poses.shape[1], scenes.shape[1]).to(device)
    optim = torch.optim.Adam(list(scene_tower.parameters()) + list(pose_tower.parameters()), lr=args.lr)
    loader = DataLoader(
        TensorDataset(torch.tensor(scenes[train]), torch.tensor(poses[train]), torch.tensor(labels[train])),
        batch_size=args.batch_size,
        shuffle=True,
    )

    for epoch in range(args.epochs):
        scene_tower.train()
        pose_tower.train()
        total = 0.0
        steps = 0
        for batch_scene, batch_pose, batch_labels in loader:
            if batch_labels.unique().numel() < 2:
                continue
            batch_scene = batch_scene.to(device)
            batch_pose = batch_pose.to(device)
            loss = info_nce(scene_tower(batch_scene), pose_tower(batch_pose), batch_labels.to(device))
            optim.zero_grad()
            loss.backward()
            optim.step()
            total += float(loss.item())
            steps += 1
        if not steps:
            raise ValueError("所有批次都缺少负例，请增大 batch-size 或调整样本")
        print(f"epoch {epoch + 1}/{args.epochs} loss={total / steps:.4f}")

    scene_tower.eval()
    pose_tower.eval()
    with torch.no_grad():
        scene_out = scene_tower(torch.tensor(scenes[val], device=device)).cpu().numpy()
        pose_out = pose_tower(torch.tensor(poses[val], device=device)).cpu().numpy()
    hit, recall = retrieval_metrics(scene_out, pose_out, labels[val], k=3)
    metrics = {
        "pairs": int(len(scenes)),
        "train_pairs": len(train),
        "val_pairs": len(val),
        "val_positive_classes": len(set(labels[val])),
        "hit_at_3": hit,
        "recall_at_3": recall,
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
