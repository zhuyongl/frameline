# 定格线 App

React Native（TypeScript）+ Expo Dev Client 移动端工程。日常在 Windows 上通过 USB 连接 Android 真机热调试；iOS 使用 Expo EAS Build 云端打包。

完整产品与技术方案见仓库根目录 [README](../README.md) 与 [docs/](../docs/)。

## 模块划分

与 [docs/TECH_DESIGN.md](../docs/TECH_DESIGN.md) 的五层架构对应：

| 目录 | 职责 | 里程碑 |
| :--- | :--- | :--- |
| `src/camera/` | VisionCamera v5 预览、对焦、曝光、焦段、抽帧 | M1 |
| `src/vision/` | MediaPipe / ONNX Runtime 推理，以及 `ICompositionScorer` / `IPoseRetriever` | M2–M3，v1.5 热替换 |
| `src/engine/` | `IDLE → STEP1_FRAMING → STEP2_POSE → CLEAN_CAPTURE` 状态机与滞回 | M2–M3 |
| `src/overlay/` | Skia 水平线、构图虚线、柔滑人形轮廓与方向箭头 | M2–M3 |
| `src/storage/` | SQLite 模板库、512d 向量与内置资源加载 | M3 |
| `src/services/` | P1 OpenAI 兼容协议按需深度点评 | M4 |
| `src/types/` | `TemplateSpec`、`GuidanceStep`、`GuidanceState` 等共享类型 | 即日起可供 M1 引用 |

## 本地运行

需要 Node.js 20+。原生相机能力必须使用 Dev Client，不能用 Expo Go。

M1 已接入 VisionCamera v5：实时预览、0.5x / 1x / 2x / 3x 焦段、点按对焦、对焦框旁滑动调曝光、长按锁定 AE/AF、横竖屏布局，以及把干净原图保存到系统相册。

M2 在「风景」模式加入 60Hz 水平虚线、点按锁定主体 / 纯大风光分流、三分 / 对称 / 黄金 / 引导四种构图，以及达标变绿、轻震、滞回淡出。辅助线只画在预览层，不会写入原图。「人像」模式不显示这些风景引导。

M3 在「人像」模式加入 28 个内置模板、按场景手动挑选、拍摄中智能推荐并锁定、左上角参考小图，以及先构图后姿势的两步虚线引导。自动推荐模式下，场景明显变化并持续约 1.5 秒后会重新匹配；手动选定的模板不会被自动覆盖，点「自动推荐」可回到自动模式。姿势识别使用 MediaPipe Pose Landmarker，场景匹配使用 MobileCLIP-S0。模型权重不入库：可先执行 `npm run fetch-models` 预下载，或在首次进入人像模式时由 App 下载并缓存到本地。

```bash
npm install
npx expo run:android --device
npx expo start --dev-client
```

Windows 上请先打开手机的开发者选项和 USB 调试，用 `adb devices` 确认设备在线。首次安装或原生依赖变更后需要重新执行 `npx expo run:android --device`。

M2 新增了 `expo-sensors`、`expo-haptics` 和 `@shopify/react-native-skia`，属于原生依赖。如果手机上已经装过 M1 Dev Client，需要重新执行 `npm install` 和 `npx expo run:android --device`，不能只靠 JS 热更新。

M3 新增本地原生模块 `frameline-vision`（MediaPipe + ONNX Runtime 预编译 AAR）。从 M2 升级时必须重新执行：

```bat
cd /d D:\frameline\app
npm install
npm run fetch-models
npx expo run:android --device
```

`fetch-models` 会把 `pose_landmarker_full.task` 与 `mobileclip_s0_vision.onnx` 下载到 `assets/models/`，这两个文件不会提交到 Git。若跳过这一步，首次进入「人像」模式时 App 会尝试联网下载并缓存；下载失败时仍可手动选模板拍照，取景框只显示短中文状态，不会弹出原生堆栈。

类型检查与构图 / 滞回单测：

```bash
npm run typecheck
npm test
```

## iOS

```bash
npx eas-cli login
npx eas-cli build --platform ios --profile development
```

安装开发包后，用 `npx expo start --dev-client` 连接同一局域网或隧道。
