# 定格线 v1.5 模型训练（Google Colab）

这里提供路线 A（构图美学打分头）和路线 B（场景 → 姿势双塔检索）的可运行训练代码。路线 C（VLM + LoRA）仍按 [docs/MODEL_TRAINING.md](../../docs/MODEL_TRAINING.md) 作为后续云端扩展，本目录不假装已经训过。

**没有把任何训练权重提交进仓库。** 如果手机里没有 `composition_head.onnx` / `pose_tower.onnx`，App 继续使用 v1 的规则构图分和 MobileCLIP 点积检索。

当前开发环境没有 Colab，也没有替你跑完真实数据集训练。下面步骤需要你自己在 Colab 执行。

## 手机怎么加载

安卓会在每次进入人像 / 风景模式（或重启 App）时，按下面顺序读取自训练 ONNX：

1. 应用私有目录 `files/frameline-trained/`
2. 外部应用目录 `Android/data/com.frameline.app/files/frameline-trained/`
3. 安装包里的 `assets/frameline-models/`（把文件放到电脑上的 `app/assets/models/` 后重新编译 Dev Client）

`files/frameline-models/` 是 App 自己的工作副本，不要往这里放文件。替换 `frameline-trained/` 里的同名文件后，重新进入模式或重启 App 就会用新文件。从你放入的位置删掉文件后，App 会丢掉旧副本；如果安装包里也没有这份模型，就回到 v1。

需要的文件名：

| 文件 | 作用 |
| :--- | :--- |
| `composition_head.onnx` | 路线 A，替换构图得分 |
| `pose_tower.onnx` | 路线 B，姿势塔 |
| `scene_proj.onnx` | 路线 B，场景投影；缺省时直接使用 MobileCLIP 512d 向量 |

iOS 当前仍走 v1 回退，因为安装包没有接 ONNX Runtime。iOS 打包不在本次范围。

## Colab 准备

1. 打开 [Google Colab](https://colab.research.google.com/)，新建笔记本，运行时选 **T4 GPU**。
2. 上传或 clone 本仓库。
3. 安装依赖：

```python
!pip install -r tools/training/requirements-colab.txt
!pip install -r tools/requirements.txt
```

也可以直接打开：

- `tools/training/notebooks/route_a_colab.ipynb`
- `tools/training/notebooks/route_b_colab.ipynb`

## 路线 A：构图美学打分头

目标：在已有 MobileCLIP-S0 512d 向量上训练 MLP 头，损失为 Smooth L1 + 成对排序。Colab T4 大约 20~40 分钟，前提是你已经准备好带分数的样本。

1. 下载 CADB 或自备打分照片，放到例如 `/content/cadb/images`。
2. 准备 CSV，至少包含 `filename,score`。
3. 编码向量：

```bash
python tools/training/route_a/encode_cadb.py \
  --images /content/cadb/images \
  --scores /content/cadb/scores.csv \
  --output /content/embeddings.json
```

4. 训练并导出：

```bash
python -m training.route_a.train --embeddings /content/embeddings.json --output /content/route_a
python -m training.route_a.export --weights /content/route_a/composition_head.pt --output /content/composition_head.onnx
```

上面两条 `python -m` 需要在 `tools/` 目录执行。

没有数据集时，只能跑通路检查：

```bash
cd tools
python -m training.route_a.train --demo --epochs 2 --output /tmp/route_a
```

`--demo` 的 SRCC / PLCC 只说明代码能跑通，**不是**真实构图评估结果。

关注指标：Spearman（SRCC）、Pearson（PLCC）。GAICD 最佳裁剪 Top-1 需要你另外准备候选框评估脚本，本仓库先把打分头通路接通。

## 路线 B：场景 → 姿势双塔检索

目标：左塔投影背景向量，右塔编码 33 点姿势，InfoNCE 拉近配对样本。建议准备 50~500 张个人收藏人像照。

```bash
python tools/training/route_b/extract_pairs.py --input /content/my_portraits --output /content/pairs.json
cd tools
python -m training.route_b.train --pairs /content/pairs.json --output /content/route_b
python -m training.route_b.export \
  --scene-weights /content/route_b/scene_proj.pt \
  --pose-weights /content/route_b/pose_tower.pt \
  --output-dir /content
```

没有个人照片时：

```bash
cd tools
python -m training.route_b.train --demo --epochs 2 --output /tmp/route_b
```

关注指标：Recall@3。演示样本的 Recall 同样不能当成真实检索效果。

## 本地单测

```bash
cd tools
python -m pytest training/tests
```
