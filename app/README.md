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
| `src/services/` | P1 OpenAI 兼容协议按需深度点评 | v1 |
| `src/types/` | `TemplateSpec`、`GuidanceStep`、`GuidanceState` 等共享类型 | 即日起可供 M1 引用 |

## 本地运行

需要 Node.js 20+。原生相机能力必须使用 Dev Client，不能用 Expo Go。

M1 已接入 VisionCamera v5：实时预览、0.5x / 1x / 2x / 3x 焦段、4:3 / 3:4 / 16:9 / 1:1 画幅、点按对焦、对焦框旁滑动调曝光、长按锁定 AE/AF、横竖屏布局，以及把干净原图保存到系统相册。辅助层可在「显示 / 调淡 / 隐藏」之间切换；先点按出现对焦框后，长按空白处可临时纯取景，长按对焦框附近仍锁定 AE/AF。

M2 在「风景」模式加入 60Hz 水平虚线、点按锁定主体 / 纯大风光分流、三分 / 对称 / 黄金 / 引导四种构图，以及达标变绿、轻震、滞回淡出。角落有轻量构图得分；大场面或主体景别不合适时会给一句焦段建议。辅助线只画在预览层，不会写入原图。「人像」模式不显示这些风景引导。

M3 在「人像」模式加入 28 个内置模板、按场景手动挑选、拍摄中智能推荐并锁定、左上角参考小图，以及先构图后姿势的两步虚线引导。自动推荐模式下，场景明显变化并持续约 1.5 秒后会重新匹配；手动选定的模板不会被自动覆盖，点「自动推荐」可回到自动模式。姿势识别使用 MediaPipe Pose Landmarker，场景匹配使用 MobileCLIP-S0。模型权重不入库：可先执行 `npm run fetch-models` 预下载，或在首次进入人像模式时由 App 下载并缓存到本地。模板页可按来源 / 场景 / 景别筛选，并收藏或屏蔽模板。膝盖、脚踝被裁到或头顶留白过少时，会给出一句大白话提醒。

v1 还支持按需「深度点评」：点顶部「点评」会上传当前单帧，长按「点评」可填写 OpenAI 兼容接口的地址、密钥和模型。未配置密钥时只提示一句中文，不会上传。个人离线模板包可用 `python tools/sync_user_pack.py` 打进 App，或放到手机文档目录 `frameline-user-pack/`。这不是 v1.5 的 App 内相册导入。

M4 针对连续拍摄做了发热与内存收敛：同一时刻只处理一帧，抽帧临时文件用完即删，切后台 / 隐藏辅助 / 切到「风景」时立即停掉人像推理和对应传感器。延迟升高时会自动拉长采样间隔，延迟回落后再恢复。长按顶部「定格线」可打开默认关闭的压测诊断条，查看姿势 / 场景耗时、当前采样间隔和丢帧数。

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

v1.5 增加了相册导入，以及可选的自训练 ONNX 加载。导入需要相册读取权限。合照会让你点选要提取的人；没有人的照片会存成风景参考。模板仍可筛选、收藏和屏蔽。

如果要把 Colab 导出的 `composition_head.onnx` / `pose_tower.onnx` / `scene_proj.onnx` 装进手机，放到应用私有目录 `files/frameline-trained/` 或外部目录 `Android/data/com.frameline.app/files/frameline-trained/`，然后重新进入人像 / 风景模式或重启 App。也可以放到 `app/assets/models/` 后重新编译 Dev Client。不要把文件放到 `frameline-models/`，那是 App 的工作副本。替换或删掉你放入的文件后，再次进入模式就会跟上；没有这些文件时，构图得分和姿势推荐仍走 v1。

这次改了 `frameline-vision` 原生模块，并新增 `expo-image-picker`。从 v1 升级时必须重新编译安装 Dev Client：

```bat
cd /d D:\frameline\app
git pull
npm install
npm run fetch-models
npx expo run:android --device
```

`fetch-models` 会把 `pose_landmarker_full.task` 与 `mobileclip_s0_vision.onnx` 下载到 `assets/models/`，这两个文件不会提交到 Git。若跳过这一步，首次进入「人像」模式时 App 会尝试联网下载并缓存；下载失败时仍可手动选模板拍照，取景框只显示短中文状态，不会弹出原生堆栈。

类型检查与构图 / 滞回 / 采样单测：

```bash
npm run typecheck
npm test
```

## Android 连续拍摄压测（Windows）

目标：人像模式连续取景 10~15 分钟，预览不冻住，手机不明显烫手卡顿。切后台、点「隐藏辅助」、切到「风景」后，人像推理应马上停住。

1. 用 USB 连接已安装本版本 Dev Client 的 Android 真机，确认在线：

```bat
adb devices
```

2. 如刚改过原生代码，先重新安装：

```bat
cd /d D:\frameline\app
npx expo run:android --device
```

3. 启动开发服务后，在手机上打开「人像」模式，长按顶部「定格线」打开压测诊断条。正常情况下姿势耗时大约几十毫秒，采样间隔会在延迟升高时变大。

```bat
npx expo start --dev-client
```

4. 连续拍摄 10~15 分钟，期间可穿插拍照、隐藏辅助、切风景、切后台再回来。另开一个命令行窗口记录内存和温度：

```bat
adb shell dumpsys meminfo com.frameline.app
adb shell dumpsys thermalservice
adb shell dumpsys battery
```

建议开始、第 5 分钟、第 10 分钟、第 15 分钟各记一次。`meminfo` 里的 `TOTAL PSS` 不应持续攀升；`thermalservice` / `battery` 温度可以升高，但不应出现明显降频卡死或预览停住。压测结束后再执行一次：

```bat
adb shell dumpsys meminfo com.frameline.app
```

若只改了 TypeScript、没有改 `modules/frameline-vision` 或其它原生依赖，已安装的 M4 Dev Client 可以只跑 `npx expo start --dev-client`。本次 M4 含原生变更，必须重新执行 `npx expo run:android --device`。

## iOS

Windows 无法本地编译 iOS，需要 Apple Developer 账号，并通过 EAS Build 云端打包。当前仓库的 iOS 姿态识别走 Apple Vision，输出与模板一致的 33 点归一化坐标。场景向量优先加载 Core ML 版 MobileCLIP；若安装包里没有该模型，会降级为手动选模板，保证工程能干净通过 CocoaPods / EAS，而不会去拉已经失效的 ONNX Runtime iOS Pod 下载地址。

本 Linux 开发环境没有 Xcode，因此不能在这里完成 iOS 编译或真机安装。请在 Windows 上提交 EAS 云构建，再用生成的安装包验证。

### 1. 登录并注册 iPhone

```bat
cd /d D:\frameline\app
npx eas-cli login
npx eas-cli device:create
```

按提示用 iPhone 打开注册链接，把这台设备加入 Ad Hoc 名单。`preview` 配置走内部发行（Ad Hoc），只有登记过的设备能安装。

### 2. 打可直接装到 iPhone 的预览包

这是 Windows 上把 App 装进主力 iPhone 的推荐路径，不需要开发服务：

```bat
npx eas-cli build --platform ios --profile preview
```

构建完成后，用 iPhone 打开 Expo 提供的安装链接即可。若提示未登记设备，先重新执行 `npx eas-cli device:create`。

### 3. 开发包与模拟器

真机开发包（需要电脑跑 Metro）：

```bat
npx eas-cli build --platform ios --profile development
```

安装后用 `npx expo start --dev-client` 连接同一局域网或隧道。

如果以后在 macOS 上调试模拟器：

```bat
npx eas-cli build --platform ios --profile development-simulator
```

正式上架包使用 `--profile production`。`eas.json` 里 `development` / `preview` 的 Android 产物是 APK，`production` 为 AAB。

### 4. iOS 仍需真机确认的事项

- EAS 云构建能否完成 CocoaPods 安装与签名。
- iPhone 上 Apple Vision 是否稳定给出 33 点，两步人像引导是否可用。
- 没有 Core ML 场景模型时，手动选模板、构图引导和干净原图保存是否正常。
- 切后台、隐藏辅助、切到风景后，诊断条是否显示识别已暂停。
