# 定格线（FrameLine）

**不会拍照？跟着线拍。**

定格线是一款面向摄影新手的 **AI 实时摄影指导相机**。朋友互拍时，两个人先看同一张参考图。拿手机的人跟着取景线调构图，画面稳定后，再把屏幕上的一句动作提示转述给对方。**先调镜头，再调姿势，一次只做一个调整。**

[核心亮点](#highlights) · [项目架构](#architecture) · [开发进度](#progress) · [快速开始](#quick-start) · [文档与图册](#docs)

> **当前开发版本为 `1.0.0 (5)`。** 详见[构建和验证记录](docs/ROADMAP.md#build-5)。[Build 3](docs/ROADMAP.md#build-3) 已完成双端验包。真机、故障机退出原因和正式签名待验。
>
> **分发检查**　Build 6 改用[原创漫画与透明线稿](docs/ILLUSTRATIONS.md)。TinyCLIP-8M INT8 双端随包保留 MIT 声明，见[第三方声明](THIRD_PARTY_NOTICES.md)。

<a id="highlights"></a>

## 核心亮点

旅行时，你想让人物站在画面右侧，左边留出地标。朋友接过手机后，可以按下面的顺序拍。

| 拍摄时刻 | 屏幕上能看到什么 | 谁来调整 |
| --- | --- | --- |
| **选参考** | 从 48 套内置漫画与透明线稿中手选姿势，或从相册导入样片。场景模型可用时，还能按当前环境推荐模板。 | 两人先看姿势大图，确定想拍的效果。 |
| **对齐背景** | 半透明叠影显示样片中的地标和人物比例。可调透明度、翻转，按住对比现场与原图。 | 拍摄者对齐地标，确认给人物留多少空间。 |
| **调构图** | 切到轮廓引导后，三段式水平仪显示倾斜，取景提示指出人物偏移或头顶留白不足。 | 拍摄者跟着「镜头往左转一点」等提示调整取景。 |
| **调姿势** | 构图稳定后，白点标出当前关节，黄圈标出目标位置。一次只突出一处偏差。 | 拍摄者念出「右肘再弯一点」，被拍者照做，也可以跳过。 |
| **按快门** | 达标后提示逐渐淡出，也可长按辅助按钮查看纯净预览。 | 相机就绪且可保存时，随时能拍。辅助线、动作提示和参考图都不会写进成片。 |

**请路人帮拍时**，可以先选好参考图再交出手机。**日常随拍时**，智能模式会根据人物检测结果在人像和风景之间切换。多人同框可以点选主角，也能手动固定模式。

**离线与隐私**　核心拍摄无需账号。所需模型就绪后可断网使用，私人参考保存在本机，照片不会自动上传或用于训练。

<a id="architecture"></a>

## 项目架构

手机端使用 **React Native 0.88、Expo SDK 58 和 TypeScript**。[App.tsx](app/App.tsx) 进入 [CameraScreen](app/src/camera/CameraScreen.tsx)，由它协调同一个 VisionCamera 5 相机会话的三条路径。实时分析按需取帧，快门直接请求照片输出，无需等待模型完成推理。

```mermaid
flowchart TD
    C["VisionCamera 相机会话"]
    C --> P["实时预览"]
    C --> F["按需取帧"]
    C --> S["快门拍照"]
    P -----> U["手机取景画面"]
    F --> V["端侧视觉分析<br/>姿态、场景与亮度"]
    V --> E["引导引擎<br/>结合倾斜角、点选与模板"]
    E --> O["取景辅助层<br/>轮廓、水平仪与动作提示"]
    O --> U
    S ---> Q["持久保存队列<br/>暂存原图、按画幅裁剪"]
    Q ---> A["系统相册"]
    classDef preview fill:#e4efff,stroke:#3267bc,color:#153d75
    classDef guide fill:#f0eaff,stroke:#8863bc,color:#523588
    classDef photo fill:#dcf5ea,stroke:#18826c,color:#105347
    class C,P,U preview
    class F,V,E,O guide
    class S,Q,A photo
```

### 从相机画面到一句提示

1. **看清画面。** [取帧模块](app/src/vision/useLiveFrame.ts)按请求取得可见画幅内的图像。[统一调度器](app/src/engine/useUnifiedVision.ts)根据模式和模型状态决定本轮要检测人体、提取场景特征，还是只检查亮度。
2. **确定参考和主角。** [智能分流](app/src/engine/smartRoute.ts)观察连续检测结果，减少人像与风景来回切换。[模板检索](app/src/vision/poseRetriever.ts)比较现场与模板的场景特征，用户也可以自己选模板和主角。
3. **决定先调什么。** [人像引导](app/src/engine/portrait.ts)先判断水平、人物位置和留白，构图稳定后再比较可见关节。如果画面歪了、手肘也没摆好，先提示拍摄者转正手机。[风景引导](app/src/engine/landscape.ts)侧重水平和主体位置。
4. **在预览上显示提示。** [辅助层](app/src/overlay/)用 Skia 绘制轮廓和标记，单独显示参考叠影。切换模式或参考图后，调度器会丢弃上一轮的分析结果。

**为什么成片里没有辅助线？** 按下快门时，[保存队列](app/src/camera/captureQueue.ts)接收相机输出的原图，按所选画幅裁剪后写入相册。辅助层只出现在屏幕上。保存中断后，应用可根据本地任务记录核对照片状态。

### 端侧模型与平台差异

两端共用 TypeScript 引导规则，通过 [FramelineVision 原生模块](app/modules/frameline-vision/)调用各自的视觉能力。**姿态模型定位关节，场景模型提取特征供模板检索，规则决定构图和动作提示。**

| 能力 | Android | iOS |
| --- | --- | --- |
| 人体姿态 | MediaPipe Pose Landmarker Full | 系统 Apple Vision |
| 场景匹配 | Release 内置 TinyCLIP-8M INT8，ONNX Runtime 推理，待真机验证 | 已接入同版 ONNX Runtime 和离线权重，[Phase 3.5](docs/ROADMAP.md#phase-3-5) 待双端同图实测 |
| 构图建议 | v1.0 固定使用几何规则与参考叠影；AI 构图框留至 v1.5 路线 D | 同左 |
| 实时分析 | 使用内存帧，推理图像长边最多 480 像素，省去预览截图和临时 JPEG | 已按需取帧，视觉推理仍经 JPEG 文件中转 |

[参考导入](app/src/import/)和[本地存储](app/src/storage/)负责管理参考副本、缩略图、模板与偏好。[离线建库](tools/README.md)和[训练工具](tools/training/README.md)在电脑或云端单独运行，拍照时无需连接训练服务。

[查看完整架构图](docs/ARCHITECTURE.md#system-overview) · [源码目录与模块职责](docs/ARCHITECTURE.md#modules) · [当前帧处理流程](docs/ARCHITECTURE.md#frame-pipeline)

<a id="progress"></a>

## 开发进度

**v1.0** 用预训练模型和规则完成核心拍摄功能。**v1.5** 计划用自训练模型升级构图与姿势推荐。当前尚无通过真机验收的自训练模型。

| 阶段 | 当前状态与目标 |
| --- | --- |
| [Phase 0～1](docs/ROADMAP.md#stage-0) | 已接入相机、分步引导、参考导入和持久保存。APK 与未签名 IPA 已构建校验，双端真机验收尚未完成。 |
| **[Phase 2](docs/ROADMAP.md#stage-2) · 当前重点** | Android 已接入按需内存帧、姿态与场景分帧、分级限载及 A～G 对照。平放时停用立起口令，后摄俯拍可用双圆点。待定位退出原因，实测预览、延迟、内存和发热。 |
| [Phase 3](docs/ROADMAP.md#stage-3) · P0 | 已接入点选跟踪、换方案与私人参考。复测 [iOS TinyCLIP-8M INT8](docs/MODEL_TRAINING.md#tinyclip)，验证双端断网推荐、私人参考补算与 Top-3 一致性。 |
| [Phase 4](docs/ROADMAP.md#stage-4) · P0 | 已取消 CACNet / GAIC 端侧接入。完成四画幅规则构图验收，冻结裁决接口供 v1.5 路线 D 复用。 |
| [Phase 5～6](docs/ROADMAP.md#stage-5) · P0 | 复核包体、推理和发热，演练损坏与回退。用最终包验收双端场景检索、构图决策、持续拍摄和保存恢复。 |
| [Phase 7～12](docs/MODEL_TRAINING.md#training) · v1.5 | 训练构图与姿势推荐模型，按需蒸馏。用相同场景对比效果与端侧开销，验证通过后逐项替换，保留回退路径。 |

[功能完成情况](docs/ROADMAP.md#status) · [真机验收清单](docs/ROADMAP.md#acceptance) · [Expo 配置](app/app.json) · [依赖和版本](app/package.json)

<a id="quick-start"></a>

## 快速开始

原生相机和视觉模块需要 Expo Dev Client 或独立安装包，Expo Go 无法运行。以下命令从仓库根目录开始。

### Android 本地打包

按[环境与打包说明](app/README.md#android-apk)准备 Node.js、Python、JDK 和 Android SDK。无需连接手机。

```powershell
Set-Location app
npm ci                 # 首次或依赖变更后执行
npm run build:apk
```

Release 包位于仓库根目录的 `dist/android/FrameLine-Release.apk`，同目录有 `.apk.sha256`。默认内置离线 JS、MediaPipe Pose Landmarker Full 和 TinyCLIP-8M INT8 视觉编码器，面向 ARM64 真机。默认用调试证书签名，仅供测试。

云端在 **Actions → [Build Android APK](.github/workflows/android-apk.yml) → Run workflow** 选择 Release，下载并解压 `FrameLine-android-Release-apk`。本地与云端执行相同的模型、包内容和签名检查。

普通包内置 Full 与 TinyCLIP。需要在同一台 Android 手机上比较 Lite、Full、IMAGE 和 VIDEO 时，按[诊断构建说明](app/README.md#diagnostic-build)生成额外内置 Lite 的测试包。

真机调试见[手机端开发说明](app/README.md)。复测时区分 [Phase 1 云端基线](docs/ROADMAP.md#baseline)和 [Phase 2 本地修复包](docs/ROADMAP.md#android-build)，结果按构建分别填写。

### iOS 云端打包与自签

从 Build 5 起，工作流会校验并打包 TinyCLIP-8M INT8，Release 缺少模型或摘要不符会中止上传。详见[双端验包要求](app/README.md#model-release)。

1. 确保[工作流](.github/workflows/ios-ipa.yml)及完整应用已在默认分支。进入 **Actions → Build Unsigned iOS IPA** 触发 Release，使用 macOS 26 与 Xcode 26.6。
2. 下载 Artifact ZIP，将未签名 IPA 和校验文件一起解压到仓库根目录下的 `dist/ios/`，核对 `FrameLine-unsigned-Release.ipa` 的 SHA-256。
3. 按[Windows 自签和真机验收手册](app/README.md#ios-ipa)用 Sideloadly 本地签名。验证离线启动、拍摄保存、实时姿态和参考导入。新增 Worklets 依赖后需重新构建原生包。

### 参考库与模型工具

手机可从相册导入私人参考。批量建库、同步个人模板包见[工具说明](tools/README.md)。已有 [A/B 训练脚本与笔记本](tools/training/README.md)用于构图打分和姿势检索对照。

<a id="docs"></a>

## 项目文档

| 想了解什么 | 从这里开始 |
| --- | --- |
| 谁会使用，怎样完成一次拍摄 | [产品需求](docs/PRD.md) · [产品亮点](docs/PRD.md#highlights) · [典型场景](docs/PRD.md#scenarios) · [手机交互](docs/PRD.md#pages) |
| 相机、推理和保存如何协作 | [系统整体架构图](docs/ARCHITECTURE.md#system-overview) · [帧处理流程](docs/ARCHITECTURE.md#pipeline) · [保存恢复](docs/ARCHITECTURE.md#capture) |
| 已完成什么，下一步开发和验证什么 | [需求清单与开发计划](docs/ROADMAP.md) · [开发流程图](docs/ROADMAP.md#overview) · [功能状态](docs/ROADMAP.md#status) · [真机验收](docs/ROADMAP.md#acceptance) |
| 如何选模型、准备数据和训练 | [模型手册](docs/MODEL_TRAINING.md) · [iOS 场景检索](docs/MODEL_TRAINING.md#tinyclip) · [v1.0 构图取舍](docs/MODEL_TRAINING.md#selection) · [自训练迭代图](docs/MODEL_TRAINING.md#training) · [Colab 操作](docs/MODEL_TRAINING.md#colab) |

### 按图了解定格线

四份文档共 19 张图，其中 9 张讲技术架构。

| 主题 | 图解 |
| --- | --- |
| 拍照时看什么 | [拍摄流程](docs/PRD.md#shoot-flow) → [引导出现与淡出](docs/PRD.md#guide-flow) |
| 技术如何组合 | [技术栈](docs/ARCHITECTURE.md#tech-stack) · [多线程协作](docs/ARCHITECTURE.md#threading) · [双端模型部署](docs/ARCHITECTURE.md#model-deployment) · [数据存储](docs/ARCHITECTURE.md#storage-map) |
| 手机怎样处理画面 | [智能分流](docs/ARCHITECTURE.md#route-graph) · [Android 单帧时序](docs/ARCHITECTURE.md#android-timing) · [目标管线](docs/ARCHITECTURE.md#pipeline) · [保存与核对](docs/ARCHITECTURE.md#save-flow) |
| 当前开发与验收 | [版本路线](docs/ROADMAP.md#overview) → [卡顿与退出排查](docs/ROADMAP.md#realtime) → [真机取证](docs/ROADMAP.md#test-map) |
| 模型从哪里来 | [v1.0 构图取舍](docs/MODEL_TRAINING.md#selection) · [v1.5 迭代总图](docs/MODEL_TRAINING.md#training) |
| 自训练如何落地 | [数据划分](docs/MODEL_TRAINING.md#dataset-split) → [路线 D](docs/MODEL_TRAINING.md#route-d) → [蒸馏对照](docs/MODEL_TRAINING.md#kd-groups) → [ONNX 验证](docs/MODEL_TRAINING.md#export-flow) |

**[交互式离线图册](docs/assets/diagrams.html)**　下载 HTML 或克隆仓库后，用浏览器打开即可离线浏览（提示：本次移除了 `MODEL_TRAINING.md` 的 CACNet/GAIC 决策图后，如需同步离线图册可重新生成）。首页是系统整体架构图，支持目录跳转、翻页和缩放。

### 文档附件与构建产物

| 目录 | 用途 |
| --- | --- |
| `docs/assets/` | 与文档一起维护的离线图册和 [Phase 1 验收表](docs/assets/FrameLine-Phase1.xlsx)。按设备和构建另存副本，填写前核对[验收基线](docs/ROADMAP.md#baseline)。 |
| `dist/android/`、`dist/ios/` | 每个平台只保留最新的 APK 或未签名 IPA 及同名 `.sha256` 校验文件。重新打包或解压可能覆盖同名文件，复测前按摘要确认版本。 |
| `data/logs/` | 本地构建与测试日志，按阶段分目录保存。当前 Android 复测日志见 `data/logs/phase2/`。 |
| `scripts/` | [Phase 1 验收表生成脚本](scripts/build-phase1-qa.mjs)。运行条件和输出位置见[验收基线](docs/ROADMAP.md#baseline)。 |
| `data/phase1-qa/` | 本地验收用例 `rows.json`、预览截图及生成的验收表副本。填写记录请另存上方正式验收表。 |
| `data/previews/` | 本地取景辅助线预览和早期流程图。最新架构和流程见[离线图册](docs/assets/diagrams.html)。 |

Git 忽略整个 `dist/`，在 `data/` 下只保留 `.gitkeep`。其他临时文件和测试样本也放在 `data/` 下。清理前备份仍需复测的包、校验文件和原始日志，将需要长期保留的结论写入[验收记录](docs/ROADMAP.md#acceptance)。

## 许可

项目自身代码采用 [Apache License 2.0](LICENSE)。模型、素材和依赖遵循[各自的许可条款](THIRD_PARTY_NOTICES.md)。
