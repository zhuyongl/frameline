# 定格线（FrameLine）

离线实时构图与姿势引导相机。面向个人日常自用与开源展示：举起手机后，用端侧视觉帮你把画面构图和人像姿势理顺，也支持调出收藏参考图做**半透明原图叠影**或**一键镜像翻转**照着拍。引导绝不阻断快门，辅助线与叠影绝不写入成片。

**目标为 v1.0 正式版，目前仍在开发。** 当前 [Expo 配置](app/app.json)与 [App 包配置](app/package.json)记录的版本为 `0.1.0`。

## 现在能用什么 & v1.0 路线

| 范围 | 当前状态（`7453973`） | v1.0 目标（Phase 0～3） |
| --- | --- | --- |
| 相机与拍摄 | 已实现人像/风景两模式、画幅、焦段、对焦曝光和干净成片；拍照与保存共用忙碌锁 | Phase 0～1：修复启动弹相册权限；快门与后台保存队列解耦可连拍；新增 3s/10s 倒计时 |
| 交互与帮拍 | 已有虚线轮廓与规则引导，存在滞回反复跳步与 `cafe-03` 零关节卡死 | Phase 0～1：修滞回与零关节退出；精简为 `智能/人像/风景` 三模式 + 快门旁参考库 + 顶栏辅助线；上线原图半透明叠影、一键水平镜像翻转、轮廓低透明常驻与 Skia 双层描边 |
| 构图与模型 | 已有 MediaPipe / Apple Vision 姿态、MobileCLIP 场景检索、A/B 对照脚本 | Phase 1：VisionCamera v5 内存帧 + `pose_landmarker_lite` 提速；Phase 2：接入预训练轻量候选框构图模型（GAIC/CACNet ONNX）给出「保持/微调区域」，无需大规模自标 |
| 参考与点评 | 已有 28 张内置模板、离线个人包、相册导入和主动单帧点评 | Phase 2：补齐远景/特写模板、支持缺模型手动参考入库、点评发送前确认与 API Key 安全存储 |
| 双端交付 | Android 已有 MediaPipe + ONNX；iOS 用 Apple Vision 且缺场景模型 | Android 主力跑通，Phase 1 清理 iOS 无效下载并做 EAS 早期冒烟，Phase 2 评估双端统一 ONNX Runtime Mobile，Phase 3 双端真机收口 |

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
│       ├── services/        # OpenAI 兼容协议按需单帧点评客户端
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

日常在 **Windows** 上开发，用 USB 连接 **Android 真机** 做本地热调试；同时在 Phase 1 起就通过 Expo **EAS Build** 云端打 iOS 预览包安装到主力 iPhone 做早期冒烟与验收。

原生相机和视觉能力需要 **Expo Dev Client**，Expo Go 无法运行。以下各节命令从仓库根目录开始。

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

### 2. EAS Build 打 iOS 预览包

Windows 无法本地编译 iOS，登录 Expo 账号后走云端构建：

```bash
cd app
npm install
npx eas-cli login
npx eas-cli device:create
npx eas-cli build --platform ios --profile preview
```

开发调试可用 `--profile development`，装好后用 `npx expo start --dev-client` 连接。完整 Windows 步骤、Ad Hoc 设备登记和压测命令见 [app/README.md](app/README.md)。

### 3. 建立个人参考库

把样片放进 `tools/raw_photos/`，安装 Python 依赖后运行建库脚本（详见 [tools/README.md](tools/README.md)）：

```bash
cd tools
python -m pip install -r requirements.txt
python build_templates.py --input raw_photos --output output --source user
```

生成后可用 `python tools/sync_user_pack.py --input <模板包目录>` 同步进 App，或把模板包放到手机文档目录 `frameline-user-pack/`。也可以在 App 内直接从相册导入，照片只留在手机本地。

现有 [Colab 脚本](tools/training/README.md) 覆盖 A 构图打分和 B 姿势检索对照；v1.0 Phase 2 将引入开源预训练轻量构图模型（GAIC/CACNet ONNX），无可用模型时自动回退几何规则与手选参考。

## 文档

| 文档 | 内容 |
| :--- | :--- |
| [docs/PRD.md](docs/PRD.md) | v1.0 产品定位、三模式与参考复刻、高体感功能与交付边界 |
| [docs/MOBILE_INTERACTION.md](docs/MOBILE_INTERACTION.md) | M01～M08 页面路径、精简 3 层布局、原图叠影/翻转/倒计时与无歧义手势 |
| [docs/TECH_DESIGN.md](docs/TECH_DESIGN.md) | 相机会话、保存队列、VisionCamera v5 内存帧、预训练构图接口与双端 ONNX 策略 |
| [docs/OPTIMIZATION_PLAN.md](docs/OPTIMIZATION_PLAN.md) | v1.0 四阶段开发排期（Phase 0～3）、已复现问题与 T01～T08 真机验收清单 |
| [docs/MODEL_TRAINING.md](docs/MODEL_TRAINING.md) | v1.5+ 进阶研究手册：候选框微调、教师准入、离线蒸馏与 v2.0 扩展 |

## 许可

本仓库以 [Apache License 2.0](LICENSE) 发布。
