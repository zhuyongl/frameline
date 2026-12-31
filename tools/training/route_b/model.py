"""场景投影塔与 33 点姿势塔。"""

from __future__ import annotations

try:
    import torch
    from torch import nn
    from torch.nn import functional as F
except ImportError as exc:  # pragma: no cover
    raise SystemExit("缺少 torch。Colab 请先执行: pip install -r tools/training/requirements-colab.txt") from exc


class SceneProj(nn.Module):
    def __init__(self, dim: int = 512) -> None:
        super().__init__()
        self.proj = nn.Linear(dim, dim)

    def forward(self, embedding: "torch.Tensor") -> "torch.Tensor":
        return F.normalize(self.proj(embedding), dim=-1)


class PoseTower(nn.Module):
    def __init__(self, in_dim: int = 132, out_dim: int = 512) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(in_dim, 256),
            nn.ReLU(),
            nn.Linear(256, out_dim),
        )

    def forward(self, features: "torch.Tensor") -> "torch.Tensor":
        return F.normalize(self.net(features), dim=-1)
