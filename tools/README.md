# 定格线 · v1.0 离线建库工具

**已实现**。本目录的 Python 脚本把获准使用的照片处理为 App 参考模板。个人离线包和手机相册导入均可使用。前者适合批量处理，后者在手机上选图和指定人物。两种来源有独立的文件目录，详见[个人模板包说明](../app/assets/templates/user/README.md)。

**版本分工**　v1.0 Phase 3 使用 48 套内置漫画与透明线稿，完善无姿态模块时的纯图入库及向量补算。[Phase 3.5](../docs/MODEL_TRAINING.md#tinyclip) 用本工具的 TinyCLIP-8M INT8 输出对照 Android 与 iOS。建库时需记录模型摘要、预处理和模板版本，不兼容的向量须重算。Phase 5 定义样本授权与分组规范，模板包不自动进入训练集。v1.5 Phase 7～12 另建获准数据清单，开展构图与推荐训练。详见[开发计划](../docs/ROADMAP.md#roadmap)、[模型训练手册](../docs/MODEL_TRAINING.md#data)与[A/B 对照脚本](training/README.md)。

## 输出与使用范围

生成的 JSON 对齐 [TemplateSpec](../app/src/types/template.ts)。下面列出完整导出时的文件，App 加载需要 JSON 与缩略图。SQLite 用于离线交换。

- `templates.json`：模板数组，含 33 关键点、柔滑 SVG 轮廓、512d 场景向量、构图参数
- `thumbs/`：左上角悬浮参考小图
- `templates.db`：与 SQLite Schema 对齐的模板库
- `manifest.json` / `people_report.json` / `build_report.json`：构建清单与多人检测报告

内置通用人像库位于 `app/assets/templates/`，共覆盖街头、户外大景人像、咖啡馆/室内坐姿、夜景半身四类场景。样片来源见同目录 `attribution.json`。

## 放入样片

把待处理图片丢进任意本地文件夹，或默认的 `tools/raw_photos/`。支持 `.jpg` `.jpeg` `.png` `.webp` `.bmp`，会递归扫描子目录。

- 内置库：挑选 20~30 张构图均衡的日常人像样片。
- 个人库：放入自己喜欢的照片。多人合照会默认锁定「又大又靠近画面中心」的主人物；可用 `--primary-map` 改选。无人像的照片默认转成风景构图参考。

`raw_photos/` 里的原图默认不提交到 Git，只保留 `.gitkeep`。模型权重（`.onnx` / `.task`）同样不入库。

## 安装依赖

建议 Python 3.10+。Windows 请打开「命令提示符」或 PowerShell：

```bat
cd tools
python -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
```

macOS / Linux：

```bash
cd tools
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

`requirements.txt` 包含：`mediapipe`、`opencv-python-headless`、`onnxruntime`、`pillow`、`numpy`、`pytest`。

首次正式建库时，脚本会自动下载并缓存：

- MediaPipe Pose Landmarker full：`pose_landmarker_full.task`
- TinyCLIP-8M INT8 图像编码器：`tinyclip_8m_vision_int8.onnx`

缓存目录默认是 `tools/.cache/models/`。下载失败会直接报错，**不会**静默写入全零向量。

## Windows 批量导入个人照片

把喜欢的照片放到例如 `D:\photos\refs`，然后：

```bat
cd /d D:\frameline\tools
.venv\Scripts\activate
python build_templates.py --input D:\photos\refs --output D:\frameline-user-pack --source user --format both
```

常用检查：

```bat
python build_templates.py --input D:\photos\refs --output D:\frameline-user-pack --dry-run
python -m pytest tests
```

生成后可同步进 App：

```bat
python sync_user_pack.py --input D:\frameline-user-pack
```

也可以把整个模板包放到手机文档目录 `frameline-user-pack/`，下次打开定格线时加载。手机相册导入不需要运行此脚本。

生成后查看：

- `D:\frameline-user-pack\templates.json`
- `D:\frameline-user-pack\thumbs\`
- `D:\frameline-user-pack\people_report.json`：每张图检测到的人物框、面积、中心和默认主人物

若某张合照选错了人，先看报告里的 `index`，再写一个覆盖文件，例如 `primary-map.json`：

```json
{
  "family-01.jpg": 1
}
```

然后重新运行：

```bat
python build_templates.py --input D:\photos\refs --output D:\frameline-user-pack --source user --primary-map primary-map.json
```

## 运行建库脚本

先看流水线会处理哪些文件（不加载模型）：

```bash
python build_templates.py --input raw_photos --output output --dry-run
```

正式生成 JSON + SQLite 模板包：

```bash
python build_templates.py --input raw_photos --output output --format both --source user
```

重建 [Build 6 内置库](../docs/ILLUSTRATIONS.md)前，先在 app 目录执行 node scripts/fetch-models.mjs 下载固定权重。以下命令在 tools 目录运行，直接读取已复核的漫画和线稿，重建关节、向量、清单、质量报告和 Metro 静态映射。

```bash
python build_illustrations.py
python verify_scene.py
python ../app/scripts/release_audit.py --distribution
```

常用参数：

| 参数 | 说明 |
| :--- | :--- |
| `--input` | 样片目录，默认 `raw_photos`，递归扫描 |
| `--output` | 输出目录，默认 `output` |
| `--format` | `json` / `sqlite` / `both`（默认 `both`） |
| `--source` | `builtin` 或 `user`（默认 `user`） |
| `--clip-model` | TinyCLIP-8M INT8 ONNX 路径；缺省自动下载 |
| `--pose-model` | Pose Landmarker `.task` 路径；缺省自动下载 full 模型 |
| `--num-poses` | 最多检测人数，默认 4 |
| `--min-confidence` | 姿态检测置信度，默认 0.3 |
| `--primary-strategy` | `largest_centered` / `largest` / `centered` |
| `--primary-map` | 按文件名覆盖主人物序号的 JSON |
| `--zero-person` | `landscape`（默认，转风景参考）或 `skip` |
| `--portrait-only` | 只保留人像模板，0 人照片写入报告并跳过 |
| `--meta` | 场景元数据 JSON，用于写入 street/outdoor/cafe/night 标签 |
| `--no-download-models` | 禁止自动下载；模型缺失则失败 |
| `--dry-run` | 只列出将处理的图片，不写库 |

## 建库处理步骤

1. **加载图片**：扫描输入目录，按 EXIF 方向校正后读入 RGB。
2. **检测人数并分流**：MediaPipe Tasks `PoseLandmarker`，`num_poses > 1`。`0` 人走风景构图参考或跳过；`1` 人走完整人像模板；`>1` 人按策略锁定主人物，并写出检测报告。
3. **提取 33 关键点并平滑虚线轮廓**：输出归一化关键点；分割掩码经轮廓提取、多边形近似与 Chaikin 平滑后写成 SVG path。同时推断景别、头顶留白、推荐焦段和坐/站。
4. **提取 512d TinyCLIP-8M INT8 向量**：ONNX Runtime 跑图像编码器，按官方预处理缩放/中心裁剪到 224，执行 RGB 通道标准化。L2 归一化后写入 `bgEmbedding` 和 `embeddingVersion`。
5. **写出模板包**：JSON 使用 `TemplateSpec` 驼峰字段，供手机模板库直接加载。

## 测试

```bash
python -m pytest tests
```

单测覆盖多人主人物选择、0 人分流、关键点归一化、L2 向量和 `TemplateSpec` 字段校验，不依赖下载模型。


### 内置场景索引

在仓库根目录运行 `python -B tools/verify_scene.py --output data/scene-build6.json` 做检索与同图扰动自检。只有主动更新内置向量时才加 `--rebuild`。该参数更新模板 JSON 与模型清单，不改照片或关节。显式指定的 ONNX 也必须与 TinyCLIP 固定权重的 SHA-256 相同。
