# 定格线 A/B 对照实验与 v1.5 训练入口

本目录已有 A 构图打分与 B 场景到姿势双塔对照脚本。Phase 0 已加入来源量纲、同源分组和按组独立验证。v1.0 使用姿态/场景预训练模型与几何规则，[Phase 3.5](../../docs/MODEL_TRAINING.md#mobileclip) 补齐 iOS 离线检索，Phase 5 约定模型校验和数据授权，已取消 CACNet / GAIC 接入。无需运行本目录的训练即可交付 v1.0。

**v1.5 阶段**　7 数据与标注 → 8 构图 → 9 推荐 → 10 导出与可选蒸馏 → 11 可选动作与偏好 → 12 同机验收。下方命令只对应已实现的 A/B 实验。完整设计见[训练手册](../../docs/MODEL_TRAINING.md#upgrade)与[开发计划](../../docs/ROADMAP.md#stage-7)。

**没有把任何训练权重提交进仓库。** 如果手机里没有 `composition_head.onnx` / `pose_tower.onnx`，App 继续使用规则构图分。场景编码器可用时采用 MobileCLIP 点积检索，否则保留手选模板。

**v1.5 自研训练规划**：后续在 `tools/training/route_d/` 下建设构图建议框微调、个性化推荐与可选蒸馏管线。已有 A/B 模型与候选框构图模型的图像输入不兼容，模型文件版本和 App 发布号分别记录。

**使用限制**　下列命令用于复现已有实验。正式对照前须按下方[分组清单](#groups)准备来源量纲与分组 CSV，且仅在允许外部处理的情况下将数据上传 Colab。

## 手机怎么加载

以下是 Android A/B 实验加载路径（仅在 Debug / Dev Client 构建中启用，Release 构建会忽略外部自训练模型）。原生模块准备时按顺序查找文件，单纯切换拍摄模式不保证重新加载。iOS 尚未实现该训练头加载路径。

1. 应用私有目录 `files/frameline-trained/`
2. 外部应用目录 `Android/data/com.frameline.app/files/frameline-trained/`
3. 安装包里的 `assets/frameline-models/`（把文件放到电脑上的 `app/assets/models/` 后重新编译 Dev Client）

`files/frameline-models/` 是 App 自己的工作副本，不要往这里放文件。替换 `frameline-trained/` 里的同名文件后，重启 App 并核对实际加载状态和来源。从你放入的位置删掉文件后，App 重新检查其他来源。所有来源都缺失时，清理工作副本并恢复默认评分或检索路径。

需要的文件名：

| 文件 | 作用 |
| :--- | :--- |
| `composition_head.onnx` | 路线 A，替换构图得分 |
| `pose_tower.onnx` | 路线 B，姿势塔 |
| `scene_proj.onnx` | 路线 B 的场景投影。当前训练会联合学习两塔，导出后应同时安装同批次的两份文件 |

iOS 当前没有接入这套 ONNX 加载路径。保留 Apple Vision，按 Core ML 场景资源可用性使用场景检索或手选模板。iOS 构建与真机检查见 [App 说明](../../app/README.md)。

## Colab 准备

1. 打开 [Google Colab](https://colab.research.google.com/)，新建笔记本，运行时选 **T4 GPU**。
2. 上传或 clone 本仓库。
3. 增量补装缺失依赖（保留 Colab 预装的 CUDA 版 PyTorch；本地或干净云主机可使用 `pip install -r tools/training/requirements-colab.txt -r tools/requirements.txt`）：

```python
%pip install -q onnx onnxruntime onnxscript mediapipe tqdm
```

也可以直接打开：

- `tools/training/notebooks/route_a_colab.ipynb`
- `tools/training/notebooks/route_b_colab.ipynb`

<a id="groups"></a>

## A/B 共用分组清单

每路单独准备一份 UTF-8 的 `groups.csv`。下面仅示意列格式，真实评估需要更多样本。文件名使用图片目录下的相对路径，含扩展名。清单与目录必须一一对应。旧 JSON 没有分组信息，需从源图重新编码。

```csv
filename,sample_id,group_id,split,origin_id,session_id,duplicate_id,positive_id
beach/1.jpg,p1,g1,train,img1,s1,d1,standing
beach/1-crop.jpg,p2,g1,train,img1,s1,d1,standing
park/1.jpg,p3,g2,train,img2,s2,,sitting
cafe/1.jpg,p4,g3,val,img3,s3,,leaning
```

- 必填 `filename,sample_id,group_id`。样本 ID 唯一。把同一原图的裁剪、同次会话、连拍及近重复图片提前归入同组。可用 `origin_id,session_id,duplicate_id` 补充来源信息，程序检查这些标识以及文件内容散列是否跨组。不同压缩版本和相似画面需自行归组。
- `split` 要么全填 `train` 或 `val`，要么全部留空，由脚本使用固定种子按组留出约 15%。正式对照建议固定划分。封存测试图另存，不放进此目录。缺分或未检出姿势的行跳过，不重分剩余样本。
- B 可用 `positive_id` 标记可互换的正确姿势集合。留空时只有对应行算正例。同源分组不自动等于正例。训练集中至少两个不同正例类别，验证集至少 4 个候选且有不同类别。A 计算相关系数至少要有两条留出评分，评估时还要检查分数分布与独立组数量。

## 路线 A：构图美学打分头

当前脚本在 MobileCLIP-S0 的 512 维向量上训练 MLP。真实样本分支使用 Smooth L1，成对排序目前只在演示分支中启用。

1. 下载 CADB 或自备打分照片，放到例如 `/content/cadb/images`。
2. 准备 `filename,score` 两列与分组清单。原始 1～5 分指定 `--score-scale 1-5`，统一按 `(s-1)/4` 转换。已归一化则传 `--score-scale 0-1`。不同量纲分开编码。漏标和空分会提示并跳过，重名、非有限值或越界评分会报错。
3. 编码向量：

```bash
python tools/training/route_a/encode_cadb.py \
  --images /content/cadb/images \
  --scores /content/cadb/scores.csv --score-scale 1-5 \
  --manifest /content/cadb/groups.csv \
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

当前提取脚本编码整张照片，尚未移除人物。左塔投影场景向量，右塔编码 33 点姿势，训练时对同批正例均分目标概率。建议先验证场景检索与重排能否满足需求。

```bash
python tools/training/route_b/extract_pairs.py --input /content/my_portraits --manifest /content/my_portraits/groups.csv --output /content/pairs.json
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

仅在验证集（`val`）内用场景向量检索姿势。封存测试集不参与这一步。Hit@3 是前三名命中至少一个正例的查询占比。Recall@3 是每条查询找回的正例占比的平均值。两者在每个查询只有一个正例时相等。报告同时记录训练、验证对数及验证正例类别数。见[检索评估方案](../../docs/MODEL_TRAINING.md#baselines)。

## 本地单测

```bash
cd tools
python -m pytest training/tests
```
