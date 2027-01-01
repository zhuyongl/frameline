# 定格线模型手册 · v1.0 预训练接入与 v1.5 自训练升级

> **v1.0** 先按[Phase 2](ROADMAP.md#stage-2)解决当前预览、性能和稳定性问题，再按[Phase 4.0～4.5](ROADMAP.md#stage-4)评估预训练构图模型。[平台选择](#platform)、[候选复现](#pretrained)与[导出验收](#export)服务于选型。Phase 5 固定协议和基线，Phase 6 以双端实拍决定发布能力。v1.0 没有自训练前置条件。
>
> **v1.5** 进入[Phase 7～12](#upgrade)，训练构图与姿势推荐模型，沿用成熟的人体关键点能力。先做无教师对照，再决定是否蒸馏。旧 [Colab A/B 实操](#colab)可用于验证数据、训练和导出流程，不能直接交付空间构图建议。
>
> Phase 0 在 `5d14bfb` 基础上更新了分组和评估入口。仓库现有 [A/B 训练、导出脚本与笔记本](../tools/training/README.md)；尚无 CACNet/GAIC 适配器、`tools/training/route_d/` 或通过验收的空间构图权重。[离线裁决代码](../app/src/vision/framingEvaluation.ts)提供接口和几何校验，未向预览注入自动裁剪建议。阶段范围以[开发与验收计划](ROADMAP.md#roadmap)与[技术设计](ARCHITECTURE.md#analyzer)为准。

[预训练选型图](#selection) · [Colab 实操](#colab) · [ONNX 验证图](#export-flow) · [自训练迭代图](#training) · [路线 D 架构图](#route-d) · [数据划分图](#dataset-split) · [标注](#labels) · [学生模型](#student) · [蒸馏对照图](#kd-groups) · [上线与回退](#evaluation)

## 上篇 · v1.0 预训练选型与共用导出工具

**当前状态**　Android 已有 MediaPipe Full 和 MobileCLIP-S0，iOS 使用 Apple Vision，场景资源可选。选型前需要拿到[2.5 姿态对照](ROADMAP.md#p25)与[2.7 性能基线](ROADMAP.md#p27)。构图模型只在有收益的平台和场景启用，缺模型时使用几何规则和手选参考。

Android 诊断包另含 MediaPipe Lite v1，可在同一包里切换 IMAGE / VIDEO。详见[构建与测试](../app/README.md#diagnostic-build)。Release 忽略旧自训练头，A/B 对照仅在 Debug 启用。

<a id="platform"></a>

### 一、训练与导出平台怎么选

| 环境 | 承担的任务 | 切换条件 |
| --- | --- | --- |
| Windows 本机 | 整理标注、分组校验、跑单元测试、CPU 验 ONNX 数值 | 不可上传的私人图留在本地 |
| [Google Colab](https://colab.research.google.com/) | **第一选择**：复现预训练模型、导 ONNX、跑 A/B 或小规模微调 | 免费 GPU 型号与时长浮动，务必先保存产物再断开；见 [Colab FAQ](https://research.google.com/colaboratory/faq.html) |
| [AutoDL](https://www.autodl.com/docs/quick_start) 等按需 GPU | 长时间微调或离线批跑 8B 教师模型（如 L4 / A100 / 4090） | 先小批实测显存与吞吐再租用；产物备份出实例后再关机（[实例数据说明](https://www.autodl.com/docs/instance_data/)） |
| Android / iPhone 真机 | 端侧推理、坐标对齐、快门响应、发热与回退验收 | 桌面 ONNX 数值通过不能替代真机实测 |

**算力使用原则**：
1. 先用少量获准样例核对原版推理、处理算子和下游结果。只在桌面对照通过后投入手机验证。
2. 8B 模型的 BF16 权重按每参数 2 字节估算约 16 GB，另需激活、图像输入及缓存。先测实际峰值与吞吐，再决定量化或换更大显存实例。

<a id="selection"></a>

### Phase 4 预训练构图模型决策流程

用同一个问题比较三种办法。比如拍海边人像时，规则能检查水平和切头，CACNet 直接给一个取景框，GAIC 给多个候选框排序。建议只影响取景提示，不能自动裁剪成片。

```mermaid
flowchart TD
    Check["4.0 · 分别核查权重、许可和算子"] --> Gate40{"至少一个候选合规可用？"}
    Gate40 -->|否| R["关闭构图模型<br/>验证规则与手动参考回退"]
    Gate40 -->|CACNet 可用| C["4.1 · CACNet<br/>复现单框与四画幅扩展"]
    Gate40 -->|GAIC 可用| G["4.1 · GAIC<br/>复现候选框排序与整图分"]
    C --> O["4.2 · 导出 FP32 ONNX<br/>与 Python 原版核对数值与画幅"]
    G --> O
    O --> Gate42{"有候选通过导出与数值对齐？"}
    Gate42 -->|否| R
    Gate42 -->|是| A["4.3 · Android 同机实拍<br/>仅记录差异，不改界面提示"]
    A -.->|坐标或画幅偏移| O
    A --> V["4.4 · 验证集校准阈值<br/>冻结参数，再做独立实拍盲测"]
    V --> D{"比规则更有用且足够稳定？"}
    D -->|均未通过| R
    D -->|通过| F["按平台保留合格 FP32 版本"]
    F --> Opt{"是否做 4.5 可选优化？<br/>（P1 量化 / iOS CoreML EP）"}
    Opt -->|跳过 P1| QA(["进入 Phase 5"])
    Opt -->|执行| Q["4.5 · 量化或 iOS 加速<br/>重测精度、速度与温升"]
    Q --> QGate{"复验有收益且不退化？"}
    QGate -->|是| Fast["启用通过复验的优化版"] --> QA
    QGate -->|否| Back["退回合格 FP32<br/>或关闭该平台增强"] --> QA
    R --> QA
    classDef decision fill:#fff4d6,stroke:#ca8a04,color:#713f12
    classDef ship fill:#dcfce7,stroke:#16a34a,color:#14532d
    class Gate40,Gate42,D,Opt,QGate decision
    class QA ship
```

- **每个候选独立推进**。4.0～4.4 的 P0 要求是给出结论。某个候选早期失败就停止该分支，另一个继续；两者都在 4.0～4.2 提前阻塞时，直接走规则与手动参考回退，跳过 4.3～4.5 的模型专属检查。
- **调试与验收分开**。先在 Colab 用 15～20 张获准图片调试坐标（重点检查 `9:16` / `1:1` 扩展有效率）。实拍再看合格画面是否被打扰、可改善的画面有多少得到有效提示、是否切头以及提示延迟。小样本调试结果不能证明准确率。
- **先定位错误**。Python 框正确但手机框偏移，先回 4.2 查旋转、缩放与坐标。框对了却总在催用户移动，先回 4.4 查阈值和稳定性。两类问题都可先通过工程修复验证。

详见[阶段安排](ROADMAP.md#stage-4)、[手机裁决顺序](ARCHITECTURE.md#decision)与[模型复现](#pretrained)。

<a id="pretrained"></a>

### 二、Phase 4 预训练构图模型选型与复现

#### 候选清单与适用范围

| 方案 | 本次用途 | 必须验证的差异 |
| --- | --- | --- |
| 几何规则 | 现有对照与长期回退 | 同一批样例保存规则结论和真实可见提示 |
| 原版 [CACNet 非官方实现](https://github.com/bo-zhang-cs/CACNet-Pytorch) | 优先复现单框效果 | 核实权重与分发范围，实测 VGG16 导出包体积和端侧延迟，分画幅统计比例调整后仍有效的框占比 |
| 原版 [GAIC](https://github.com/HuiZeng/Grid-Anchor-based-Image-Cropping-Pytorch) | 备选候选框排序 | 核实 MobileNetV2 版本与权重是否配套，验证 RoI/RoD 算子迁移和整图分可比性，按候选数量测整条链路耗时 |
| GAICD 轻量自训（仅 v1.5） | 两个预训练方案均未通过，或 v1.5 替换自研构图模型时单独立项 | 在许可范围内复用已有框标注训练轻量评分模型，记录实际训练时长、导出体积与真机收益。v1.0 不等待这项试验 |
| CACNet FP16 / INT8 | 4.5 按需比较体积、精度和耗时 | 是否比同机 FP32 更合适，是否增加误提示 |
| MobileNetV3 等个人微调学生 | 个人场景效果不足时的研究备选 | 结合个人实拍难例训练新评分头与 `reframe` 头，归入下篇 |

**4.0 审查**。登记上游提交、权重、配置、下载来源、文件大小、SHA-256、依赖与许可。代码、权重、训练数据和再分发范围分别核实。缺授权时停止相应操作。保留平台、依赖版本、输入样例清单和失败记录。10～25 MB、端侧单帧推理低于 80 ms 是试验预算，原版没有达标保证。

#### CACNet 先复现固定输入

1. 以 [config_cropping.py](https://github.com/bo-zhang-cs/CACNet-Pytorch/blob/main/config_cropping.py) 的 `image_size=(224,224)`、`keep_aspect_ratio=False`、VGG16 为起点。按 [demo.py](https://github.com/bo-zhang-cs/CACNet-Pytorch/blob/main/demo.py) 将旋正的完整有效画面转为 RGB，宽高分别缩放到 224，像素缩至 0～1 后用均值 `[0.485,0.456,0.406]` 和标准差 `[0.229,0.224,0.225]` 归一化。记录实际插值与图像库版本。对照脚本需关闭演示预处理里的随机镜像，不能让左右方向随机变化。
2. [模型源码](https://github.com/bo-zhang-cs/CACNet-Pytorch/blob/main/CACNet.py)的裁剪分支返回 `(logits, kcm, box)`。第三项是输入像素坐标。包装器只导出这项，按 x 除以输入宽度、y 除以输入高度得到归一化框。前两项不能当作整图或候选框美学分。
3. **原始取景比例与模型张量尺寸分开**。3:4、4:3、1:1、16:9 及其实际持机方向均先走相同的固定输入。原版直接缩放时，归一化 x、y 分别乘有效画面的宽高即可还原像素位置。预生成锚点和采样网格依赖配置尺寸，直接声明动态宽高不会重建这些缓冲。改用多尺寸、等比缩放或补边前，应另建实验，核对特征对齐、锚点、权重和反变换。
4. 先对照反变换后的连续像素框，再统一边界和舍入。按[手机裁决顺序](ARCHITECTURE.md#decision)在实际画幅 W×H 中将 w×h 单框向外扩到目标比例，取 `s = max(w/W, h/H)`，扩展为 `sW × sH` 并平移回画内。复查包含关系、主体保护和稳定性。例如在 900×1600 中，810×1000 扩为 810×1440，与完整画面的 IoU 为 0.81。建议框不参与成片裁剪。

#### GAIC 原版与重训方案分开

- **原版复现**。按对应权重版本的配置复现候选采样、预处理和 [croppingModel.py](https://github.com/HuiZeng/Grid-Anchor-based-Image-Cropping-Pytorch/blob/master/croppingModel.py) 中的 RoIAlign、RoDAlign、拼接和评分头。记录特征缩放、区域边界、采样和池化约定。整图的丢弃区域为空，须单独验证整图分和候选分的可比性。
- **等价迁移**。若要去掉自定义扩展，逐层对照原始两路特征、拼接特征、最终分数及 Top-K 排序。数值或排序不一致时停在原版对照阶段，不能仅凭 ONNX 文件可加载通过验收。
- **更换池化方式**。只取单路积分图均值或简单双线性池化会改变特征语义，甚至改变输入维数。新 MLP 评分头须重新训练，必要时再微调主干。该分支单独命名和评估，不能沿用原评分权重或沿用原模型验收结论。

#### 每一步要交付什么

| 开发阶段 | 检查与产物 |
| --- | --- |
| [4.0](ROADMAP.md#phase-4-0) / [4.1](ROADMAP.md#phase-4-1) · P0 | 先审查再复现。使用 15～20 张授权样例（重点检验 CACNet 在 `16:9` 竖握（`9:16`）与 `1:1` 下的比例扩展有效率），留存原图、变换、原始框或候选评分、叠图及运行环境。该批只用于调试 |
| [4.2](ROADMAP.md#phase-4-2) · P0 | 按第四节导出 FP32。对照原版、适配器与桌面 ONNX，逐级归因 |
| [4.3](ROADMAP.md#phase-4-3) / [4.4](ROADMAP.md#phase-4-4) · P0 | Android 先只记录差异，随后用独立开发验证集校准提示策略。冻结阈值后在留出样例上与规则比较 |
| [4.5](ROADMAP.md#phase-4-5) · P1 | 仅对通过验收的浮点模型尝试量化与 iOS 加速，按平台复验。不训练新权重，不改变 Phase 6 基础相机双端验收要求 |

若候选不可复现、转换结果漂移、真机收益不足或许可不允许交付，记录停止原因。若 CACNet 与 GAIC 均未通过，v1.0 用几何规则和手动参考叠影完成全部产品功能交付，4.3～4.4 验收规则回退路径，跳过 4.5。自训模型统一留到 **v1.5**。

<a id="colab"></a>

### 三、Colab 实操 · 现有 A/B 对照与导出校验

本节复现实验不进入 v1.0 发布依赖。路线 A 是整图 512 维向量打分，路线 B 是检索双塔基线。先用合成数据检查工具链，真实数据通过 Phase 7 分组和用途审查后才参与比较。

#### C1. 拉取代码与安全安装依赖

打开 [Google Colab](https://colab.research.google.com/)（选 GPU 运行时，也可用 CPU 先跑通路检查）。

**单元 1 · 代码版本**。在新运行时执行下例。`5d14bfb` 为旧基线，不含分组修复。示例跟随已发布的仓库版本，使用前核对该版本含 `training/common/groups.py`。尚未提交的工作区改动不会随 clone 或 `git archive HEAD` 上传。若无法直接读取仓库，可在本地仓库根目录执行 `git archive --format=zip --output=../frameline-code.zip HEAD tools`，记录 `git rev-parse HEAD`，上传后改用 `!unzip -q /content/frameline-code.zip -d /content/frameline`，跳过 Git 单元。不要把令牌写入笔记本。

```bash
%%bash
set -euo pipefail
git clone https://github.com/zhuyongl/frameline.git /content/frameline
cd /content/frameline
test -f tools/training/common/groups.py
git rev-parse HEAD
```

**单元 2 · 环境**。先确认已安装可用的 PyTorch。Colab 中优先补齐缺少的包，避免无意改变 CUDA 环境。本地或云主机按 [requirements-colab.txt](../tools/training/requirements-colab.txt) 和 [requirements.txt](../tools/requirements.txt) 检查依赖。若提示重启，重启后重新执行环境检查。预训练模型和教师建议各用独立环境。

```python
%cd /content/frameline/tools
%pip install -q onnx onnxruntime onnxscript mediapipe tqdm
!python -m pip check
```

```python
import torch, onnx, onnxruntime as ort
print(torch.__version__, torch.cuda.is_available(), onnx.__version__, ort.__version__)
print(ort.get_available_providers())
```

<a id="ab-run"></a>

#### C2. 现有 A/B 通路冒烟与真实数据入口

**单元 3 · 每次只选一种数据来源**。默认运行合成数据。真实数据只用包含 [Phase 0](ROADMAP.md#stage-0) 分组修复的版本。确认编码与提取命令的 `--help` 均有 `--manifest`。

- 路线 A 读取 `/content/cadb/images/` 与 `/content/cadb/scores.csv`。示例传原始 1～5 分，由脚本整批按 `(s-1)/4` 处理。已归一化的来源把下方 `1-5` 改为 `0-1`。CSV 列为 `filename,score`，检查空值、重名和漏标。缺分样本隔离，不能补成最低分。
- 路线 B 读取 `/content/my_portraits/`。只放允许在该环境处理的图片，现有编码器提取整图特征。现有脚本可分别指定 `--clip-model`，B 提取器还支持 `--pose-model`。
- 两路各自准备[分组清单](../tools/training/README.md#groups)，分别放到 `/content/cadb/groups.csv` 和 `/content/my_portraits/groups.csv`。按 `filename,sample_id,group_id,split` 划分，B 另用 `positive_id` 显式标注可互换正例。先分组后派生，A 的演示排序对也只从训练组取。B 只在验证集（`val`）内计算 Hit@3 与 Recall@3。A/B 脚本仅接受 `train` 和 `val`，也可将整列留空按组划分。封存测试集单独保存，不传入本节脚本。
- 下例跑两条对照。选 `real` 时准备两组数据，填写已审查的 Phase 0 修复提交的完整 SHA。Git 检出时自动核对 HEAD，ZIP 模式先手动核对打包时记录的提交与内容。版本校验不能替代分组审查。每次用新目录保存结果，任一步骤失败即停止。

```python
from pathlib import Path
import json, re, subprocess, sys, uuid

tools = Path("/content/frameline/tools")
mode = "demo"                  # 真实数据改为 "real"
revision = ""                 # real 或 ZIP 模式填完整提交 SHA，Git 演示自动读取 HEAD
if not (tools / "training/common/groups.py").is_file():
    raise RuntimeError("Missing Phase 0 group split code")
if not revision and not (tools.parent / ".git").is_dir():
    raise RuntimeError("Record the source revision of the ZIP")
if mode not in {"demo", "real"}:
    raise ValueError(mode)
if mode == "real" and (not re.fullmatch(r"[0-9a-f]{40}", revision) or revision.startswith("5d14bfb")):
    raise RuntimeError("Use an audited Phase 0 revision for real data")
if (tools.parent / ".git").is_dir():
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=tools, text=True).strip()
    if not head.startswith(revision):
        raise RuntimeError("Revision mismatch")
    revision = head
run = Path("/content/runs") / f"{mode}-ab-{uuid.uuid4().hex[:8]}"
dest = run / "onnx"
dest.mkdir(parents=True, exist_ok=False)
(run / "revision.txt").write_text(revision, encoding="utf-8")
(run / "environment.txt").write_text(
    subprocess.check_output([sys.executable, "-m", "pip", "freeze"], text=True),
    encoding="utf-8")

def execute(*args):
    subprocess.run([sys.executable, *map(str, args)], cwd=tools, check=True)

if mode == "demo":
    args_a = args_b = ["--demo", "--epochs", "2"]
else:
    execute("training/route_a/encode_cadb.py", "--images", "/content/cadb/images",
            "--scores", "/content/cadb/scores.csv", "--score-scale", "1-5",
            "--manifest", "/content/cadb/groups.csv", "--output", run / "embeddings.json")
    execute("training/route_b/extract_pairs.py", "--input", "/content/my_portraits",
            "--manifest", "/content/my_portraits/groups.csv", "--output", run / "pairs.json")
    args_a = ["--embeddings", run / "embeddings.json"]
    args_b = ["--pairs", run / "pairs.json"]

execute("-m", "training.route_a.train", *args_a, "--output", run / "a")
execute("-m", "training.route_b.train", *args_b, "--output", run / "b")
execute("-m", "training.route_a.export", "--weights", run / "a/composition_head.pt",
        "--output", dest / "composition_head.onnx")
execute("-m", "training.route_b.export", "--scene-weights", run / "b/scene_proj.pt",
        "--pose-weights", run / "b/pose_tower.pt", "--output-dir", dest)
print(run)
```

**单元 4 · 先校验再下载**。直接跳至 [4.3](#parity)，执行通用函数和 A/B 校验打包单元。4.2 仅针对待适配的 CACNet。所有步骤沿用同一个 `run`，若内核已重启则从本次输出记录恢复 `run` 和 `mode`，不要重新执行单元 3 来恢复变量。

<a id="export"></a>

### 四、ONNX 导出、一致性校验与移动端发布

<a id="export-flow"></a>

#### ONNX 导出后，怎样找出手机结果偏差？

对同一张固定样例逐段比对。先找出第一处差异，再决定是否值得量化。以下为验证流程，真实设备需要分平台记录。

```mermaid
flowchart TD
    Inputs["冻结权重、样例和预处理"] --> Py["Python 原版<br/>记录输入与预期输出"]
    Py --> FP["导出 FP32 ONNX<br/>用相同输入在 CPU 运行"]
    FP --> Same{"输出对齐？"}
    Same -->|否| Convert["检查算子、布局和输出名"]
    Same -->|是| Mobile["复用固定样例<br/>在手机回放"]
    Mobile --> Phone{"结果与原版一致？"}
    Phone -->|否| Trace["逐段核对旋转、裁剪<br/>归一化和推理后端"]
    Phone -->|是| Bench["实拍对照准确率、时延和温升"]
    Bench --> OK{"相比基线有收益？"}
    OK -->|否| Prior["沿用旧模型或规则"]
    OK -->|是| Pack["打包并校验清单<br/>保留可回退版本"]
    Pack -.->|可选| Quant["FP16 或 INT8<br/>以浮点包为对照重新验证"]
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class Py,FP,Mobile focus
    classDef check fill:#fff2cf,stroke:#b97915,color:#68440b
    class Same,Phone,OK check
    classDef stop fill:#ffe8e5,stroke:#bd5647,color:#862e29
    class Convert,Trace stop
    classDef ok fill:#d9f5ea,stroke:#18826c,color:#105347
    class Pack ok
    classDef sub fill:#f0eaff,stroke:#8863bc,color:#523588
    class Quant sub
```

#### 4.1 已有与拟交付 ONNX 协议

Android 侧依赖为 `onnxruntime-android:1.24.3`（见 [build.gradle](../app/modules/frameline-vision/android/build.gradle)），支持主流 opset 17/18。

| 文件 | 输入（单帧） | 输出 | 适用阶段与架构 |
| --- | --- | --- | --- |
| `composition_head.onnx` | `embedding [1,512]` | `score [1]` | 现有 A 对照（`frameline-trained/`） |
| `scene_proj.onnx` / `pose_tower.onnx` | `[1,512]` / `[1,132]` | `[1,512]` | 现有 B 对照（必须同批次配套） |
| `cacnet_fp32.onnx`（拟议包装器） | `image [1,3,224,224]` | `crop_box [1,4]`，有效画面归一化坐标 | Phase 4.2 仅导出框。画幅约束与主体检查在手机执行 |
| GAIC 原版迁移（待验证） | 以选定实现的图像、区域和采样约定为准 | 原候选次序对应的分数 | 先验证两路特征等价，不能套用 CACNet 包装器 |
| `framing_backbone.onnx` 与 `framing_head.onnx`（v1.5 自训示例） | 主干 `[1,3,H,W]`，评分头 `[K,C]` | 空间特征与 `scores [K]` | K 含整图。使用新池化时训练新头。可选第四通道需另建协议 |

#### 4.2 CACNet 单框适配与导出模板

下例依赖已按上游配置加载、核对过的模型和预处理张量，仓库未提供该加载器。先在 CPU 上验证输出，使用支持现代导出参数的环境，参见 [PyTorch ONNX 教程](https://docs.pytorch.org/tutorials/beginner/onnx/export_simple_model_to_onnx_tutorial.html)。新导出器的调用示例使用 opset 18，具体以实际运行时兼容性为准。旧环境先检查 `torch.onnx.export` 签名，若需旧导出器且支持该参数应显式设 `dynamo=False`。不要靠省略参数猜测后端，也不要修改文件版本号绕过算子错误。

```python
from pathlib import Path
import torch

class CACNetBox(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model
        self.register_buffer("scale", torch.tensor([[224., 224., 224., 224.]]))

    def forward(self, image):
        _, _, box_px = self.model(image, only_classify=False)
        return box_px / self.scale

def export_cacnet(model, image, out_path):
    path = Path(out_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    x = image.detach().cpu().float()
    assert x.shape == (1, 3, 224, 224) and torch.isfinite(x).all()
    wrapper = CACNetBox(model.cpu().float()).eval()
    with torch.no_grad():
        reference = wrapper(x)
    assert reference.shape == (1, 4) and torch.isfinite(reference).all()
    torch.onnx.export(wrapper, (x,), str(path), input_names=["image"],
                      output_names=["crop_box"], opset_version=18,
                      dynamo=True, external_data=False)
    return path, {"image": x.numpy()}, reference.numpy()
```

先用同一输入对比原始像素框除以 224 的结果与包装器输出。再把函数的三个返回值传入 `parity(*result, output_name="crop_box")`。数值一致后仍须检查框的顺序、范围和主体完整性。不要在数值对齐前裁掉越界值掩盖问题。若模型含设备绑定张量、自定义算子或图捕获失败，先定位失败节点，再做等价替换和逐层对照。该模板不承诺一次导出成功。

<a id="parity"></a>

#### 4.3 单输出数值校验与 A/B 打包

```python
import numpy as np
import onnx
import onnxruntime as ort

def parity(path, feeds, expected, output_name, rtol=1e-4, atol=1e-5):
    onnx.checker.check_model(str(path))
    graph = onnx.load(str(path), load_external_data=False)
    print("opset:", [(o.domain, o.version) for o in graph.opset_import])
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    assert {x.name for x in session.get_inputs()} == set(feeds)
    assert [x.name for x in session.get_outputs()] == [output_name]
    actual = session.run([output_name], feeds)[0]
    assert expected.shape == actual.shape
    assert np.isfinite(expected).all() and np.isfinite(actual).all()
    np.testing.assert_allclose(actual, expected, rtol=rtol, atol=atol)
    print(path, "max_abs_error =", float(np.max(np.abs(actual - expected))))
    return actual
```

**A/B 校验与打包单元**。接 C2 的运行目录，使用普通 Python 断言模式。以下文件名对应当前脚本。若新版指标结构改变，先适配并验证数据来源标识，不能跳过检查。只加载自己生成的可信检查点。

```python
%cd /content/frameline/tools
from pathlib import Path
import json, torch, zipfile
from training.route_a.model import CompositionHead
from training.route_b.model import SceneProj, PoseTower

run = Path(run)
assert mode in {"real", "demo"} and run.name.startswith(mode + "-ab-")
for branch in ["a", "b"]:
    metrics = json.loads((run / branch / "metrics.json").read_text(encoding="utf-8"))
    assert metrics["demo"] is (mode == "demo")
    print(branch, metrics)

torch.manual_seed(17)
for model, folder, stem, name, dim, output in [
    (CompositionHead(512), "a", "composition_head", "embedding", 512, "score"),
    (SceneProj(512), "b", "scene_proj", "embedding", 512, "projected"),
    (PoseTower(132, 512), "b", "pose_tower", "features", 132, "pose_embedding"),
]:
    state = torch.load(run / folder / (stem + ".pt"), map_location="cpu", weights_only=True)
    model.load_state_dict(state, strict=True)
    model.eval()
    probe = torch.randn(1, dim)
    with torch.no_grad():
        ref = model(probe).numpy()
    parity(run / "onnx" / (stem + ".onnx"), {name: probe.numpy()}, ref, output)

archive = run.with_suffix(".zip")
files = [run / "revision.txt", run / "environment.txt",
         run / "a/metrics.json", run / "b/metrics.json"]
files += [p for d in ("a", "b") for p in (run / d).glob("*.pt")]
files += [p for p in (run / "onnx").rglob("*") if p.is_file()]
with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED) as z:
    for file in files:
        z.write(file, file.relative_to(run))
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
print("Download:", archive)
```

从 Colab 文件面板下载打印出的本次压缩包，确认可解压后再断开。此包仅供私人实验归档，不含原始照片、`embeddings.json` 或 `pairs.json`。发布前另审查环境清单中的私有地址和凭据、权重及素材许可。若有外部权重文件，须检查目标加载器能否读取完整依赖。演示包不得部署。随机输入只验证接口，真实评估还要用留出数据检查得分与排序。

#### 4.4 量化、打包与端侧验收

1. **4.3 Android**。从 CPU FP32 基线开始，记录权重总大小、执行后端、节点分配、数据拷贝、预处理、推理、后处理与总延迟的 P50/P95，另测峰值内存、快门和温升。未实测前不承诺硬件覆盖率或任何子步骤的耗时。
2. **4.4 规则融合**。遵循[统一裁决](ARCHITECTURE.md#decision)，先验证用户锁、坐标、目标比例、主体完整性和置信度。CACNet 不生成整图分差。GAIC 仅在分数可比时增加分差要求。使用验证集校准，在独立样本上报告各场景的提示覆盖率、误打扰和切头变化。
3. **4.5 可选优化**。先保留通过的浮点包，再试 FP16 或静态 INT8。按 [ONNX Runtime 量化指南](https://onnxruntime.ai/docs/how-to/quantization.html)用 `CalibrationDataReader` 提供同预处理的训练集代表样本。无合规校准图时跳过静态量化。对照保留敏感层浮点的版本，按[替换门槛](#evaluation)判断收益。iOS 单独评估 [CoreML EP](https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html) 的图分区、CPU 回退和传输成本，失败时关闭对应增强。
4. **发布**。随包交付模型与附属文件、`manifest.json`、授权可分发的 `parity_cases.json` 和报告。列出散列、来源、运行时、实际 opset、输入输出名与单位、缩放插值、标准化、框变换、候选及校准版本。先在暂存位置自检，切换失败恢复上一有效包或规则。Android 的 A/B 加载目录不能直接用来安装 CACNet 或 GAIC。按 [Phase 6](ROADMAP.md#release) 分平台登记开放能力。

---

<a id="upgrade"></a>

## 下篇 · v1.5 自训练、蒸馏与分项替换

**以下是待实施的目标流程。** 冻结 v1.0 每个平台实际启用的模型、预处理、阈值、模板索引和测试设备。如果构图只启用了规则，就与规则比较。Android 和 iOS 各出结论，不能假设同一个 ONNX 文件在两端可直接运行。

| 阶段 | 优先级 | 操作和产物 |
| --- | --- | --- |
| 7 数据准备 | P0 | 复核[来源和授权](#data)，按同源关系去重、划分并冻结测试集。保存清单哈希、类别分布、采样策略和 v1.0 基线结果 |
| 8 构图 A1 | P0 | 使用获准 GAICD 框评分建立轻量候选排序基线。CADB 等整图评分只监督兼容任务，不能当作框或机位标签 |
| 8 构图 A2 | P0 评估，按数据训练 | 在个人场景仍有缺口时，用 300～800 张个人开发难例起步，训练[候选评分与 reframe 头](#student)。没有对应真值时只训练已标注任务 |
| 9 姿势推荐 | P0 | 对照现有 MobileCLIP、遮罩特征和条件过滤，仍有召回缺口时再训练或改进双塔。按多正例和未见场景比较，记录不适用姿势及多人误选 |
| 10 导出与压缩 | P0 导出，P1 优化 | 先保存无教师学生。可选[教师盲评](#teacher)与[离线蒸馏](#distill)。导出 FP32 并复验，量化候选另存独立版本 |
| 11 动作与个性化 | P1 | 仅在有真实移动前后帧和用户偏好依据时开展[动作与推荐实验](#actions)，无数据时保留几何提示 |
| 12 同机验收 | P0 | 冻结候选与清单，独立测试后复测实机，按[准入标准](#evaluation)逐项决定启用、保留或回滚 |

A1、A2 是本轮构图训练步骤。旧路线 A/B 仅用于[基线比较](#baselines)。开发阶段、实验编号、模型版本与 App 版本分别记录。

<a id="training"></a>

### v1.5 训练、评估和替换流程

Phase 7 核对授权与数据切分，Phase 8 训练构图，Phase 9 训练和评估姿势推荐，Phase 10 比较蒸馏与导出方案，Phase 11 按数据条件试验动作和偏好，Phase 12 分平台替换验收。下图展开构图实验，双塔推荐在同一组隔离原则下独立评估 Hit@3 与 Recall@3，不能用构图指标代替。

私人参考不自动进入训练。只有主动提供、核实用途和完成分组的素材才能使用。[实验步骤与准入](#upgrade)按任务分别记录结论。

```mermaid
flowchart TD
    Error["归类失败案例，记录当前规则或模型的表现"] --> Data["本地核实授权、去重、按拍摄会话分组<br/>切分 train / val / 独立封存 test"]
    Data --> A1["A1 · GAICD 公开框标注<br/>训练或复用轻量候选框基底"]
    A1 -.->|个人场景仍有问题| A2["A2 · 叠加个人实拍难例<br/>学习保持、微调与重新取景"]
    A1 --> Base["无教师学生基线（H0）"]
    A2 --> Base
    Base --> ValBase{"验证集相对现网有改善？"}
    ValBase -->|否| Error
    ValBase -->|是| OptKD{"Phase 10 是否尝试蒸馏？<br/>（可选 P1）"}
    OptKD -->|否，直接用无教师版| Freeze["导出 ONNX 并核对数值<br/>冻结最终候选，运行封存测试"]
    OptKD -->|是| Teacher{"150～300 张盲评<br/>教师合格且许可清晰？"}
    Teacher -->|否| KeepBase["放弃蒸馏，保留合格无教师版"] --> Freeze
    Teacher -->|是| KD["教师离线标注 + 人工复核<br/>训练 H1 / K1 蒸馏学生"] --> Compare{"验证集稳定超过<br/>相同起点与步数的 H0？"}
    Compare -->|是| PickKD["选用蒸馏版作为最终候选"] --> Freeze
    Compare -->|否| KeepBase
    Freeze --> OfflineGate{"封存测试达标且无关键退化？"}
    OfflineGate -->|否| Old(["继续用旧版，记录失败类型"])
    OfflineGate -->|是| Export["核对冻结包与回退配置<br/>在真机完成回放与压测"]
    Export --> PhoneGate{"真机验收通过？"}
    PhoneGate -->|是| New(["替换旧版，保留回退包"])
    PhoneGate -->|否| Old
    New -.->|新场景暴露问题| Error
    Old -.->|另备独立封存测试集| Error
    classDef decision fill:#fff4d6,stroke:#ca8a04,color:#713f12
    classDef ship fill:#dcfce7,stroke:#16a34a,color:#14532d
    class ValBase,OptKD,Teacher,Compare,OfflineGate,PhoneGate decision
    class New ship
```

| 实际问题 | 操作与判断 |
| --- | --- |
| 去哪里训练？ | Windows 本地整理数据，允许上云的样例先用 Colab。长时间微调或批量跑教师时再评估租用 GPU。手机只运行验收通过的推理模型。 |
| 要先标多少图片？ | A1 可复用获准的 GAICD 框评分。A2 建议从 300～800 张个人开发图起步，另留 150～200 张图和 20～30 段视频做封存测试。同一原图的裁剪、邻帧和近重复不能分到不同集合。 |
| 蒸馏到底在做什么？ | 先确认无教师学生（H0）在验证集上已有收益，再用 150～300 张独立人工样例考核教师。通过后试标 500 张未标注图。H1 加入审核通过的教师标签；教师能输出可比较的类别原始分数时才尝试 K1 软蒸馏。若蒸馏未稳定超过 H0，保留合格无教师版继续推进，不会推翻 H0。 |
| 如何判定值得替换？ | 预先选定主指标。分类看宏平均 F1 提升至少 2 个百分点，定位看建议框与认可框的平均重叠度 IoU 提升至少 0.02。误打扰率增幅不超过 1 个百分点，切头率不升高，覆盖率不明显下降。以上是建议门槛，尚无实测结论。 |
| 失败后怎么办？ | 验证失败先看错例分布、标签和预处理。封存测试在冻结候选后一次性运行，一旦用结果指导下一轮改动，就重新准备独立测试集。 |

路线 A 的整图打分和路线 B 的姿势检索仅作对照。上图的 A1、A2 是[Phase 8 构图实验](#upgrade)的两个步骤。继续查看[数据准备](#data)、[学生训练](#student)、[蒸馏对照](#distill)和[替换门槛](#evaluation)。

<a id="contract"></a>

### 五、路线 D 的模型架构与输入约定

<a id="route-d"></a>

#### 一张照片怎样变成一条构图提示？

v1.5 目标设计。候选评分回答“画面里有没有更好的取景范围”，另一条分支判断“是否必须重新取景”。例如头顶已经被截掉，缩小画内的框也找不回缺失的部分。

```mermaid
flowchart TD
    Input["取景器的有效画面<br/>旋正、缩放，按需补边"] --> Net["轻量主干<br/>MobileNetV3-Large 或 FastViT"]
    Net --> Features["保留空间位置的特征图"]
    Features --> Regions["候选区域池化<br/>提取 K 个候选与整图的特征"]
    Regions --> Rank["轻量评分头<br/>比较候选与整图"]
    Features --> Risk["重新取景判定头<br/>识别画内无法补救的风险"]
    Rule["几何规则、用户锁定<br/>画幅与测量可信度"] --> Judge{"统一裁决"}
    Rank --> Judge
    Risk --> Judge
    Judge --> Keep["保持<br/>已有构图合适"]
    Judge --> Refine["微调<br/>显示建议范围"]
    Judge --> New["重新取景<br/>提示缺失内容"]
    Judge --> None["证据不足<br/>不发模型提示"]
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class Net,Features,Rank,Risk focus
    classDef check fill:#fff2cf,stroke:#b97915,color:#68440b
    class Judge check
    classDef ok fill:#d9f5ea,stroke:#18826c,color:#105347
    class Keep,Refine ok
    classDef stop fill:#ffe8e5,stroke:#bd5647,color:#862e29
    class New stop
```

主干输出形状为 `[1, C, Hf, Wf]`。原生层用积分图或双线性池化提取候选特征，轻量 MLP 对 K 个候选与整图打分。`reframe` 是单独验收的二分类头。机位动作和场景特征可作为扩展，未在图中展开。裁决结果进入引导状态机，不直接裁剪成片。

- **坐标**。标签在旋正后、未镜像、补边前的有效区域内定义，左上原点，`[x1,y1,x2,y2]` 归一化至 0～1。若补边，记录实际缩放后宽高和左右上下整数补边，逆变换先去边再按有效宽高还原。
- **输入通道**。先保留预训练 RGB 三通道，对比无补边与利用单独掩码排除无效区域的方案。第四通道是需重新训练验证的可选分支。对普通 RGB 首层卷积可保留前三通道权重，把新增通道权重初始化为零，保持偏置不变。加载前显式转换首层权重，核对其他层严格匹配。先验证初始输出与 RGB 基线一致，再解冻首层学习掩码。若为分组卷积或输入结构不兼容则单独设计适配层。导出、归一化和手机输入协议一起更新。
- **决策**。`reframe` 由经验证的独立二分类头或明确的几何风险触发。其余判断复用[统一裁决](ARCHITECTURE.md#decision)，不要在训练端另设一套忽略中心偏移的固定阈值。

<a id="data"></a>

### 六、数据集、本地可追溯打包与划分

<a id="dataset-split"></a>

#### 照片分到哪里，谁能用它？

以下为自采数据的建议划分。比如同一段连拍有 20 张，先把它们归到一组，再把整组放进一个集合。85% 和 15% 只针对开发数据，公开数据另按官方划分。

```mermaid
flowchart TD
    Raw["在本地核实来源、用途和授权"] --> Group["合并同源照片、同次会话<br/>邻帧和近重复，生成组 ID"]
    Group --> Dev["开发集<br/>建议 300～800 张"]
    Group --> Seal["封存测试 test<br/>150～200 张图<br/>另加 20～30 段视频"]
    Group --> Teacher["可选教师实验<br/>按用途另留两批"]
    Dev --> Train["train · 约 85%<br/>训练与量化校准"]
    Dev --> Val["val · 约 15%<br/>早停、选阈值"]
    Seal --> Freeze["候选定型后<br/>才开封评估"]
    Teacher --> Audit["audit · 150～300 张<br/>人工盲评教师"]
    Teacher --> Pool["pool · 先试 500 张<br/>获准后生成伪标签"]
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class Dev,Train,Val focus
    classDef check fill:#fff2cf,stroke:#b97915,color:#68440b
    class Seal,Freeze check
    classDef sub fill:#f0eaff,stroke:#8863bc,color:#523588
    class Teacher,Audit,Pool sub
```

#### 6.1 数据来源与轻量分批规模

| 来源 / 批次 | 建议规模 | 用途与限制 |
| --- | --- | --- |
| [GAICD](https://github.com/HuiZeng/Grid-Anchor-based-Image-Cropping-Pytorch)（1,236 图 / 106K 框） | 沿用官方划分 | 仅训练部分用于更新权重，同图裁剪共享 `group_id`。如需另留验证集，从训练部分按组划出 |
| [CADB](https://github.com/bcmi/Image-Composition-Assessment-Dataset-CADB)（9,497 图） | 沿用官方划分 | 训练部分提供整图美学辅助分，确认量纲为 1～5 后使用 `(s − 1) / 4` |
| 个人难例微调集 | 300～800 张开发图起步 | 含切头、过小、边缘主体与合格不动。按人像与风景、人物及会话、景别、画幅、设备、光照分层统计，保留各组样本数 |
| 封存实拍测试集 | 150～200 张独立图 + 20～30 段短视频 | 冻结留出，仅候选定型后开封评估 |
| 教师审计集（可选） | 150～300 张人工盲评图 | 与训练/测试物理隔离，仅用于审计教师 |
| [ShutterBench](https://huggingface.co/datasets/ShutterMuse/CaptureGuide-Bench) | 外部评测基准 | 严禁入训练、调参、伪标签池或量化校准 |

#### 6.2 本地目录、打包与防泄漏规则

原图与私有记录放仓库外（例如 `D:\frameline-data\`）：

```text
frameline-data/
  private/          原图、同意记录（仅本地，不上传）
  v001/
    sources.csv     来源和逐图授权，用 source_id + sample_id 关联
    images/         EXIF 旋正、去定位、匿名命名副本
    labels.jsonl    每张图与目标画幅一行
    splits/         按 group_id 互斥切分（train / val / test / audit / pool）
    checksums.sha256
  runs/<run_id>/    配置、日志、best/last 检查点与导出产物
```

- **先分组再派生**。先对原件做散列，再将翻转、缩放、不同画幅、连拍、视频邻帧及相似图归为同组。每组只属于一个集合。自采开发图按组约 85% train、15% val，test、audit 和 pool 另留。既有公开划分单独保留。逐组核对人物、设备和会话分布，另报未见人物、设备或地点的结果。样本稀少时报告数量，不用随机拆帧凑比例。
- **最小授权包**。来源表记录授权证据引用，分别核对训练、评估、上云、交给教师和再分发。缺失或不确定按未授权处理。先在本地对所有集合跑完整检查，再按用途仅复制获准子集与对应清单到新目录。不要把私人原图、身份映射、封存测试或未登记的散文件放进训练包。上传前后按 SHA-256 比对，授权状态改变时重新生成清单。
- **试验划分**。train 用于更新和校准，val 用于早停与选阈值，test 用于锁定模型后的独立评估，audit 仅用于盲评教师，pool 仅用于获准的教师伪标。学生只消费通过审核的训练信号。清单有多行指向同一来源时，保留相同的原图标识，不可用重命名规避分组。

`sources.csv` 每个样本一行。以下仅是虚构示例，1 表示已核实允许，0 表示禁止。原图散列在本地对原始文件计算并保留在内部清单。工作图的内容散列由脚本另算。

```csv
source_id,sample_id,origin_sha256,license_ref,allowed_train,allowed_eval,allowed_cloud,allowed_teacher,allowed_redistribute
owned,demo-001,0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef,local-record-001,1,1,0,0,0
```

<a id="labels"></a>

### 七、标签格式与最小自检脚本

JSONL 单行示例（缺失字段用 `null` 与 `valid=false`，绝不用 `0` 填充）：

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

#### 7.1 独立检查脚本

仓库可执行入口为 [audit_labels.py](../tools/training/common/audit_labels.py)。在根目录运行 `python tools/training/common/audit_labels.py <数据集根目录>`。导入云端、交给教师或分发前分别追加 `--cloud`、`--teacher`、`--publish` 核对相应授权。教师包只允许 audit 与 pool。脚本在下方示例基础上还检查 schema、GPS 标签和 images 目录未登记文件。应用的本地难例记录没有照片和训练授权，不可直接作为训练集。

普通 Python 环境安装 Pillow 后可运行。完整清单中的 `group_id`、原图散列和工作图内容都不能跨集合。授权字段仅执行已登记的决定，不能代替核实许可。近重复、不同压缩版本和原图散列真实性仍须在本地归组时核实。

```python
import csv, hashlib, json, math
from pathlib import Path
from PIL import Image

def require(ok, reason):
    if not ok:
        raise ValueError(reason)

def check_box(box, sid):
    require(isinstance(box, list) and len(box) == 4, sid)
    require(all(type(v) in (float, int) and math.isfinite(v) for v in box), sid)
    x1, y1, x2, y2 = box
    require(0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1, sid)
    return x2 - x1, y2 - y1

def check_labels(root, *, cloud=False, teacher=False, publish=False, aspect_tol=0.02):
    root = Path(root).resolve()
    images = (root / "images").resolve()
    require(root in images.parents, "invalid image root")
    rights, seen, groups, origins, copies = {}, set(), {}, {}, {}
    with (root / "sources.csv").open(encoding="utf-8-sig", newline="") as stream:
        for item in csv.DictReader(stream):
            key = item["source_id"], item["sample_id"]
            require(all(key) and key not in rights and item["license_ref"].strip(), key)
            rights[key] = item

    for line in (root / "labels.jsonl").read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        sid, gid, split = row["sample_id"], row["group_id"], row["split"]
        require(sid and gid and sid not in seen, sid)
        seen.add(sid)
        require(split in {"train", "val", "test", "audit", "pool"}, sid)
        require(groups.setdefault(gid, split) == split, f"group leak: {gid}")
        permission = rights[(row["source_id"], sid)]
        needed = {"allowed_train" if split in {"train", "pool"} else "allowed_eval"}
        if cloud:
            needed.add("allowed_cloud")
        if teacher or split in {"audit", "pool"}:
            require(split in {"audit", "pool"}, f"teacher split: {sid}")
            needed.add("allowed_teacher")
        if publish:
            needed.add("allowed_redistribute")
        require(all(permission.get(k) == "1" for k in needed), f"permission: {sid}")
        origin = permission["origin_sha256"].lower()
        require(len(origin) == 64 and all(c in "0123456789abcdef" for c in origin), sid)
        require(origins.setdefault(origin, gid) == gid, f"origin leak: {sid}")

        im = row["image"]
        path = (root / im["path"]).resolve()
        require(images in path.parents and im["mirrored"] is False, sid)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        require(copies.setdefault(digest, gid) == gid, f"image leak: {sid}")
        with Image.open(path) as photo:
            w, h = photo.size
            require((w, h) == (im["width"], im["height"]), sid)
            require(photo.getexif().get(274, 1) == 1, sid)
            photo.load()

        a, b = row["target_aspect"]
        require(all(type(v) is int and v > 0 for v in (a, b)), sid)
        require((a,b) in {(3,4), (4,3), (1,1), (16,9), (9,16)}, sid)
        valid, decision = row["valid"], row["decision"]
        require(all(type(valid[k]) is bool for k in ("decision","crop","subject","action")), sid)
        require(decision in {"keep","refine","reframe","unknown"}, sid)
        require(valid["decision"] == (decision != "unknown"), sid)
        boxes, people, actions = row["crop_boxes"], row["subjects"], row["actions"]
        require(boxes is None or isinstance(boxes, list), sid)
        require(people is None or isinstance(people, list), sid)
        require(valid["crop"] == bool(boxes) and (not boxes or decision == "refine"), sid)
        require(valid["subject"] == (people is not None), sid)
        require(valid["action"] == (actions is not None), sid)
        ids, primary = set(), 0
        for person in people or []:
            require(person["id"] and person["id"] not in ids, sid)
            ids.add(person["id"])
            require(type(person["primary"]) is bool, sid)
            primary += int(person["primary"])
            check_box(person["box"], sid)
        require(primary <= 1, sid)
        for box in boxes or []:
            bw, bh = check_box(box, sid)
            require(abs((bw*w)/(bh*h)/(a/b) - 1) <= aspect_tol, f"aspect: {sid}")

    require(seen and len(rights) == len(seen), "empty or unmatched metadata")
    return len(seen), len(groups)

# check_labels(r"D:\frameline-data\v001")
# check_labels("/content/train-package/v001", cloud=True)
```

这份最小协议约定 `unknown` 对应决策无效。若只确认需要调整但没有可用框，可保留 `refine` 并关闭 crop 监督。主体未标用 `null`，已核实画面无人用空列表。2% 是标注画幅的相对误差容差，不能当作手机构图提示阈值。上传前对本地待上传目录启用 `cloud=True`。教师专用包另设 `teacher=True`，仅接受 audit 或 pool，实际运行时审计与伪标分开。抽查叠图、核对授权证据和近重复清单后才放行。

- **增强同步**：水平翻转同步翻转框、左右关节与左右动作；随机裁剪/旋转会改变构图真值，未重标时屏蔽决策损失；不对构图任务用 Mosaic/MixUp。

<a id="teacher"></a>

### 八、可选实验 · 教师模型准入（ShutterMuse 原生对齐）

1. **许可与算力先审**：核实 [ShutterMuse](https://github.com/lijayuTnT/ShutterMuse) 代码、权重与派生标签许可；8B BF16 权重约 16 GB，优先在 L4/A100 或已验证无明显掉点的 4-bit 量化环境下小批试跑 8～16 张。
2. **原生推理**。沿用教师的原图输入、提示与解码格式，不把整批候选编号叠到照片上。先确认框的单位、参考画布、旋转、镜像和目标画幅，再逆映射至有效区域。摄影侧决策与人物姿势分别解析，不能相互补标。
3. **人工盲评**。在 150～300 张独立审计图上逐类统计精确率、召回率、覆盖率、拒答、严重切头和最佳框 IoU。初筛参考为可用决策精确率 ≥90%、`refine` 最佳框 IoU 中位数 ≥0.70、无严重切头。低覆盖率或某类样本过少时暂缓该任务，未通过的字段不参与蒸馏。
4. **缓存与复核**。缓存键包含样本散列、权重和量化版本、提示与解析器版本、解码参数、画幅和候选表版本。保存原始答案、转换坐标、审核状态及剔除原因，人工标注优先。原始缓存不得随 App 分发。

#### 8.1 教师输出如何映射到学生标签

| 原始结果 | 学生监督 | 关闭监督的条件 |
| --- | --- | --- |
| `keep` | 审核通过才作为保持类，二分类头记非 reframe | 主体、目标比例或任务不一致 |
| `refine` 与有效框 | 同画幅中 IoU ≥0.80 的候选作为待审正例，可保留多个 | 框无效或无合适候选时关闭框与排序损失，不强挑最近框 |
| `reject` | 仅在人工确认当前画面内无法满足目标时映射为 `reframe` | 低质量、拒答、语义不明、找不到合适候选时映射 `unknown`，不当作画内无解 |
| 解析失败、矛盾或无法判断 | `unknown`，对应有效位为 false | 不进入该字段的损失或伪标签分母，仍计入失败与覆盖率 |

**低 IoU 不等于负例**。即使 IoU < 0.40，仍可能存在另一种合理构图。只有人工明确比较、获准的同图评分差或经审核的主体截断证据才能构造负例。未评分、未命中或与其他可接受框相容的候选忽略。没有可靠负例时跳过该排序对。

<a id="student"></a>

### 九、学生微调起点（两段式候选框评分 + `reframe` 头）

#### 9.1 损失与掩码

```text
L排序(GAICD/微调对) = max(0, m_rank − s_good + s_bad) + λ_reg × SmoothL1(s_pred, s_gt)
L_reframe(个人难例) = BCEWithLogits(logit_reframe, is_reframe)   # 仅 valid.decision=true 计入
L总                 = mean_valid(L排序) + λ_ref × mean_valid(L_reframe)
```

仅对有效标签求均值。没有绝对分数时关闭回归项，没有可靠正负对时关闭排序项。二分类头只将已确认的 `reframe` 作为正例，`keep/refine` 为负例，`unknown` 屏蔽。另做三分类决策头对照时改用 `CrossEntropy(logits_3cls, decision_gt)`，单独报告。

#### 9.2 训练四步法与实验配置草案

```yaml
experiment: framing_twostage_v1
data_version: v001
seed: 17
input_short_side: 256          # v1.5 路线 D 起点，原版 CACNet 仍按 224×224 复现
input_channels: 3             # 试验第 4 通道前须按第五节转换首层
backbone: mobilenet_v3_large
head: twostage_sat_pool_mlp_plus_reframe
optimizer: adamw
micro_batch: 4
grad_accum_steps: 8
effective_batch: 32
head_lr: 0.001
backbone_lr: 0.0001
frozen_epochs: 3
finetune_epochs: 15
early_stop_patience: 4
teacher_enabled: false
```

- **S0 原始基线**：固定开发验证图、画幅与后处理，保留规则及可用的 v1.0 模型结果。若两个候选都未通过，以规则为基线，不提前开封测试集。
- **S1 小样本冒烟**：取 32～64 张关闭增强过拟合，确认损失下降、框逆投影无偏差。
- **S2 冻结主干（3 轮）**：A1 只训练评分头，A2 有有效决策标注后再加入 `reframe` 头，检查是否坍缩为多数类，分开保存 `best`（验证最优，供导出）与 `last`（含优化器与随机状态，供断线续训）。
- **S3 部分微调（≤15 轮，patience=4）**：解冻主干末级（主干 lr = 头部 1/10），若小样本过拟合则保留 S2。

<a id="distill"></a>

### 十、可选实验 · 离线知识蒸馏（等预算消融）

<a id="kd-groups"></a>

#### 怎样验证提升来自教师？

三组从同一份学生权重出发，保持训练步数和等效批量一致。先比较 H1 与 H0，再判断额外的软分布是否带来收益。 K1 只在教师能提供同标签空间的真实 logits 时运行，文本中的置信度不能代替 logits。

```mermaid
flowchart TD
    Start["冻结同一份人工训练检查点"] --> H0["H0 · 无教师<br/>每批 32 个人工样本"]
    Start --> Hard["H1 · 硬伪标签<br/>24 个人工样本 + 8 个已审核伪标"]
    T["教师通过独立盲评<br/>离线生成并复核标签"] --> Hard
    T -.-> Logits{"有可比的真实 logits？"}
    Logits -->|有| Soft["K1 · 软蒸馏<br/>H1 配方加温度 KL 损失"]
    Logits -->|只有文本或 JSON| Skip["跳过 K1"]
    H0 --> Val["同一验证集、同样训练步数<br/>比较主指标、误提示、切头与覆盖率"]
    Hard --> Val
    Soft --> Val
    Val --> Gate{"收益稳定且无关键退化？"}
    Gate -->|否| Base["保留已达标的简单方案"]
    Gate -->|是| Best["冻结候选<br/>进入独立测试和真机复验"]
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class H0,Val focus
    classDef sub fill:#f0eaff,stroke:#8863bc,color:#523588
    class Hard,Soft,T sub
    classDef check fill:#fff2cf,stroke:#b97915,color:#68440b
    class Gate,Logits check
    classDef ok fill:#d9f5ea,stroke:#18826c,color:#105347
    class Best ok
```

仅在教师通过第八节盲评后，从同一个冻结的人工检查点出发，先拿 500 张未标注图试跑：

| 组别 | 等效批量 32 配置 | 目标 |
| --- | --- | --- |
| **H0 人工对照** | 32 人工，续训相同步数 | 排除“多训几轮”带来的假收益 |
| **H1 硬伪标签** | 24 人工 + 8 审核通过伪标；分组求均值后 `L_human + 0.25 × L_pseudo`（不重复乘 8/32） | 检验教师离散决策与 IoU 映射排序对的净增益 |
| **K1 软分布（可选）** | 仅当教师能给出可比同类条件 logits 时，在 H1 上增加 `β × T² × KL`（`T ∈ {1, 2, 4}`） | 教师仅出文本/JSON 时直接停在 H1，绝不把文本里的“95%”当概率 |

**停止线**。分类任务预先锁定宏平均 F1 提升至少 2 个百分点，定位任务锁定最佳框平均 IoU 提升至少 0.02。先在验证集比较 H1 对 H0，K1 同时对比 H1 和 H0。只有同标签空间、同温度与同一有效掩码的真实 logits 才能做 KL。未达主指标、合格画面误打扰率上升超过 1 个百分点、切头率升高或覆盖率明显下降时停止扩量，保留已经通过的更简单方案。记录实际人工样本曝光量，避免混淆数据比例与蒸馏收益。只在候选定型后进行封存评测。

<a id="actions"></a>

### 十一、Phase 9 与 11 · 姿势推荐和真实机位动作

#### Phase 9 推荐模型的训练与验收

1. 冻结模板库、可摆条件、去重策略和同批索引。按拍摄会话分组，标注每个查询可接受的多种姿势、明确不可用的候选和不确定项。用户只点了一张不代表其余全错。
2. 用同一候选池依次测手选默认顺序、整图向量、遮罩特征与条件过滤。先排除模板覆盖不足和错误标签。扩库、遮罩特征和条件过滤后，若 Top-12 仍频繁漏召回，再训练场景塔与姿势塔进行对照。困难负例取场景相似但有明确限制的模板，避免把其他有效正例当负样本。
3. 对照 Top-12 召回和最终 Top-3 的 Hit@3、Recall@3、动作重复率、不可执行建议比例及检索 P95。冻结主指标和可接受的误推荐上限，报告会话数与最差场景。没有可重复收益时保留旧检索。
4. 场景投影、姿态塔、特征归一化、向量维度、模板库和索引记录同一版本。索引重建时只用相容条目，失败保持手选。个人历史只在用户允许时用于设备内排序。

#### Phase 11 可选增强与检索对照

- **摄影者侧机位动作**：必须采集真实操作前后帧（`before_id`、`after_id`、实际操作、焦段与主观改善），只用过去帧预测防未来泄漏；与“建议框几何推导”实拍对照，若连续反向跳变立即停用退回规则。
- **被拍者侧场景检索**：用特征层 **Masked Average Pooling（遮罩人物框/掩码区域）** 或均值填充人物框替代重型端侧背景修复，对照整图 MobileCLIP 召回 Top-12，再用规则过滤可见关节/支撑条件并按动作差异去重；本地收藏/屏蔽偏好仅在设备端轻量加权，随时可清空。

<a id="evaluation"></a>

### 十二、替换准入门槛与交接记录

**Phase 12 执行顺序**　先用验证集确定主指标与阈值，完成导出一致性检查并冻结模型、推理代码、阈值、测试清单和回退包。独立测试集只做最终判定，若据此修改参数，下轮另备未见数据。通过后重跑[实时性能对照](ROADMAP.md#p27)和[双端拍摄验收](ROADMAP.md#mobile-tests)，包括无网、损坏、低内存、切模式和恢复旧版本。构图与推荐各自决定能否替换。

**先固定分母**。按会话分组，分别报告画幅、景别、光照、设备和未见人物子组。宏平均 F1 以有可靠真值的三类样本计算，弃判计入相应类漏判。最佳框平均 IoU 只统计有框真值的 refine 样本，每图取与可接受框的最大值，漏框计 0。误打扰率按人工 keep 中收到无谓纠偏的比例计算，覆盖率按可改善画面中获得有效建议的比例计算，另列未知与失效原因。阈值只在验证集选择，封存集不用于反复改参。

| 对照项 | 建议最低替换门槛（实验前锁定主指标） | 同时不退化项 |
| --- | --- | --- |
| 微调学生 vs v1.0 预训练基线 | 宏平均 F1 ≥ +2pp，或 `refine` 最佳框平均 IoU ≥ +0.02 | 合格画面误打扰率上升 ≤ 1pp，切头率不升高 |
| 蒸馏版 vs 等步数 H0 | 同上，且需在独立新场景子组成立 | 不以大幅降覆盖率换精确率 |
| 双塔推荐 vs v1.0 检索 | 事先指定 Hit@3 或 Recall@3，按独立会话验证改善 | 检查可摆性、覆盖率、最差子组和端侧耗时，不能靠缩小候选集提高命中 |
| 动作头 vs 几何推导 | 实拍首条建议改善率 ≥ +3pp | 不增加左右反向错误 |
| INT8 量化 vs FP16/FP32 | 包体、P95 耗时或温升至少一项有明确实测收益 | F1 下降 ≤ 1pp，IoU 下降 ≤ 0.01 |

| 实验 ID | 代码与数据版本 | 模型来源与教师状态 | 平台与算力 | 分组样本数与主指标 | 覆盖率与误打扰 | 包体与端侧 P95 | 结论与回退 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 待填写 | 待记录 | 未使用 / 已审核 | 待记录 | 未测 | 未测 | 未测 | 暂不替换 |

<a id="baselines"></a>

### 附录 · 既有 A / B 路线定位

- **路线 A（512 维向量构图打分）**：Phase 0 已修复 [encode_cadb.py](../tools/training/route_a/encode_cadb.py) 1～5 分量纲与同源分组后，仅作全局向量基线对照，不替代带空间信息的构图模型。
- **路线 B（场景 → 姿势双塔检索）**：Phase 0 已修复 [route_b/train.py](../tools/training/route_b/train.py) 训练内评估泄漏与多正例 `Hit@3 / Recall@3`；仅在扩库 + Masked Pooling + 条件过滤后 Top-12 仍频繁漏召回时再考虑训练双塔（需保证 `scene_proj.onnx` 与 `pose_tower.onnx` 同批次配套加载）。
- **路线 C（按需单帧点评）**：已于真机验收后移除，App 保持纯端侧离线运行。
