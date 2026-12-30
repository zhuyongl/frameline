# 定格线（FrameLine）

实时构图与姿势引导相机。举起手机后，用端侧视觉校正机位与构图，并在人像场景给出姿势虚线引导；快门全程不锁定，保存干净原图。

- 产品需求：[docs/PRD.md](docs/PRD.md)
- v1 技术实现：[docs/TECH_DESIGN.md](docs/TECH_DESIGN.md)
- v1.5 模型训练与数据方案：[docs/MODEL_TRAINING.md](docs/MODEL_TRAINING.md)

## 仓库结构

```text
frameline/
├── app/                     # React Native (TypeScript) + Expo Dev Client 移动端
│   └── src/
│       ├── camera/          # VisionCamera 控制层（对焦 / 曝光 / 焦段 / 抽帧）
│       ├── vision/          # MediaPipe / ONNX Runtime 端侧推理与抽象接口
│       ├── engine/          # 两步引导状态机、构图规则与滞回防闪烁
│       ├── overlay/         # React Native Skia 虚线轮廓与方向箭头
│       ├── storage/         # SQLite 模板库与内置资源加载
│       ├── services/        # P1 OpenAI 兼容协议按需点评客户端
│       └── types/           # TemplateSpec、GuidanceState、v1.5 模型接口
├── tools/                   # Python 离线建库脚本
│   ├── raw_photos/          # Unsplash / Pexels 或个人样片（原图不入库）
│   ├── output/              # 生成的 SQLite / JSON 模板包
│   ├── build_templates.py
│   └── requirements.txt
└── docs/                    # PRD、技术实现方案与模型训练方案
```

## 开发流程

日常在 **Windows** 上开发，用 USB 连接 **Android 真机** 做本地热调试；验收后再通过 Expo **EAS Build** 云端打 iOS 包，安装到主力 iPhone。

VisionCamera、Skia、MediaPipe 等原生模块需要 **Expo Dev Client**，不能跑在 Expo Go 里。当前已具备 M1 基础相机、M2 风景引导、M3 人像构图与姿势引导、M4 连续拍摄发热收敛，以及 v1 剩余能力：画幅比例、辅助层调淡、长按空白纯取景、风景构图得分与焦段建议、人像切关节提醒、模板筛选/收藏/屏蔽、离线个人模板包加载，以及按需深度点评。

### 1. 安装依赖

```bash
cd app
npm install
```

### 2. Android USB 真机调试

1. 手机打开开发者选项与 USB 调试，用数据线连上 Windows 电脑。
2. 确认设备在线：`adb devices`
3. 首次或原生依赖变更后，编译并安装 Dev Client。M3 建议先下载端侧模型：

```bash
cd app
npm install
npm run fetch-models
npx expo run:android --device
```

4. 之后只改 TypeScript / JavaScript 时，启动开发服务即可热更新：

```bash
npx expo start --dev-client
```

### 3. EAS Build 打 iOS 包

Windows 无法本地编译 iOS。登录 Expo 账号后走云端构建。装到主力 iPhone 做验收时，优先打内部发行预览包：

```bash
cd app
npx eas-cli login
npx eas-cli device:create
npx eas-cli build --platform ios --profile preview
```

开发调试可用 `--profile development`，装好后再用 `npx expo start --dev-client` 连接。更完整的 Windows 步骤、Ad Hoc 设备登记和 Android 连续拍摄压测命令见 [app/README.md](app/README.md)。

### 4. 离线生成内置模板

把样片放进 `tools/raw_photos/`，安装 Python 依赖后运行建库脚本。详见 [tools/README.md](tools/README.md)。

```bash
cd tools
python -m pip install -r requirements.txt
python build_templates.py --input raw_photos --output output --source user
```

Windows 批量导入个人照片时，把 `--input` 换成自己的文件夹即可，详见 [tools/README.md](tools/README.md)。生成后可用 `python tools/sync_user_pack.py --input <模板包目录>` 同步进 App，或把模板包放到手机文档目录 `frameline-user-pack/`。内置 20~30 个人像模板在 `app/assets/templates/`。

v1.5 也可以在 App 里直接从相册导入：人像会提取姿势，合照会让你选人，没有人的照片会存成风景参考。照片只留在手机本地。

自训练模型的 Colab 步骤见 [tools/training/README.md](tools/training/README.md)。没有导出权重时，App 继续使用 v1 现成模型。

## 文档

| 文档 | 内容 |
| :--- | :--- |
| [docs/PRD.md](docs/PRD.md) | 产品定位、人像 / 风景模式、参考库与非功能要求 |
| [docs/TECH_DESIGN.md](docs/TECH_DESIGN.md) | 五层架构、选型、两步状态机、SQLite Schema 与里程碑 |
| [docs/MODEL_TRAINING.md](docs/MODEL_TRAINING.md) | v1.5 构图打分、姿势检索与 VLM 点评三条训练路线 |

## 许可

本仓库以 [Apache License 2.0](LICENSE) 发布。
