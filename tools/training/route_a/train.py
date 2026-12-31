"""路线 A 训练入口。可在 Colab T4 上运行。"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from .dataset import load_embedding_json, make_demo_samples, demo_split
from .model import CompositionHead
from ..common.metrics import pearson, spearman


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="训练构图美学打分头")
    parser.add_argument("--embeddings", type=Path, help="含 embedding 与 score 的 JSON")
    parser.add_argument("--demo", action="store_true", help="使用合成样本做通路冒烟，不代表真实训练结果")
    parser.add_argument("--epochs", type=int, default=12)
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--output", type=Path, default=Path("tools/training/output/route_a"))
    return parser.parse_args()


def pairwise_ranking_loss(pred_good, pred_bad, margin: float = 0.1):
    import torch

    return torch.relu(margin - (pred_good - pred_bad)).mean()


def main() -> None:
    args = parse_args()
    import torch
    from torch import nn
    from torch.utils.data import DataLoader, TensorDataset

    if args.demo:
        embeddings, scores, pair_index = make_demo_samples()
        train_ids, val_ids = demo_split(pair_index)
        # 只让训练组的正样本驱动排序损失，另一半由同组索引取回。
        half = len(pair_index)
        good_ids = np.asarray([i for i in train_ids if i < half])
        bad_ids = good_ids + half
        print("使用合成演示样本，仅验证训练与导出通路，不能当作真实指标。")
    elif args.embeddings:
        embeddings, scores, train_ids, val_ids = load_embedding_json(args.embeddings)
        print(f"加载 {len(scores)} 条真实/自备样本。")
    else:
        raise SystemExit("请提供 --embeddings，或使用 --demo 做通路检查。")

    if len(val_ids) < 2:
        raise ValueError("相关系数至少需要两条独立留出样本")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = CompositionHead(embeddings.shape[1]).to(device)
    optim = torch.optim.Adam(model.parameters(), lr=args.lr)
    smooth_l1 = nn.SmoothL1Loss()

    x_train = torch.tensor(embeddings[train_ids], dtype=torch.float32)
    y_train = torch.tensor(scores[train_ids], dtype=torch.float32)
    loader = DataLoader(TensorDataset(x_train, y_train), batch_size=args.batch_size, shuffle=True)

    if args.demo:
        good = torch.tensor(embeddings[good_ids], dtype=torch.float32, device=device)
        bad = torch.tensor(embeddings[bad_ids], dtype=torch.float32, device=device)

    for epoch in range(args.epochs):
        model.train()
        total = 0.0
        for batch_x, batch_y in loader:
            batch_x = batch_x.to(device)
            batch_y = batch_y.to(device)
            pred = model(batch_x)
            loss = smooth_l1(pred, batch_y)
            if args.demo:
                loss = loss + pairwise_ranking_loss(model(good), model(bad))
            optim.zero_grad()
            loss.backward()
            optim.step()
            total += float(loss.item())
        print(f"epoch {epoch + 1}/{args.epochs} loss={total / max(1, len(loader)):.4f}")

    model.eval()
    with torch.no_grad():
        val_x = torch.tensor(embeddings[val_ids], dtype=torch.float32, device=device)
        pred = model(val_x).cpu().numpy()
    metrics = {
        "samples": int(len(scores)),
        "train_samples": len(train_ids),
        "val_samples": int(len(val_ids)),
        "srcc": float(spearman(pred.tolist(), scores[val_ids].tolist())),
        "plcc": float(pearson(pred.tolist(), scores[val_ids].tolist())),
        "demo": bool(args.demo),
        "device": str(device),
    }
    args.output.mkdir(parents=True, exist_ok=True)
    torch.save(model.state_dict(), args.output / "composition_head.pt")
    (args.output / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(metrics, ensure_ascii=False, indent=2))
    if args.demo:
        print("这是演示通路指标，不是 CADB/GAICD 真实训练结果。")


if __name__ == "__main__":
    main()
