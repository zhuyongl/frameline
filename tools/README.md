# 定格线离线建库工具

v1 用本目录的 Python 脚本，把 Unsplash / Pexels 免费样片或个人收藏照片处理成 App 可导入的模板包。实时引导仍全部在手机端完成，这里只做离线预处理。

## 放入样片

把待处理图片丢进 `tools/raw_photos/`，支持常见后缀：`.jpg` `.jpeg` `.png` `.webp` `.bmp`。

- 内置库：挑选 20~30 张构图均衡的人像与风景样片。
- 个人库：放入自己喜欢的照片；多人合照会默认锁定画面中心的主人物，无人像的照片会转成风景构图参考。

`raw_photos/` 里的原图默认不提交到 Git，只保留 `.gitkeep`。

## 安装依赖

建议使用 Python 3.10+ 虚拟环境：

```bash
cd tools
python -m venv .venv

# Windows
.venv\Scripts\activate

# macOS / Linux
source .venv/bin/activate

python -m pip install -r requirements.txt
```

`requirements.txt` 包含：`mediapipe`、`opencv-python`、`onnxruntime`、`pillow`、`numpy`。

## 运行建库脚本

先看流水线会处理哪些文件（不加载模型）：

```bash
python build_templates.py --input raw_photos --output output --dry-run
```

正式生成 JSON + SQLite 模板包：

```bash
python build_templates.py --input raw_photos --output output --format both
```

常用参数：

| 参数 | 说明 |
| :--- | :--- |
| `--input` | 样片目录，默认 `raw_photos` |
| `--output` | 输出目录，默认 `output` |
| `--format` | `json` / `sqlite` / `both`（默认 `both`） |
| `--source` | 写入模板的 `source` 字段：`builtin` 或 `user` |
| `--clip-model` | MobileCLIP-S0 图像编码器 ONNX 路径；缺省时写入零向量占位 |
| `--pose-model` | MediaPipe Pose Landmarker `.task` 路径；缺省时尝试内置 Solutions API |
| `--dry-run` | 只列出将处理的图片与路由计划，不写库 |

生成物：

- `output/templates.json`：可读的模板清单
- `output/templates.db`：与 App 端 SQLite Schema 对齐的模板库
- `output/thumbs/`：左上角参考小图

把 `templates.db` 与 `thumbs/` 拷入 App 资源目录后，即可作为内置模板加载。

## 流水线阶段

`build_templates.py` 按固定阶段处理每一张图：

1. **加载图片**：扫描输入目录，用 Pillow / OpenCV 读入 RGB。
2. **检测人数并分流**：统计画面中的人体。`0` 人走风景构图参考；`1` 人走完整人像模板；`>1` 人锁定中心主人物后仍按人像提取。
3. **提取 33 关键点并平滑虚线轮廓**：MediaPipe Pose 输出归一化关键点；分割掩码经轮廓提取与平滑后写成 SVG path。
4. **提取 512d MobileCLIP 向量**：用 ONNX Runtime 跑图像编码器，L2 归一化后写入 `bg_embedding`。
5. **写出 SQLite / JSON 模板包**：字段对齐 [docs/TECH_DESIGN.md](../docs/TECH_DESIGN.md) 第四节。

模型权重（`.onnx` / `.task` / `.pt`）体积大，不要提交到仓库。把文件放到本机后再通过 `--clip-model`、`--pose-model` 传入。
