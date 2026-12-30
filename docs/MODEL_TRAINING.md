# 定格线（FrameLine）· 模型训练与数据方案（v1.5 进阶草案）

> v1 先用端侧现成模型 + `MobileCLIP-S0` 零训练检索快速跑通闭环；v1.5 通过代码中预留的 `ICompositionScorer` 与 `IPoseRetriever` 接口无缝接入以下自训练模型。

---

## 一、3 条可独立训练的模型路线

| 训练路线 | 覆盖场景 | 核心原理与损失函数 | 数据来源 | 建议定位 |
| :--- | :--- | :--- | :--- | :--- |
| **路线 A：构图美学打分头** | 风景 + 人像通用构图方向排序 | 视觉主干（CLIP/SigLIP/MobileNetV3）+ MLP 头；`Pairwise Ranking Loss + Smooth L1` | `GAICD` + `CADB` + 自动破坏法合成负样本 | 训练练手 + ONNX 端侧部署首选 |
| **路线 B：场景 → 姿势双塔检索** | 人像按背景推荐个人审美 Top-3 姿势 | 左塔背景图像编码器 + 右塔 33 关键点 MLP；`InfoNCE` 对比学习 | 50~500 张个人收藏人像照自动拆解 | 实拍出片贴合个人审美首选 |
| **路线 C：VLM + LoRA 构图教练** | 复杂场景云端按需深度点评 | 开源 VLM（如 Qwen-VL）+ `QLoRA` 图文指令监督微调（SFT） | 自动破坏脚本反推方向标签对话对 | 阶段 3 云端进阶扩展 |

---

## 二、公开数据集与零人工标注数据流水线

### 公开数据集规格
- **CADB**（`https://github.com/bcmi/Image-Composition-Assessment-Dataset-CADB`）：9,497 张真实照片（8,547 训练 / 950 测试，约 2 GB），5 位美术专业标注员 1~5 分构图评分 + 9 类场景 + 13 类构图规则。
- **GAICD**（`https://github.com/HuiZeng/Grid-Anchor-based-Image-Cropping-Pytorch`）：1,236 张原图 / 106,860 个候选裁剪框，7 位标注员 1~5 分 MOS，最适合学习候选取景框排序。
- **AVA**（`https://github.com/imfing/ava_downloader/`）：约 25.5 万张摄影作品（约 32 GB），含后期修图，仅作底层审美预训练参考。

### 零人工标注离线流水线
1. **构图负样本自动破坏法**：对高质量风景/人像原图施加可控随机破坏（旋转 5°~15°、偏心裁切、切头），零标注成本产出 `(好图, 坏图, 精确纠偏方向)`。
2. **人像样本自动拆解**：用 `MediaPipe Pose Landmarker` 开启 `output_segmentation_masks`，一次推理同时提取归一化 33 关键点与人体掩码，对掩码做图像修复还原纯背景，自动生成 `(纯背景, 姿势骨架)` 正样本对。

---

## 三、Google Colab 算力估计与评估指标
- **路线 A**：Colab T4 单卡约 20~40 分钟；关注 Spearman 秩相关系数（SRCC）、Pearson 相关系数（PLCC）、最佳裁剪框 Top-1 命中率。
- **路线 B**：Colab T4 单卡约 10~20 分钟；关注检索 Recall@3、Top-3 姿势多样性、实拍用户采纳率。
- **路线 C**：Colab L4/A100 或 T4 4-bit QLoRA 约 1~3 小时；关注单步纠偏指令可执行率与左右/仰俯方向准确率。

---

## 四、v1.5 落地方式

训练代码、Colab 笔记本和导出步骤见 [tools/training/README.md](../tools/training/README.md)。

- 路线 A 导出 `composition_head.onnx`，经 `ICompositionScorer` 替换规则构图分。
- 路线 B 导出 `pose_tower.onnx` 与可选的 `scene_proj.onnx`，经 `IPoseRetriever` 替换 MobileCLIP 点积检索。
- 手机里没有这些文件时，继续使用 v1 现成模型，不改相机和界面主流程。
- 仓库不附带训练权重。没有在 Colab 跑完真实数据集之前，不要把演示脚本的指标当成模型效果。
