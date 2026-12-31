# 定格线（FrameLine）· v1.5+ 进阶模型训练与蒸馏研究手册

> **定位与范围**：本文为 **v1.5 / v2.0 独立算法研究手册，不阻塞 v1.0 交付**。v1.0 采用「修复后的几何规则 + 开源预训练轻量候选框构图模型（GAIC/CACNet ONNX）+ MediaPipe/Vision + MobileCLIP」，详见[精简开发计划](OPTIMIZATION_PLAN.md#roadmap)与[技术设计](TECH_DESIGN.md#analyzer)。
>
> Phase 0 在 `5d14bfb` 基础上更新了分组和评估入口。仓库现有 [A/B 训练、导出脚本与笔记本](../tools/training/README.md)；尚无 CACNet/GAIC 适配器、`tools/training/route_d/` 或手机端 `IFramingEvaluator` 实现。阶段范围以[精简开发计划](OPTIMIZATION_PLAN.md#roadmap)与[技术设计](TECH_DESIGN.md#analyzer)为准。

### 为什么 v1.0 暂不从头训练路线 D，以及进阶设计的核心修正

1. **避免小样本单框直接回归的过拟合陷阱**：原设想用 ~1,500 张手标原图（约 500 张 `refine`）从头微调主干做单框直接回归，在复杂真实场景和 4 种画幅下极易收敛到均值或过拟合。**v1.5 优先改为「轻量视觉主干 + Grid Anchor / RoIAlign 候选框评分」架构**（借鉴 `GAIC` / `CACNet`），先在 GAICD（10.6 万裁剪对）+ CADB（9.5K）+ FCDB 上预训练，再用少量个人实拍样本微调，天然支持多解和任意画幅。
2. **正视教师模型算力与许可约束**：`ShutterMuse`（arXiv:2606.25763）基于 Qwen3-VL-8B（BF16 权重即 ~16 GB，SFT + GRPO 训练于 130K 样本），免费 Colab T4（16 GB 显存）无法原精度运行，需 4-bit 量化或租用 L4/A100，且其数据与模型许可需先核实。因此教师蒸馏严格列为可选实验，不作为必经路径。
3. **端侧背景去人像轻量化**：场景检索去除人物干扰时，手机端不做重型背景修复（Inpainting），改为特征图上的 **Masked Average Pooling（遮罩人物框/分割区域）** 或人物框均值填充，几乎零额外开销。

| 进阶阶段 | 研究工作 | 前置条件与产出 |
| --- | --- | --- |
| v1.5 · 阶段 A | [数据协议与轻量采集](#data)、[候选框微调基线](#student) | 在 v1.0 预训练 GAIC/CACNet 基础上，用 300～800 张个人实拍难例微调候选框评分与 `reframe` 头，接入现有 `IFramingEvaluator` |
| v1.5 · 阶段 B | [教师验证](#teacher)与[按任务离线蒸馏](#distill) | 先核实许可与 GPU 算力（L4/A100 或 4-bit 量化实测），仅对通过盲评的任务做等预算消融 |
| v2.0 · 阶段 C | [真实机位动作头](#actions)与[个性化检索重排](#actions) | 采集真实动作前后帧后再训练动作头；基于 Masked Pooling + 规则重排对照是否需要双塔 |
| 每次替换 | [评估与导出规范](#evaluation)、[统一 ONNX 发布](#export) | 优先导出单份 `.onnx` 供 Android ONNX Runtime 与 iOS ONNX Runtime（CoreML EP）复用，并按实拍压测放行 |

<a id="contract"></a>

## 一、模型任务与输入输出约定

### 1.1 推荐主架构：共享主干 + 候选框评分（优于纯单框回归）

```text
相机可见画面 → 方向校正、等比缩放、补边 → 轻量视觉主干（MobileNetV3-Large / FastViT）→ 多尺度特征
                                                ├─ 候选框评分头（RoIAlign 对当前画幅 50~80 个候选框 + 整图打分）
                                                ├─ 不可恢复判定头（reframe / 严重遮挡 / 质量辅助）
                                                ├─ 可选动作头（v2.0，需真实前后帧操作标签）
                                                └─ 可选场景特征（与私人模板库联用）
实时关键点、倾角、用户锁、参考图 → 引导状态机 → 一条拍摄指令
```

| 输出 | 定义 | 说明与监督条件 |
| --- | --- | --- |
| `fullFrameScore` & `cropScores` | 整图得分与当前画幅候选框得分集合 | 由 `max(cropScores) - fullFrameScore` 与阈值自然推导 `keep` vs `refine`，天然支持多解和 4 种画幅 |
| `decision` | `keep` / `refine` / `reframe` / `unknown` | `reframe` 负责画内无法补救的场景（如严重切头/遮挡）；模糊样本标 `unknown` 屏蔽损失 |
| `crop_boxes` | 排名前列的可接受目标取景框（端侧优先展示 Top-1） | 保留多框真值，评估时与最近真值框计算最大 IoU，不对互斥好框取平均 |
| `subjects` / `quality` | 主体可见框、水平/天际线、暗光、切关节等 | 每项独立有效位；缺失用 `null` 表达，绝不用 `0` 填充 |
| `actions`（v2.0） | 单步可接受机位动作（左转/右转/上抬/下压/重取景等） | 必须有真实前后帧操作验证，不凭单帧裁剪臆测走动步数 |

### 1.2 全画幅与跨端坐标约定

1. 图像按 EXIF 旋正，标签定义在**旋正后、未镜像、补边前的有效取景区域**，原点左上，`[x1, y1, x2, y2]` 归一化至 `[0, 1]`。
2. RGB、NCHW、浮点输入，长边等比缩至 `320`（对比 `384`）并居中补边（letterbox），记录有效区域掩码与整数补边 `px, py`。缩放后 `Wr, Hr` 与输入边长 `S` 的变换：`u = (x × Wr + px) / S`，`v = (y × Hr + py) / S`，逆变换：`x = (u × S − px) / Wr`，`y = (v × S − py) / Hr`。
3. MobileCLIP 检索保留原中心裁剪预处理，不与构图模型的等比补边混用；固定一组含非方形、边缘主体、EXIF 旋转的校验样例，确保 Python、Android、iOS 像素和逆变换完全对齐。

<a id="data"></a>

## 二、数据集准备与轻量分批建设

### 2.1 数据来源与边界

| 来源 | 适用任务 | 使用边界 |
| --- | --- | --- |
| [GAICD](https://github.com/HuiZeng/Grid-Anchor-based-Image-Cropping-Pytorch)（1,236 图 / 106K 裁剪） | 候选框排序预训练（核心基底） | 按源图切分防泄漏，记录画幅；高分裁剪不直接等同相机物理位移 |
| [CADB](https://github.com/bcmi/Image-Composition-Assessment-Dataset-CADB)（9,497 图） | 整图构图美学辅助回归 | 1～5 分统一 `(s − 1) / 4` 归一化，保留评分分布，低分不自动推 `reframe` |
| FCDB / FLMS / CPC | 跨数据集裁剪评测与泛化补充 | 单独登记来源与划分 |
| 自有实拍照片与短视频 | 微调难例、`reframe` 判定、真实动作前后帧、封存实拍测试 | 首选；私人相册导入默认仅本地参考，不自动并入训练集 |
| [ShutterBench / CaptureGuide-Bench](https://huggingface.co/datasets/ShutterMuse/CaptureGuide-Bench) | 仅作外部评测基准 | 严禁进入训练、调参、伪标签池或量化校准 |
| [ShutterMuse](https://github.com/lijayuTnT/ShutterMuse) 及其他教师 | 离线伪标签候选 | 核实许可与算力后再使用，未明确许可前不放量 |

### 2.2 面向个人开发者的轻量分批规模

依托 GAICD + CADB 预训练基底，个人微调无需动辄数千张从头手标，可按实拍痛点小步扩充：

| 批次 | 建议规模 | 用途 |
| --- | --- | --- |
| 接口冒烟 | 32～64 张样例 | 验证损失下降、补边逆变换、多框匹配与解码 |
| 个人难例微调集 | 300～800 张实拍图（覆盖切头、过小、合格保持与边缘主体） | 在 GAIC/CACNet 预训练基底上微调 `reframe` 与个人场景偏移 |
| 封存实拍测试集 | 150～200 张独立图 + 20～30 段短视频（遮挡、移动、暗光、假地平线） | 冻结留出，仅在候选模型定型后评估真实增益 |
| 教师审计集（仅做蒸馏时） | 150～300 张人工盲评图 | 决定教师各任务是否合格，与训练集物理隔离 |
| 机位动作集（v2.0） | 200～300 组前后帧 + 真实操作记录 | 仅在需要训练动作头时采集 |

**划分铁律**：先按原图/拍摄会话 `group_id` 去重并划分（70%/15%/15%），再派生裁剪对与数据增强；禁止跨集重复原图，量化校准只采训练集。

<a id="labels"></a>

## 三、标签协议与最小质检

单行 JSONL 结构示例（保留有效位 `valid`，缺失填 `null` 不填 `0`）：

```json
{
  "schema_version": 1,
  "sample_id": "demo-001",
  "source_id": "owned",
  "group_id": "session-021",
  "split": "train",
  "image": {"path": "images/demo-001.jpg", "width": 1200, "height": 1600, "mirrored": false},
  "target_aspect": [3, 4],
  "subjects": [{"id": "p1", "box": [0.31, 0.22, 0.57, 0.83], "primary": true}],
  "decision": "refine",
  "crop_boxes": [[0.10, 0.10, 0.90, 0.90]],
  "actions": null,
  "valid": {"decision": true, "crop": true, "subject": true, "action": false}
}
```

- **标注原则**：先判 `keep / refine / reframe / unknown`，仅对 `refine` 标 1～3 个同画幅可接受框；个人开发者可通过隔周打乱盲复标 10% 检查一致性（三类一致率 < 85% 或最佳框 IoU 中位数 < 0.70 先修口径）。
- **增强同步**：水平翻转同步翻转框、左右关节与左右动作；随机裁剪/旋转会改变构图真值，仅在重标或屏蔽决策损失时使用；不对构图任务使用 Mosaic/MixUp。

<a id="teacher"></a>

## 四、可选实验：教师模型准入（ShutterMuse 等）

1. **许可与硬件先审**：核对仓库源码、模型权重与派生标签许可。`ShutterMuse`（Qwen3-VL-8B BF16）约需 16 GB+ 显存，Colab T4 需验证 4-bit 量化后的格式合格率与精度，或使用 L4/A100 跑离线批处理。
2. **盲评准入线**：在独立审计集上盲评，初试建议决策精确率 ≥ 90%、`refine` 最佳框 IoU 中位数 ≥ 0.70、无严重切头或左右反向。不达标或无明确许可的任务直接停用教师，退回纯公开数据+少量人工微调。
3. **缓存与隔离**：按样本哈希、教师版本、Prompt 与解码参数缓存原始输出；人工标注始终优先于教师伪标签。

<a id="student"></a>

## 五、学生模型训练起点（候选框评分 + 决策头）

### 5.1 损失函数（支持多任务掩码）

```text
L排序(GAICD/微调对) = max(0, m_rank − s_good + s_bad) + λ_reg × SmoothL1(s_pred, s_gt)
L决策(个人实拍)     = CrossEntropy(logits_3cls, decision_gt)   # 仅 valid.decision=true 计入
L总                 = L排序 + λ_dec × mean_valid(L决策)
```

> 若后续仍想对照纯单框回归头（`crop_boxes`），可用 `min_{b ∈ 可接受框} [SmoothL1(pred, b) + 1 − GIoU(pred, b)]`，但需与候选框评分头在同一封存实拍集上对照高下。

### 5.2 推荐实验配置

```yaml
experiment: framing_roi_320_v1
data_version: v001
seed: 17
input_size: 320
resize: letterbox
backbone: mobilenet_v3_large   # 优先核对 ONNX + CoreML EP 算子支持
head: roi_align_scorer_plus_reframe
optimizer: adamw
effective_batch: 32
weight_decay: 0.0001
head_lr: 0.001
backbone_lr: 0.0001
frozen_epochs: 3
finetune_epochs: 15
early_stop_patience: 4
teacher_enabled: false
```

- **训练四步法**：① 32～64 张小样本过拟合检查坐标与补边 → ② 冻结主干训头确认不塌缩 → ③ 解冻末级微调（主干 lr = 1/10）→ ④ 与 v1.0 零微调预训练基线对比封存实拍集，确认真有收益再替换。

<a id="distill"></a>

## 六、可选实验：离线知识蒸馏

仅当教师通过第四节盲评且许可清晰时推进，采用保守消融顺序：

1. **H0（基线）**：无教师学生继续训练相同有效步数。
2. **H1（硬伪标签）**：仅加入高置信过滤后的教师决策/裁剪排序对（人工:伪标 = 3:1 起步，损失权重 `α = 0.25` 起试），人工标签字段不被覆盖。
3. **K1（软分布，可选）**：仅当教师能给出可比的三类条件概率/logits 时启用 `T² × KL(p_t || p_s)`（`T ∈ {1, 2, 4}`）；若教师仅输出文本 JSON，跳过 KL，不把文本里写的“95%”当真概率。
4. **放量停止线**：先试 500 张未标注图，若相比等步数 H0 在宏平均 F1 提升 < 2pp 或 IoU 提升 < 0.02、或本来合格画面的误打扰率上升 > 1pp，立即停止扩充，保留 H0。

<a id="actions"></a>

## 七、v2.0 扩展：机位动作与个性化姿势推荐

- **摄影者侧机位动作**：仅在采集真实前后帧操作数据（记录 `before_id`、`after_id`、可接受动作集、实际动作、焦段、主观改善）后，对比「目标框几何推导」与「学习动作头」。只用过去帧，防未来泄漏；方向连续反跳时立即关停退回规则。
- **被拍者侧场景检索与个人排序**：
  1. 先做 **特征层 Masked Pooling（去掉人物区域）** 降低服装/人物干扰，对照整图 MobileCLIP（不跑重型端侧背景修复）。
  2. 先召回 Top-12，再用规则过滤可见关节/景别/支撑条件并按动作差异去重。
  3. 本地收藏/屏蔽/选用信号仅在设备端轻量加权排序，允许一键关闭与清空，不默认上传训练。

<a id="evaluation"></a>

## 八、评估准入门槛

| 对照项 | 建议最低替换门槛 | 同时不退化项 |
| --- | --- | --- |
| 微调学生 vs v1.0 预训练基线 | 封存实拍集宏平均 F1 ≥ +2pp 或 `refine` 最佳框 IoU ≥ +0.02 | 合格画面误打扰率上升 ≤ 1pp，切头率不升高 |
| 蒸馏版 vs 等步数 H0 | 同上，且需在独立新场景子组成立 | 不以大幅降低覆盖率换高精确率 |
| 动作头 vs 几何推导 | 实拍首条建议改善率 ≥ +3pp | 不增加左右反向错误 |
| INT8 量化 vs FP16/FP32 | 体积/耗时/发热至少一项有显著收益 | F1 下降 ≤ 1pp，IoU 下降 ≤ 0.01 |

<a id="export"></a>

## 九、导出、量化与端侧一致性

- **优先统一双端 ONNX**：PyTorch 冻结权重 → 导出桌面 ONNX（核对 FP32/FP16 与 INT8 精度差）→ Android ONNX Runtime 与 iOS ONNX Runtime Mobile（CoreML EP）复用同一 `.onnx` 文件，减少双份转换与算子不一致风险（仅在 iOS CoreML EP 出现算子回退 CPU 导致耗时超标时，再单独导出 `.mlpackage`）。
- **端侧预算参考**：输入 320×320，包体目标 10～25 MB，单次推理目标 30～80 ms，动态预览 2～4 Hz。
- **包结构与回退**：交付 `manifest.json`（含预处理参数、类别序、最低兼容 App 版本、校验和）+ 模型文件 + 匿名一致性校验样例 `parity_cases.json`。加载失败、输出越界或超时自动回退至规则模式。
- **代码落位**：后续在 `tools/training/route_d/` 按「数据校验 → 训练评估 → 可选教师缓存 → 导出一致性检查」顺序建设，测试统一接入 `python -m pytest tests training/tests`。

<a id="baselines"></a>

## 附录 · 既有 A / B 对照路线定位

- **路线 A（512 维向量构图打分）**：Phase 0 已修复 [encode_cadb.py](../tools/training/route_a/encode_cadb.py) 1～5 分量纲与同源分组后，仅作全局向量基线对照，不替代带空间信息的构图模型。
- **路线 B（场景 → 姿势双塔检索）**：Phase 0 已修复 [route_b/train.py](../tools/training/route_b/train.py) 训练内评估泄漏与多正例 `Hit@3 / Recall@3`；仅在扩库 + Masked Pooling + 条件过滤后 Top-12 仍频繁漏召回时再考虑训练双塔（需保证 `scene_proj.onnx` 与 `pose_tower.onnx` 同批次配套加载）。
- **路线 C（按需单帧点评）**：始终保持用户手动触发、发送前确认的单帧在线服务，不介入实时取景，也不自动收集用户照片入库训练。
