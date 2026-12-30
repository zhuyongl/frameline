"""冻结场景向量上的构图打分 MLP 头。"""

from __future__ import annotations

try:
    import torch
    from torch import nn
except ImportError as exc:  # pragma: no cover
    raise SystemExit("缺少 torch。Colab 请先执行: pip install -r tools/training/requirements-colab.txt") from exc


class CompositionHead(nn.Module):
    def __init__(self, dim: int = 512) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(dim, 256),
            nn.ReLU(),
            nn.Dropout(0.1),
            nn.Linear(256, 64),
            nn.ReLU(),
            nn.Linear(64, 1),
        )

    def forward(self, embedding: "torch.Tensor") -> "torch.Tensor":
        return torch.sigmoid(self.net(embedding)).squeeze(-1)
