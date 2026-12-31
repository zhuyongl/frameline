# 定格线（FrameLine）

定格线是一款面向日常拍摄的离线实时构图与姿势引导相机。当前支持智能、人像、风景三模式及参考叠影、镜像翻转。辅助画面只用于取景。

**目标为 v1.0 正式版，目前仍在开发。** 当前 [Expo 配置](app/app.json)与 [App 包配置](app/package.json)记录的版本为 `0.1.0`。

## 现在能用什么 & v1.0 路线

| 范围 | 当前实现（Phase 1 待真机验收） | v1.0 目标（Phase 0～3） |
| --- | --- | --- |
| 相机与拍摄 | 照片和任务登记后释放快门，后台串行保存，支持 3s/10s 倒计时 | 实测连续拍摄、磁盘满、拒权、保存中断和重启恢复 |
| 交互与帮拍 | 三模式、参考库、叠影、翻转、[方案 A 单关节引导和三段式水平仪](docs/MOBILE_INTERACTION.md#viewfinder-guides) | [真机验证](app/README.md#guide-checks)强光可见度、关节切换、镜像、回正与淡出 |
| 构图与模型 | Android 预览快照和 iOS 帧输出共用调度，保留 MediaPipe / Apple Vision 姿态、MobileCLIP 场景检索及 A/B 对照脚本 | Phase 1 测吞吐与发热，对比 lite 与 full。Phase 2 评估 CACNet / GAIC，达标后按平台启用 |
| 参考与参考导入 | 28 张内置模板、离线个人包和相册导入，新导入的私人参考保存去定位副本并随参考删除 | Phase 1 验证缺场景模型手动入库，Phase 2 补齐景别和向量补算 |
| 双端交付 | Android 已有 MediaPipe + ONNX，iOS 使用 Apple Vision，已清理无效下载 | Phase 1 完成 Android 实测与 GitHub Actions 无签名 IPA（Sideloadly 自签）冒烟，Phase 2 评估双端统一 ONNX Runtime Mobile，Phase 3 双端真机收口 |

**路线分工**：先按[精简开发与验收计划](docs/OPTIMIZATION_PLAN.md#roadmap)推进 **Phase 0～3** 完成实用好用的 v1.0。自训多任务路线 D、ShutterMuse 教师蒸馏、真实机位动作预测与本地个性化排序归入 **v1.5 / v2.0 独立研究线**，见[进阶模型训练手册](docs/MODEL_TRAINING.md)，不阻塞 v1.0。

## 仓库结构

```text
frameline/
├── app/                     # React Native (TypeScript) + Expo Dev Client 移动端
│   └── src/
│       ├── camera/          # VisionCamera v5 控制层（对焦 / 曝光 / 焦段 / 拍摄保存）
│       ├── vision/          # MediaPipe / Apple Vision / ONNX Runtime 端侧推理与抽象接口
│       ├── engine/          # 两步引导状态机、构图规则与滞回防闪烁
│       ├── overlay/         # React Native Skia 双层描边轮廓、参考叠影与方向箭头
│       ├── storage/         # 本地模板包、偏好与内置资源加载
│       └── types/           # TemplateSpec、GuidanceState、分析与检索接口
├── tools/                   # Python 离线建库与训练实验脚本
│   ├── raw_photos/          # 个人样片或公开素材（原图不入库）
│   ├── output/              # 生成的 SQLite / JSON 模板包
│   ├── training/            # A/B 对照脚本与 Colab 笔记本（v1.5+ 扩展路线 D）
│   ├── build_templates.py
│   └── requirements.txt
└── docs/                    # 产品、交互、技术、精简开发计划与进阶训练手册
```

## 开发流程

日常在 **Windows** 上开发，用 USB 连接 **Android 真机** 做本地热调试；同时从 Phase 1 起通过 **GitHub Actions** 云端打无签名 iOS `.ipa`，再在 Windows 用 **Sideloadly** 自签安装到主力 iPhone 做早期冒烟与验收（无需付费 Apple Developer 账号）。

原生相机和视觉能力需要 **Expo Dev Client** 或双端 Release 独立包，Expo Go 无法运行。以下各节命令从仓库根目录开始。

### Android 一键打包

按[环境与打包说明](app/README.md#android-apk)准备 Node.js、Python、JDK 和 Android SDK。无需连接手机。

```powershell
Set-Location app
npm ci                 # 首次或依赖变更后执行
npm run build:apk
```

Release 包位于仓库根目录的 `dist/android/FrameLine-Release.apk`，同目录有 `.apk.sha256`。默认内置离线 JS、MediaPipe Pose Landmarker Full 和 MobileCLIP-S0 视觉编码器，面向 ARM64 真机。默认用调试证书签名，仅供测试。

云端在 **Actions → [Build Android APK](.github/workflows/android-apk.yml) → Run workflow** 选择 Release，下载并解压 `FrameLine-android-Release-apk`。本地与云端执行相同的模型、包内容和签名检查。

### 1. Android 安装与 USB 真机调试

1. 手机打开开发者选项与 USB 调试，用数据线连上 Windows 电脑。
2. 确认设备在线：`adb devices`
3. 首次或原生依赖变更后，下载端侧模型并编译安装 Dev Client：

```bash
cd app
npm install
npm run fetch-models
npx expo run:android --device
```

4. 仅改 TypeScript / JavaScript 时启动开发服务即可热更新：

```bash
npx expo start --dev-client
```

### 2. GitHub Actions 打 iOS 无签名 IPA + Sideloadly 安装

1. 确保[工作流](.github/workflows/ios-ipa.yml)及完整应用已在默认分支。进入 **Actions → Build Unsigned iOS IPA** 触发 Release，使用 macOS 26 与 Xcode 26.6。
2. 下载 Artifact ZIP，解压并核对 `FrameLine-unsigned-Release.ipa` 的 SHA-256。
3. 按[Windows 自签和真机验收手册](app/README.md#ios-ipa)用 Sideloadly 本地签名。验证离线启动、拍摄保存、实时姿态和参考导入。新增 Worklets 依赖后需重新构建原生包。

### 3. 建立个人参考库

把样片放进 `tools/raw_photos/`，安装 Python 依赖后运行建库脚本（详见 [tools/README.md](tools/README.md)）：

```bash
cd tools
python -m pip install -r requirements.txt
python build_templates.py --input raw_photos --output output --source user
```

生成后可用 `python tools/sync_user_pack.py --input <模板包目录>` 同步进 App，或把模板包放到手机文档目录 `frameline-user-pack/`。也可以在 App 内直接从相册导入，照片只留在手机本地。

现有 [Colab 脚本](tools/training/README.md)覆盖 A 构图打分与 B 姿势检索对照。若两个预训练候选都未通过，v1.0 用几何规则与手动参考交付。GAICD 轻量自训留到 v1.5。

## 文档

| 文档 | 内容 |
| :--- | :--- |
| [docs/DEVELOPMENT_FLOW.md](docs/DEVELOPMENT_FLOW.md) | 从 v1.0 开发、Phase 2 预训练选型到 v1.5 模型迭代的三张总览流程图 |
| [docs/PRD.md](docs/PRD.md) | v1.0 产品定位、三模式与参考复刻、高体感功能与交付边界 |
| [docs/MOBILE_INTERACTION.md](docs/MOBILE_INTERACTION.md) | M01～M07 页面路径、精简 3 层布局、原图叠影/翻转/倒计时与无歧义手势 |
| [docs/TECH_DESIGN.md](docs/TECH_DESIGN.md) | 相机会话、保存队列、Android 快照与 iOS 帧输出、预训练构图接口与双端 ONNX 策略 |
| [docs/OPTIMIZATION_PLAN.md](docs/OPTIMIZATION_PLAN.md) | v1.0 四阶段开发排期（Phase 0～3）、已复现问题与 T01～T08 真机验收清单 |
| [docs/MODEL_TRAINING.md](docs/MODEL_TRAINING.md) | v1.5+ 进阶研究手册：候选框微调、教师准入、离线蒸馏与 v2.0 扩展 |

## 许可

本仓库以 [Apache License 2.0](LICENSE) 发布。
