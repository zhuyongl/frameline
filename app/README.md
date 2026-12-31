# 定格线 App · v1.0 开发与验证

React Native（TypeScript）+ Expo Dev Client。日常在 Windows 上通过 USB 连接 Android 真机热调试，iOS 使用 Expo EAS Build 云端构建。全项目统一遵循[功能现状](../docs/OPTIMIZATION_PLAN.md#status)、[四阶段排期](../docs/OPTIMIZATION_PLAN.md#roadmap)与[真机验收清单](../docs/OPTIMIZATION_PLAN.md#release)。

## 当前实现与待办

| 目录 | 当前已实现（`7453973`） | v1.0 剩余工作 |
| --- | --- | --- |
| [camera](src/camera/) | VisionCamera v5 预览、焦段、画幅、对焦曝光、拍照与写相册 | Phase 0～1：去掉挂载期相册弹窗；分离快门与后台保存队列、加 3s/10s 倒计时 |
| [vision](src/vision/) 与 [原生模块](modules/frameline-vision/) | Android MediaPipe + MobileCLIP + A/B 可选模型；iOS Apple Vision 映射 | Phase 1～2：内存帧通道、`lite` 实时姿态、清理 iOS 无效下载、接入预训练构图模型（GAIC/CACNet ONNX）并评估双端统一 ONNX |
| [engine](src/engine/) | 人像两步引导、风景规则与滞回基础 | Phase 0～1：修滞回重叠与零关节卡死、合并统一采样器、智能模式分流、水平镜像坐标变换 |
| [overlay](src/overlay/) | 水平线、虚线轮廓、模板选择、参考小图 | Phase 1：精简 3 层底栏、顶栏辅助线/倒计时、参考原图半透明叠影、轮廓低透明常驻与 Skia 双层描边 |
| [storage](src/storage/) 与 [import](src/import/) | JSON 模板包、相册导入（多人选人/无人转风景）与偏好存储 | Phase 2：补齐 28 张模板景别、支持缺场景模型纯手动参考入库 |
| [services](src/services/) | OpenAI 兼容接口按需单帧点评 | Phase 2：发送前确认单帧、取消隔离与 API Key 安全存储 |
| [types](src/types/) | `TemplateSpec`、引导状态与 A/B 适配器类型 | Phase 1～2：扩展三模式意图、参考叠加状态与 `IFramingEvaluator` |

### 当前操作（基线 `7453973`）

- **相机**：支持设备可用的 `0.5× / 1× / 2× / 3×` 焦段与 `4:3 / 3:4 / 16:9 / 1:1` 画幅；支持点按对焦、拖动调曝光、长按锁 AE/AF、辅助线显隐切换，辅助层不写入系统相册照片。
- **风景与人像**：风景提供水平线、三分/对称/黄金/引导线、主体点选与焦段建议；人像提供 28 张内置模板、自动推荐、先构图后姿势与裁切提醒（滞回与 `cafe-03` 零关节问题将在 Phase 0 修复）。
- **导入**：从相册选图，合照可点选主角，无人照转为风景参考；也可加载[个人离线模板包](assets/templates/user/README.md)。
- **点评与诊断**：长按顶部入口配置 OpenAI 兼容点评服务，点按发送单帧（Phase 2 补发送前确认）；长按顶部「定格线」可打开采样耗时与丢帧诊断条。

## 本地运行

需要 Node.js 20+。原生相机能力必须使用 Dev Client，不能用 Expo Go。

```bat
cd /d D:\frameline\app
adb devices
npm install
npm run fetch-models
npx expo run:android --device
```

仅改 TypeScript / JavaScript 时，在 `app/` 下运行 `npx expo start --dev-client` 即可热更新；修改 `frameline-vision`、Skia、传感器或相册相关原生依赖需重新编译 Dev Client。

**可选 A/B 对照模型**：可将 `composition_head.onnx` 或配套的 `pose_tower.onnx`、`scene_proj.onnx` 放进 Android 的 `files/frameline-trained/` 或 `Android/data/com.frameline.app/files/frameline-trained/`（或打包至 `app/assets/models/`）。所有来源都缺失时自动回退规则评分与 MobileCLIP 检索。详见[训练说明](../tools/training/README.md)。

类型检查与单元测试：

```bash
npm run typecheck
npm test
```

## Android 连续拍摄压测（Windows）

Phase 3 验收要求在 Android 真机完成 30 分钟连续取景与间歇拍照压测（日常开发可先做 10～15 分钟冒烟），确认预览不冻住、切后台/隐藏辅助后推理立即停止：

1. 连接 USB 调试真机：`adb devices`
2. 原生改动后先重编安装：`cd /d D:\frameline\app && npx expo run:android --device`
3. 启动服务 `npx expo start --dev-client`，打开长按顶部「定格线」显示的诊断条。
4. 另开命令行定期采集内存与温度（建议 0 / 5 / 10 / 15 / 30 分钟）：

```bat
adb shell dumpsys meminfo com.frameline.app
adb shell dumpsys thermalservice
adb shell dumpsys battery
```

记录 `TOTAL PSS` 是否稳定、温升是否触发合理降频、快门响应及 T01～T08 走查结果（见[真机验收清单](../docs/OPTIMIZATION_PLAN.md#mobile-tests)）。

## iOS（EAS Build 云端构建）

Windows 无法本地编译 iOS，通过 Expo EAS Build 云端打预览包并在主力 iPhone 上尽早冒烟验证（Phase 1 起执行，不拖到发布前）：

### 1. 登录并登记测试 iPhone

```bat
cd /d D:\frameline\app
npx eas-cli login
npx eas-cli device:create
```

### 2. 构建并安装预览包

```bat
npx eas-cli build --platform ios --profile preview
```

开发联调包使用 `--profile development`（配合 `npx expo start --dev-client`）；正式包使用 `--profile production`。

### 3. iOS 重点确认事项

- CocoaPods、Nitro Modules 与原生依赖能否顺利云端编译并安装。
- Apple Vision 映射后的 33 点（含近似点标注）与人像/风景引导、参考叠影、干净保存是否正常。
- Phase 1 清理无效 `.task`/`.onnx` 下载后的模型状态提示，以及 Phase 2 对 `onnxruntime-objc`（CoreML EP）双端统一推理的兼容性实测。
