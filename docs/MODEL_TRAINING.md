# 定格线（FrameLine）· 模型训练、导出与进阶研究手册

> **v1.0** 跟随 [Phase 2.0～2.5](OPTIMIZATION_PLAN.md#stage-2) 阅读[平台选择](#platform)、[预训练模型复现](#pretrained)与[导出验收](#export)。[Colab A/B 实操](#colab)是可选对照，不要求先训练 A/B 或路线 D。
>
> **v1.5 / v2.0** 继续独立研究[任务与输入](#contract)、[数据与质检](#data)、[人工学生](#student)、[教师准入](#teacher)、[离线蒸馏](#distill)和[动作与检索](#actions)。
>
> Phase 0 在 `5d14bfb` 基础上更新了分组和评估入口。仓库现有 [A/B 训练、导出脚本与笔记本](../tools/training/README.md)；尚无 CACNet/GAIC 适配器、`tools/training/route_d/` 或手机端 `IFramingEvaluator` 实现。阶段范围以[精简开发计划](OPTIMIZATION_PLAN.md#roadmap)与[技术设计](TECH_DESIGN.md#analyzer)为准。

---

# 上篇 · v1.0 预训练构图接入、Colab 实操与 ONNX 导出

<a id="platform"></a>

## 一、训练与导出平台怎么选

| 环境 | 承担的任务 | 切换条件 |
| --- | --- | --- |
| Windows 本机 | 整理标注、分组校验、跑单元测试、CPU 验 ONNX 数值 | 不可上传的私人图留在本地 |
| [Google Colab](https://colab.research.google.com/) | **第一选择**：复现预训练模型、导 ONNX、跑 A/B 或小规模微调 | 免费 GPU 型号与时长浮动，务必先保存产物再断开；见 [Colab FAQ](https://research.google.com/colaboratory/faq.html) |
| [AutoDL](https://www.autodl.com/docs/quick_start) 等按需 GPU | 长时间微调或离线批跑 8B 教师模型（如 L4 / A100 / 4090） | 先小批实测显存与吞吐再租用；产物备份出实例后再关机（[实例数据说明](https://www.autodl.com/docs/instance_data/)） |
| Android / iPhone 真机 | 端侧推理、坐标对齐、快门响应、发热与回退验收 | 桌面 ONNX 数值通过不能替代真机实测 |

**算力使用原则**：
1. 先用少量获准样例核对原版推理、处理算子和下游结果。只在桌面对照通过后投入手机验证。
2. 8B 模型的 BF16 权重按每参数 2 字节估算约 16 GB，另需激活、图像输入及缓存。先测实际峰值与吞吐，再决定量化或换更大显存实例。

<a id="pretrained"></a>

## 二、Phase 2 预训练构图模型选型与复现

### 2.1 候选清单与适用范围

| 方案 | 本次用途 | 必须验证的差异 |
| --- | --- | --- |
| 几何规则 | 现有对照与长期回退 | 同一批样例保存规则结论和真实可见提示 |
| 原版 [CACNet 非官方实现](https://github.com/bo-zhang-cs/CACNet-Pytorch) | 优先复现单框效果 | 核实权重与分发范围，实测 VGG16 导出包体积和端侧延迟，分画幅统计比例调整后仍有效的框占比 |
| 原版 [GAIC](https://github.com/HuiZeng/Grid-Anchor-based-Image-Cropping-Pytorch) | 备选候选框排序 | 核实 MobileNetV2 版本与权重是否配套，验证 RoI/RoD 算子迁移和整图分可比性，按候选数量测整条链路耗时 |
| GAICD 轻量自训（仅 v1.5） | 两个预训练方案均未通过时可单独立项 | 在许可范围内复用已有框标注训练轻量评分模型，记录实际训练时长、导出体积与真机收益。v1.0 不等待这项试验 |
| CACNet FP16 / INT8 | 2.5 按需比较体积、精度和耗时 | 是否比同机 FP32 更合适，是否增加误提示 |
| MobileNetV3 等个人微调学生 | 个人场景效果不足时的研究备选 | 结合个人实拍难例训练新评分头与 `reframe` 头，归入下篇 |

**2.0 审查**。登记上游提交、权重、配置、下载来源、文件大小、SHA-256、依赖与许可。代码、权重、训练数据和再分发范围分别核实。缺授权时停止相应操作。保留平台、依赖版本、输入样例清单和失败记录。10～25 MB、端侧单帧推理低于 80 ms 是试验预算，原版没有达标保证。

### 2.2 CACNet 先复现固定输入

1. 以 [config_cropping.py](https://github.com/bo-zhang-cs/CACNet-Pytorch/blob/main/config_cropping.py) 的 `image_size=(224,224)`、`keep_aspect_ratio=False`、VGG16 为起点。按 [demo.py](https://github.com/bo-zhang-cs/CACNet-Pytorch/blob/main/demo.py) 将旋正的完整有效画面转为 RGB，宽高分别缩放到 224，像素缩至 0～1 后用均值 `[0.485,0.456,0.406]` 和标准差 `[0.229,0.224,0.225]` 归一化。记录实际插值与图像库版本。对照脚本需关闭演示预处理里的随机镜像，不能让左右方向随机变化。
2. [模型源码](https://github.com/bo-zhang-cs/CACNet-Pytorch/blob/main/CACNet.py)的裁剪分支返回 `(logits, kcm, box)`。第三项是输入像素坐标。包装器只导出这项，按 x 除以输入宽度、y 除以输入高度得到归一化框。前两项不能当作整图或候选框美学分。
3. **原始取景比例与模型张量尺寸分开**。3:4、4:3、1:1、16:9 及其实际持机方向均先走相同的固定输入。原版直接缩放时，归一化 x、y 分别乘有效画面的宽高即可还原像素位置。预生成锚点和采样网格依赖配置尺寸，直接声明动态宽高不会重建这些缓冲。改用多尺寸、等比缩放或补边前，应另建实验，核对特征对齐、锚点、权重和反变换。
4. 先对照反变换后的连续像素框，再统一边界和舍入。按[手机裁决顺序](TECH_DESIGN.md#decision)在实际画幅 W×H 中将 w×h 单框向外扩到目标比例，取 `s = max(w/W, h/H)`，扩展为 `sW × sH` 并平移回画内。复查包含关系、主体保护和稳定性。例如在 900×1600 中，810×1000 扩为 810×1440，与完整画面的 IoU 为 0.81。建议框不参与成片裁剪。

### 2.3 GAIC 原版与重训方案分开

- **原版复现**。按对应权重版本的配置复现候选采样、预处理和 [croppingModel.py](https://github.com/HuiZeng/Grid-Anchor-based-Image-Cropping-Pytorch/blob/master/croppingModel.py) 中的 RoIAlign、RoDAlign、拼接和评分头。记录特征缩放、区域边界、采样和池化约定。整图的丢弃区域为空，须单独验证整图分和候选分的可比性。
- **等价迁移**。若要去掉自定义扩展，逐层对照原始两路特征、拼接特征、最终分数及 Top-K 排序。数值或排序不一致时停在原版对照阶段，不能仅凭 ONNX 文件可加载通过验收。
- **更换池化方式**。只取单路积分图均值或简单双线性池化会改变特征语义，甚至改变输入维数。新 MLP 评分头须重新训练，必要时再微调主干。该分支单独命名和评估，不能沿用原评分权重或沿用原模型验收结论。

### 2.4 每一步要交付什么

| 开发阶段 | 检查与产物 |
| --- | --- |
| [2.0](OPTIMIZATION_PLAN.md#phase-2-0) / [2.1](OPTIMIZATION_PLAN.md#phase-2-1) · P0 | 先审查再复现。使用 15～20 张授权样例（重点检验 CACNet 在 `16:9` 竖握（`9:16`）与 `1:1` 下的比例扩展有效率），留存原图、变换、原始框或候选评分、叠图及运行环境。该批只用于调试 |
| [2.2](OPTIMIZATION_PLAN.md#phase-2-2) · P0 | 按第四节导出 FP32。对照原版、适配器与桌面 ONNX，逐级归因 |
| [2.3](OPTIMIZATION_PLAN.md#phase-2-3) / [2.4](OPTIMIZATION_PLAN.md#phase-2-4) · P0 | Android 先只记录差异，随后用独立开发验证集校准提示策略。冻结阈值后在留出样例上与规则比较 |
| [2.5](OPTIMIZATION_PLAN.md#phase-2-5) · P1 | 仅对通过验收的浮点模型尝试量化与 iOS 加速，按平台复验。不训练新权重，不改变 Phase 3 基础相机双端验收要求 |

若候选不可复现、转换结果漂移、真机收益不足或许可不允许交付，记录停止原因。若 CACNet 与 GAIC 均未通过，v1.0 用几何规则和手动参考叠影交付，2.3～2.4 验收规则回退路径，跳过 2.5。轻量自训留到 v1.5。

<a id="colab"></a>

## 三、Colab 实操 · 跑通现有 A/B 与导出校验

### C1. 拉取代码与安全安装依赖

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

### C2. 现有 A/B 通路冒烟与真实数据入口

**单元 3 · 每次只选一种数据来源**。默认运行合成数据。真实数据只用包含 [Phase 0](OPTIMIZATION_PLAN.md#stage-0) 分组修复的版本。确认编码与提取命令的 `--help` 均有 `--manifest`。

- 路线 A 读取 `/content/cadb/images/` 与 `/content/cadb/scores.csv`。示例传原始 1～5 分，由脚本整批按 `(s-1)/4` 处理。已归一化的来源把下方 `1-5` 改为 `0-1`。CSV 列为 `filename,score`，检查空值、重名和漏标。缺分样本隔离，不能补成最低分。
- 路线 B 读取 `/content/my_portraits/`。只放允许在该环境处理的图片，现有编码器提取整图特征。现有脚本可分别指定 `--clip-model`，B 提取器还支持 `--pose-model`。
- 两路各自准备[分组清单](../tools/training/README.md#groups)，分别放到 `/content/cadb/groups.csv` 和 `/content/my_portraits/groups.csv`。按 `filename,sample_id,group_id,split` 划分，B 另用 `positive_id` 显式标注可互换正例。先分组后派生，A 的演示排序对也只从训练组取。B 仅用留出集计算 Hit@3 与 Recall@3。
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

## 四、ONNX 导出、一致性校验与移动端发布

### 4.1 已有与拟交付 ONNX 协议

Android 侧依赖为 `onnxruntime-android:1.24.3`（见 [build.gradle](../app/modules/frameline-vision/android/build.gradle)），支持主流 opset 17/18。

| 文件 | 输入（单帧） | 输出 | 适用阶段与架构 |
| --- | --- | --- | --- |
| `composition_head.onnx` | `embedding [1,512]` | `score [1]` | 现有 A 对照（`frameline-trained/`） |
| `scene_proj.onnx` / `pose_tower.onnx` | `[1,512]` / `[1,132]` | `[1,512]` | 现有 B 对照（必须同批次配套） |
| `cacnet_fp32.onnx`（拟议包装器） | `image [1,3,224,224]` | `crop_box [1,4]`，有效画面归一化坐标 | Phase 2.2 仅导出框。画幅约束与主体检查在手机执行 |
| GAIC 原版迁移（待验证） | 以选定实现的图像、区域和采样约定为准 | 原候选次序对应的分数 | 先验证两路特征等价，不能套用 CACNet 包装器 |
| `framing_backbone.onnx` 与 `framing_head.onnx`（v1.5 研究示例） | 主干 `[1,3,H,W]`，评分头 `[K,C]` | 空间特征与 `scores [K]` | K 含整图。使用新池化时训练新头。可选第四通道需另建协议 |

### 4.2 CACNet 单框适配与导出模板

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

### 4.3 单输出数值校验与 A/B 打包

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

### 4.4 量化、打包与端侧验收

1. **2.3 Android**。从 CPU FP32 基线开始，记录权重总大小、执行后端、节点分配、数据拷贝、预处理、推理、后处理与总延迟的 P50/P95，另测峰值内存、快门和温升。未实测前不承诺硬件覆盖率或任何子步骤的耗时。
2. **2.4 规则融合**。遵循[统一裁决](TECH_DESIGN.md#decision)，先验证用户锁、坐标、目标比例、主体完整性和置信度。CACNet 不生成整图分差。GAIC 仅在分数可比时增加分差要求。使用验证集校准，在独立样本上报告各场景的提示覆盖率、误打扰和切头变化。
3. **2.5 可选优化**。先保留通过的浮点包，再试 FP16 或静态 INT8。按 [ONNX Runtime 量化指南](https://onnxruntime.ai/docs/how-to/quantization.html)用 `CalibrationDataReader` 提供同预处理的训练集代表样本。无合规校准图时跳过静态量化。对照保留敏感层浮点的版本，按[替换门槛](#evaluation)判断收益。iOS 单独评估 [CoreML EP](https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html) 的图分区、CPU 回退和传输成本，失败时关闭对应增强。
4. **发布**。随包交付模型与附属文件、`manifest.json`、授权可分发的 `parity_cases.json` 和报告。列出散列、来源、运行时、实际 opset、输入输出名与单位、缩放插值、标准化、框变换、候选及校准版本。先在暂存位置自检，切换失败恢复上一有效包或规则。Android 的 A/B 加载目录不能直接用来安装 CACNet 或 GAIC。按 [Phase 3](OPTIMIZATION_PLAN.md#release) 分平台登记开放能力。

---

# 下篇 · v1.5 / v2.0 进阶微调、教师蒸馏与扩展研究（不阻塞 v1.0）

> v1.0 交付后，若两个候选均不可用或实拍显示明显不足，再按需要启动下列研究。各项实验分别与规则基线及已有可用模型对照。

| 进阶阶段 | 研究目标 | 前置条件 |
| --- | --- | --- |
| v1.5 · 阶段 A1 | GAICD 轻量自训，先验证候选排序与手机推理 | 核实数据和权重使用范围，准备互斥的训练与验证清单。可直接使用获准的公开框标注，无需先标个人难例 |
| v1.5 · 阶段 A2 | [两段式候选框微调](#student)（300～800 张个人难例 + `reframe` 二分类头） | 仍有个人场景误判且已备齐实拍难例。仅有公开框评分时不训练 `reframe` 头 |
| v1.5 · 阶段 B | [教师盲评](#teacher)与[按任务离线蒸馏](#distill) | 核实教师许可和实际算力，审计通过才放量 |
| v2.0 · 阶段 C | [真实机位动作头与轻量化背景检索](#actions) | 采集真实动作前后帧；先验 Masked Pooling 检索基线 |

<a id="contract"></a>

## 五、研究线模型架构与输入约定

```text
相机可见画面 → 旋正与缩放（可选补边及有效区域掩码）
  → 轻量主干（MobileNetV3-Large / FastViT）→ 空间特征图 [1, C, Hf, Wf]
       ├─ 两段式候选框评分头（原生积分图/双线性池化 + 轻量 MLP，对 K 个候选 + 整图打分）──┐
       ├─ 不可补救判定头（reframe 二分类：切头/严重遮挡/画内无解）───────────────────────┼→ 统一裁决（规则/双条件）→ 引导状态机
       └─ 可选扩展头（v2.0 机位动作 / 场景特征）────────────────────────────────────────┘
```

- **坐标**。标签在旋正后、未镜像、补边前的有效区域内定义，左上原点，`[x1,y1,x2,y2]` 归一化至 0～1。若补边，记录实际缩放后宽高和左右上下整数补边，逆变换先去边再按有效宽高还原。
- **输入通道**。先保留预训练 RGB 三通道，对比无补边与利用单独掩码排除无效区域的方案。第四通道是需重新训练验证的可选分支。对普通 RGB 首层卷积可保留前三通道权重，把新增通道权重初始化为零，保持偏置不变。加载前显式转换首层权重，核对其他层严格匹配。先验证初始输出与 RGB 基线一致，再解冻首层学习掩码。若为分组卷积或输入结构不兼容则单独设计适配层。导出、归一化和手机输入协议一起更新。
- **决策**。`reframe` 由经验证的独立二分类头或明确的几何风险触发。其余判断复用[统一裁决](TECH_DESIGN.md#decision)，不要在训练端另设一套忽略中心偏移的固定阈值。

<a id="data"></a>

## 六、数据集、本地可追溯打包与划分

### 6.1 数据来源与轻量分批规模

| 来源 / 批次 | 建议规模 | 用途与限制 |
| --- | --- | --- |
| [GAICD](https://github.com/HuiZeng/Grid-Anchor-based-Image-Cropping-Pytorch)（1,236 图 / 106K 框） | 沿用官方划分 | 仅训练部分用于更新权重，同图裁剪共享 `group_id`。如需另留验证集，从训练部分按组划出 |
| [CADB](https://github.com/bcmi/Image-Composition-Assessment-Dataset-CADB)（9,497 图） | 沿用官方划分 | 训练部分提供整图美学辅助分，确认量纲为 1～5 后使用 `(s − 1) / 4` |
| 个人难例微调集 | 300～800 张开发图起步 | 含切头、过小、边缘主体与合格不动。按人像与风景、人物及会话、景别、画幅、设备、光照分层统计，保留各组样本数 |
| 封存实拍测试集 | 150～200 张独立图 + 20～30 段短视频 | 冻结留出，仅候选定型后开封评估 |
| 教师审计集（可选） | 150～300 张人工盲评图 | 与训练/测试物理隔离，仅用于审计教师 |
| [ShutterBench](https://huggingface.co/datasets/ShutterMuse/CaptureGuide-Bench) | 外部评测基准 | 严禁入训练、调参、伪标签池或量化校准 |

### 6.2 本地目录、打包与防泄漏规则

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

## 七、标签格式与最小自检脚本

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

### 7.1 独立检查脚本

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

## 八、可选实验 · 教师模型准入（ShutterMuse 原生对齐）

1. **许可与算力先审**：核实 [ShutterMuse](https://github.com/lijayuTnT/ShutterMuse) 代码、权重与派生标签许可；8B BF16 权重约 16 GB，优先在 L4/A100 或已验证无明显掉点的 4-bit 量化环境下小批试跑 8～16 张。
2. **原生推理**。沿用教师的原图输入、提示与解码格式，不把整批候选编号叠到照片上。先确认框的单位、参考画布、旋转、镜像和目标画幅，再逆映射至有效区域。摄影侧决策与人物姿势分别解析，不能相互补标。
3. **人工盲评**。在 150～300 张独立审计图上逐类统计精确率、召回率、覆盖率、拒答、严重切头和最佳框 IoU。初筛参考为可用决策精确率 ≥90%、`refine` 最佳框 IoU 中位数 ≥0.70、无严重切头。低覆盖率或某类样本过少时暂缓该任务，未通过的字段不参与蒸馏。
4. **缓存与复核**。缓存键包含样本散列、权重和量化版本、提示与解析器版本、解码参数、画幅和候选表版本。保存原始答案、转换坐标、审核状态及剔除原因，人工标注优先。原始缓存不得随 App 分发。

### 8.1 教师输出如何映射到学生标签

| 原始结果 | 学生监督 | 关闭监督的条件 |
| --- | --- | --- |
| `keep` | 审核通过才作为保持类，二分类头记非 reframe | 主体、目标比例或任务不一致 |
| `refine` 与有效框 | 同画幅中 IoU ≥0.80 的候选作为待审正例，可保留多个 | 框无效或无合适候选时关闭框与排序损失，不强挑最近框 |
| `reject` | 仅在人工确认当前画面内无法满足目标时映射为 `reframe` | 低质量、拒答、语义不明、找不到合适候选时映射 `unknown`，不当作画内无解 |
| 解析失败、矛盾或无法判断 | `unknown`，对应有效位为 false | 不进入该字段的损失或伪标签分母，仍计入失败与覆盖率 |

**低 IoU 不等于负例**。即使 IoU < 0.40，仍可能存在另一种合理构图。只有人工明确比较、获准的同图评分差或经审核的主体截断证据才能构造负例。未评分、未命中或与其他可接受框相容的候选忽略。没有可靠负例时跳过该排序对。

<a id="student"></a>

## 九、学生微调起点（两段式候选框评分 + `reframe` 头）

### 9.1 损失与掩码

```text
L排序(GAICD/微调对) = max(0, m_rank − s_good + s_bad) + λ_reg × SmoothL1(s_pred, s_gt)
L_reframe(个人难例) = BCEWithLogits(logit_reframe, is_reframe)   # 仅 valid.decision=true 计入
L总                 = mean_valid(L排序) + λ_ref × mean_valid(L_reframe)
```

仅对有效标签求均值。没有绝对分数时关闭回归项，没有可靠正负对时关闭排序项。二分类头只将已确认的 `reframe` 作为正例，`keep/refine` 为负例，`unknown` 屏蔽。另做三分类决策头对照时改用 `CrossEntropy(logits_3cls, decision_gt)`，单独报告。

### 9.2 训练四步法与实验配置草案

```yaml
experiment: framing_twostage_v1
data_version: v001
seed: 17
input_short_side: 256          # 研究线起点，原版 CACNet 仍按 224×224 复现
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

## 十、可选实验 · 离线知识蒸馏（等预算消融）

仅在教师通过第八节盲评后，从同一个冻结的人工检查点出发，先拿 500 张未标注图试跑：

| 组别 | 等效批量 32 配置 | 目标 |
| --- | --- | --- |
| **H0 人工对照** | 32 人工，续训相同步数 | 排除“多训几轮”带来的假收益 |
| **H1 硬伪标签** | 24 人工 + 8 审核通过伪标；分组求均值后 `L_human + 0.25 × L_pseudo`（不重复乘 8/32） | 检验教师离散决策与 IoU 映射排序对的净增益 |
| **K1 软分布（可选）** | 仅当教师能给出可比同类条件 logits 时，在 H1 上增加 `β × T² × KL`（`T ∈ {1, 2, 4}`） | 教师仅出文本/JSON 时直接停在 H1，绝不把文本里的“95%”当概率 |

**停止线**。分类任务预先锁定宏平均 F1 提升至少 2 个百分点，定位任务锁定最佳框平均 IoU 提升至少 0.02。先在验证集比较 H1 对 H0，K1 同时对比 H1 和 H0。只有同标签空间、同温度与同一有效掩码的真实 logits 才能做 KL。未达主指标、合格画面误打扰率上升超过 1 个百分点、切头率升高或覆盖率明显下降时停止扩量，保留已经通过的更简单方案。记录实际人工样本曝光量，避免混淆数据比例与蒸馏收益。只在候选定型后进行封存评测。

<a id="actions"></a>

## 十一、v2.0 扩展 · 真实机位动作与轻量化检索

- **摄影者侧机位动作**：必须采集真实操作前后帧（`before_id`、`after_id`、实际操作、焦段与主观改善），只用过去帧预测防未来泄漏；与“建议框几何推导”实拍对照，若连续反向跳变立即停用退回规则。
- **被拍者侧场景检索**：用特征层 **Masked Average Pooling（遮罩人物框/掩码区域）** 或均值填充人物框替代重型端侧背景修复，对照整图 MobileCLIP 召回 Top-12，再用规则过滤可见关节/支撑条件并按动作差异去重；本地收藏/屏蔽偏好仅在设备端轻量加权，随时可清空。

<a id="evaluation"></a>

## 十二、替换准入门槛与交接记录

**先固定分母**。按会话分组，分别报告画幅、景别、光照、设备和未见人物子组。宏平均 F1 以有可靠真值的三类样本计算，弃判计入相应类漏判。最佳框平均 IoU 只统计有框真值的 refine 样本，每图取与可接受框的最大值，漏框计 0。误打扰率按人工 keep 中收到无谓纠偏的比例计算，覆盖率按可改善画面中获得有效建议的比例计算，另列未知与失效原因。阈值只在验证集选择，封存集不用于反复改参。

| 对照项 | 建议最低替换门槛（实验前锁定主指标） | 同时不退化项 |
| --- | --- | --- |
| 微调学生 vs v1.0 预训练基线 | 宏平均 F1 ≥ +2pp，或 `refine` 最佳框平均 IoU ≥ +0.02 | 合格画面误打扰率上升 ≤ 1pp，切头率不升高 |
| 蒸馏版 vs 等步数 H0 | 同上，且需在独立新场景子组成立 | 不以大幅降覆盖率换精确率 |
| 动作头 vs 几何推导 | 实拍首条建议改善率 ≥ +3pp | 不增加左右反向错误 |
| INT8 量化 vs FP16/FP32 | 包体、P95 耗时或温升至少一项有明确实测收益 | F1 下降 ≤ 1pp，IoU 下降 ≤ 0.01 |

| 实验 ID | 代码与数据版本 | 模型来源与教师状态 | 平台与算力 | 分组样本数与主指标 | 覆盖率与误打扰 | 包体与端侧 P95 | 结论与回退 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 待填写 | 待记录 | 未使用 / 已审核 | 待记录 | 未测 | 未测 | 未测 | 暂不替换 |

<a id="baselines"></a>

## 附录 · 既有 A / B 路线定位

- **路线 A（512 维向量构图打分）**：Phase 0 已修复 [encode_cadb.py](../tools/training/route_a/encode_cadb.py) 1～5 分量纲与同源分组后，仅作全局向量基线对照，不替代带空间信息的构图模型。
- **路线 B（场景 → 姿势双塔检索）**：Phase 0 已修复 [route_b/train.py](../tools/training/route_b/train.py) 训练内评估泄漏与多正例 `Hit@3 / Recall@3`；仅在扩库 + Masked Pooling + 条件过滤后 Top-12 仍频繁漏召回时再考虑训练双塔（需保证 `scene_proj.onnx` 与 `pose_tower.onnx` 同批次配套加载）。
- **路线 C（按需单帧点评）**：已于真机验收后移除，App 保持纯端侧离线运行。
