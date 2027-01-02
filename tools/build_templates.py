#!/usr/bin/env python3
"""定格线离线模板建库 CLI。

流水线：
  1. 加载图片
  2. MediaPipe Tasks PoseLandmarker 检测人数，并按 0 / 1 / >1 人分流
  3. 提取归一化 33 关键点，并把分割轮廓平滑为 SVG 虚线路径
  4. 提取 512d L2 归一化 TinyCLIP-8M INT8 场景向量
  5. 写出与 TemplateSpec 对齐的 JSON / SQLite 模板包
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Sequence

# 保证直接 `python tools/build_templates.py` 或在 tools/ 下运行都能导入包。
_TOOLS_DIR = Path(__file__).resolve().parent
if str(_TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(_TOOLS_DIR))

from template_builder.constants import DEFAULT_NUM_POSES  # noqa: E402
from template_builder.pipeline import run_pipeline  # noqa: E402
from template_builder.routing import pick_primary_person, route_for_count  # noqa: E402
from template_builder.schema import validate_template_spec  # noqa: E402

__all__ = [
    "parse_args",
    "pick_primary_person",
    "route_for_count",
    "run_pipeline",
    "validate_template_spec",
]


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="从 Unsplash / Pexels 或个人照片离线生成定格线模板包。",
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=_TOOLS_DIR / "raw_photos",
        help="样片目录（默认 tools/raw_photos，会递归扫描子目录）",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=_TOOLS_DIR / "output",
        help="输出目录（默认 tools/output）",
    )
    parser.add_argument(
        "--format",
        choices=("json", "sqlite", "both"),
        default="both",
        help="输出格式（默认 both）",
    )
    parser.add_argument(
        "--source",
        choices=("builtin", "user"),
        default="user",
        help="模板来源字段（默认 user；生成内置库时用 builtin）",
    )
    parser.add_argument(
        "--clip-model",
        type=Path,
        default=None,
        help="TinyCLIP-8M INT8 图像编码器 ONNX 路径；缺省时自动下载到 tools/.cache/models",
    )
    parser.add_argument(
        "--pose-model",
        type=Path,
        default=None,
        help="MediaPipe Pose Landmarker .task 路径；缺省时自动下载 full 模型",
    )
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=None,
        help="模型缓存目录（默认 tools/.cache/models）",
    )
    parser.add_argument(
        "--no-download-models",
        action="store_true",
        help="禁止自动下载模型；缓存或显式路径缺失时直接失败",
    )
    parser.add_argument(
        "--num-poses",
        type=int,
        default=DEFAULT_NUM_POSES,
        help=f"PoseLandmarker 最多检测人数（默认 {DEFAULT_NUM_POSES}，必须 > 1 才能处理合照）",
    )
    parser.add_argument(
        "--min-confidence",
        type=float,
        default=0.3,
        help="姿态检测置信度阈值（默认 0.3，便于夜景与侧脸）",
    )
    parser.add_argument(
        "--primary-strategy",
        choices=("largest_centered", "largest", "centered"),
        default="largest_centered",
        help="多人时主人物选择策略（默认又大又靠近画面中心）",
    )
    parser.add_argument(
        "--primary-map",
        type=Path,
        default=None,
        help="JSON 文件，按文件名覆盖主人物序号，例如 {\"group.jpg\": 1}",
    )
    parser.add_argument(
        "--zero-person",
        choices=("landscape", "skip"),
        default="landscape",
        help="0 人时转存风景参考或跳过（默认 landscape，对齐 PRD）",
    )
    parser.add_argument(
        "--portrait-only",
        action="store_true",
        help="只保留检测到人物的人像模板；0 人照片写入报告并跳过",
    )
    parser.add_argument(
        "--meta",
        type=Path,
        default=None,
        help="可选场景元数据 JSON，用于写入 street/outdoor/cafe/night 标签",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="只扫描并打印流水线计划，不写输出",
    )
    args = parser.parse_args(argv)
    if args.num_poses < 1:
        parser.error("--num-poses 必须 >= 1")
    return args


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        return run_pipeline(args)
    except FileNotFoundError as exc:
        print(f"错误: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001 - CLI 需要把失败原因打印给 Windows 用户
        print(f"错误: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
