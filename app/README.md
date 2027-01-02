# 定格线 App · v1.0 开发与验证

React Native（TypeScript）+ Expo Dev Client。日常在 Windows 上通过 USB 连接 Android 真机热调试，iOS 通过 GitHub Actions 打包无签名 `.ipa` 并使用 Windows 端 Sideloadly 自签安装到主力 iPhone 验证。全项目统一遵循[功能现状](../docs/ROADMAP.md#status)、[版本与阶段排期](../docs/ROADMAP.md#roadmap)与[真机验收清单](../docs/ROADMAP.md#release)。

## 模块与调试入口

**v1.0** 以预训练模型、系统能力和规则覆盖核心拍摄流程。**v1.5** 在同一交互下分项替换构图和推荐模型，训练入口见[模型手册](../docs/MODEL_TRAINING.md#upgrade)。[双端基线包](../docs/ROADMAP.md#baseline)和 [Android 1.0.0 测试包](../docs/ROADMAP.md#android-build)分开验收。

| 目录 | 职责与已接入能力 | 验证重点 |
| --- | --- | --- |
| [camera](src/camera/) | 三模式、3s/10s 倒计时、持久暂存与后台队列 | 验证队列满、低空间、权限异常与中断恢复 |
| [vision](src/vision/) 与 [原生模块](modules/frameline-vision/) | 双端按需帧输出，Android 限尺寸 RGBA、MediaPipe Full、TinyCLIP，iOS Apple Vision | Phase 2 验证 Android 内存帧，同机对比 Lite / Full。Phase 3.5 验证 iOS TinyCLIP-8M INT8（构图采用几何规则） |
| [engine](src/engine/) | 双端统一采样调度、智能分流、镜像、人像两步引导与风景规则 | 实测 3～5 Hz、发热和切换稳定性 |
| [overlay](src/overlay/) | 三层底栏、参考叠影、轮廓常驻、双层描边与最近拍摄 | 验证单手操作、强光下的可见性与保存提示 |
| [storage](src/storage/) 与 [import](src/import/) | 模板包、相册导入与[去定位副本](../docs/ARCHITECTURE.md#reference-copy) | 验收仅本次使用、纯叠影、逐张确认、删除与补算 |
| [types](src/types/) | 三模式意图、参考状态、模板和 A/B 适配器类型 | Phase 5 统一校验与回退，构图接口留作 v1.5 路线 D 扩展 |

### 核心操作

- **相机**：支持设备可用的 `0.5× / 1× / 2× / 3×` 焦段与 `4:3 / 3:4 / 16:9 / 1:1` 画幅；支持点按对焦、拖动调曝光、长按请求设备支持的 AE / AF 锁定、辅助线显隐切换，辅助层不写入系统相册照片。
- **风景与人像**：风景提供水平线、三分/对称/黄金/引导线、主体点选与焦段建议；人像提供 [48 套漫画和透明线稿](../docs/ILLUSTRATIONS.md)、自动推荐、先构图后姿势与裁切提醒，无可比关节时提示「仅参考构图」。
- **导入**：从相册选图，合照可点选主角，无人照转为风景参考；也可加载[个人离线模板包](assets/templates/user/README.md)。
- **智能模式**点人物锁定主角，点空白仅对焦。要指定静物落点，先切到风景模式。
- **最近拍摄**可重试或放弃。遇到「待核对」先检查系统相册，缺少画幅记录时仅恢复原图。
- **诊断**从顶栏更多进入设置，打开「性能压测浮层」。

## 本地运行

Android 开启开发者选项和 USB 调试后，用数据线连接 Windows，确认 `adb devices` 显示设备在线。建议使用 Node.js 22.13 以上的 22.x 版本。新增 Worklets 原生依赖后，两端均需重建开发包。原生相机热调试使用 Dev Client，不能用 Expo Go。

```bat
cd /d D:\frameline\app
adb devices
npm install
npm run fetch-models
npx expo run:android --device
```

仅改 TypeScript / JavaScript 时，在 `app/` 下运行 `npx expo start --dev-client` 即可热更新；修改 `frameline-vision`、Skia、传感器或相册相关原生依赖需重新编译 Dev Client。

**仅 Debug 可选的 A/B 对照模型**：可将 `composition_head.onnx` 或配套的 `pose_tower.onnx`、`scene_proj.onnx` 放进 Android 的 `files/frameline-trained/` 或 `Android/data/com.frameline.app/files/frameline-trained/`（或打包至 `app/assets/models/`）。所有来源都缺失时自动回退规则评分与 TinyCLIP 检索。详见[训练说明](../tools/training/README.md)。

类型检查与单元测试：

```bash
npm run typecheck
npm test
```

<a id="android-apk"></a>
## Android 本地和云端打包

### 首次准备

使用 Node.js 22.13+（22.x）、Python 3.10+（命令为 `python`）、JDK 17。设置 `JAVA_HOME`、`ANDROID_HOME`，将 Java、Android SDK 的 `platform-tools` 和 `cmdline-tools/latest/bin` 加入 PATH。用 Android Studio SDK Manager 或以下命令安装组件并接受许可。项目通过 Expo 生成 Gradle Wrapper，无需全局安装 Gradle。

```powershell
sdkmanager "platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "ndk;27.1.12297006" "cmake;3.31.6"
Set-Location D:\frameline\app
npm ci
npm run build:apk
```

### 日常命令

在 `app/` 下执行。打包无需手机，交付文件统一位于仓库根目录的 `dist/android/`，每个包附同名 `.sha256` 文件。目录和模型权重均不提交 Git。

| 命令 | 产物和用途 |
| --- | --- |
| `npm run build:apk` | `FrameLine-Release.apk`，内置 JS，脱离 Metro 运行 |
| `npm run build:apk:clean` | 先执行 Gradle clean，再构建同名 Release APK。保留原生工程与模型缓存 |
| `npm run build:apk:debug` | `FrameLine-Debug.apk`，用于连接 Metro 热调试 |
| `npm run install:apk` | 校验已有 Release APK 和摘要，再通过 `adb install -r` 覆盖安装。请只连接一台已授权设备 |
| `npm run build:aab` | `FrameLine-Release.aab`，用于检查 Android App Bundle，不能直接用 adb 安装 |
| `npm run android` | 保留原有 Dev Client 编译、选机和调试流程 |

默认只编译 `arm64-v8a`。Release 是构建模式，当前 Expo 工程使用调试证书签名，限内部测试。正式发布需单独配置受保护的签名密钥。已有安装与新包签名不同时，覆盖安装会失败。请保留原签名重打包，避免直接卸载导致本地参考丢失。

### 模型、打包和校验

1. [下载脚本](scripts/fetch-models.mjs)按[模型清单](scripts/android-models.json)检查 `assets/models/`。姿态使用 `pose_landmarker_full.task`，场景检索使用 `tinyclip_8m_vision_int8.onnx`。缓存缺失或校验不符时从 Google 和 Hugging Face 下载。网络受限时可手动放入同一版本文件，重跑命令。任一模型校验失败都会停止打包。
2. [构建脚本](scripts/build_android.py)运行 Android Expo Prebuild（保留已有原生工程），[配置插件](plugins/withFramelineModels.js)同步模型，再校验原生资源并调用 Gradle。可选 A/B 模型只复制到 Debug 专用资源目录。Release 对 APK 和 AAB 内的模型目录做清单校验，额外权重会使打包失败。v1.0 基础包仅包含姿态与场景模型，不使用预训练构图模型。
3. 生成后检查压缩包、清单、DEX、ARM64 推理库、Release JS 和包内两个模型的 SHA-256。为防止 R8 误删原生推理依赖，检查 DEX 是否保留 ONNX 的 `TensorInfo`、`OnnxTensor`、`NodeInfo` 类型描述符。APK 额外检查签名、应用标识 `com.frameline.app` 和调试标记。通过后才替换对应交付文件。构建失败时目录中可能仍有上一次的包，请核对命令结果。

### GitHub Actions

将[工作流](../.github/workflows/android-apk.yml)合入默认分支后，进入 **Actions → Build Android APK → Run workflow**，选择分支和 Release（默认）或 Debug。工作流在 Ubuntu 上安装工具链，运行 `npm ci`、类型检查、应用和打包脚本单测，复用上表的 APK 命令。命中模型缓存后仍校验哈希。无需上传模型、签名密钥或连接真机。

成功后从 Artifacts 下载 `FrameLine-android-Release-apk` 或 `FrameLine-android-Debug-apk`，解压至 `dist/android/`。产物保留 14 天。打包阶段失败时查看工作流输出和可用的 `android-build-logs-*`（保留 5 天）。以下命令从仓库根目录校验 Release。

```powershell
$file = 'dist/android/FrameLine-Release.apk'
$expected = ((Get-Content "$file.sha256" -Raw) -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 $file).Hash -ne $expected) { throw 'APK 校验失败，请重新下载' }
```

真机验收时关闭 Metro 并断网冷启动，确认相机预览、姿态关键点、场景检索和拍照保存都正常。记录 APK 摘要、设备和系统版本，再做以下压测。

<a id="guide-checks"></a>
## 手机取景与拍摄验证

<a id="phase2-smoke"></a>

<a id="diagnostic-build"></a>

### Android 诊断构建

在 `app/` 下运行 PowerShell。普通构建保留两份基础权重。诊断包增加 [Lite v1](scripts/android-diagnostics.json)，仍使用 Release 优化、测试签名和 arm64-v8a，仅供测试。启动默认 G 组、Full、IMAGE，诊断配置只对本次启动有效。

```powershell
$env:FRAMELINE_DIAGNOSTICS = '1'
try { npm.cmd run build:apk } finally { Remove-Item Env:FRAMELINE_DIAGNOSTICS }
```

在「更多 → 性能压测浮层」选 A～G。先用 A 确认拍摄与保存，再依次试 C、E、G。E 组可分别切换 full、lite、full-video、lite-video。关闭浮层恢复默认。出现退出或明显过热时停止长测。预览回调耗时从相机页挂载算起，可能包含权限弹窗时间。它与分析 P95、预览 FPS 分开记录。

「更多」可以重试分析、清理模型缓存、补算待处理的私人参考。清空私人参考需另行确认。难例默认关闭，只在主动点选问题时保存不含图片和定位的本地记录，最多 50 条，可逐条删除或手动分享。

### Android 智能模式首轮复测

1. 使用 [Android 1.0.0 测试包](../docs/ROADMAP.md#android-build)，记下 APK 摘要、机型和系统。冷启动智能模式，确认能直接取景、移动、拍照并在相册看到照片。先观察原来的问题是否还会出现。
2. 静置平放对桌面，再切风景。两种模式都不应反复提示立起，也不应把平放判成水平锁定。竖起对远景后缓慢倾斜，检查水平仪能否恢复。
3. 让单人进入再离开，检查人物位置、引导和空镜切换。在同一场景切到“隐藏”对照流畅度，再恢复辅助。若稳定，可打开设置中的“性能压测浮层”，记录采样、有效姿态和分析 P95。切到后台再返回，确认能重新取景和保存。

Android 若在智能取景时卡顿或退出，请先转到[Phase 2.1 采集与分组诊断](../docs/ROADMAP.md#p21)。记录机型、系统、构建号、平放或竖握、首帧和退出时间，不要求在故障包上反复做长测。工作区的水平反馈与暂停改动要用新包复验。

### Phase 1 取景辅助回归

复查旧包用[Phase 1 基线记录](../docs/ROADMAP.md#baseline)核对构建号和摘要。[Phase 2 复测记录](../docs/ROADMAP.md#android-build)分别记录云端 APK、未签名 IPA 和本地诊断 APK。后续 APK 和 IPA 分别核对各自的原包摘要，iOS 自签后另记安装结果。使用 Release APK 或自签后的 IPA 断网启动，将辅助等级设为「显示」。下表是取景专项速查，完整验收还包括权限、保存恢复、参考与性能。

| 操作 | 预期 |
| --- | --- |
| 人像模式手选街拍模板，让人物进出画面 | 站位只出现四个圆角短线，头顶没有重复横线。先显示淡轮廓，构图稳定后再进入姿势阶段 |
| 同时改变两侧肘部角度，再调整黄圈标出的部位 | 每次只有一个白点和一个黄圈，距离够大才出现弧形箭头。关节位置重合时根据口令调整角度。遮住关节、快速扫动时不应残留错误箭头 |
| 姿势达标、跳过姿势、翻转模板、切换原图叠影 | 达标后上次调整且仍可测的关节出现薄荷绿勾并淡出。跳过或不可测时不报姿势成功。翻转后的目标圈与轮廓一致，叠影模式不叠加关节和水平仪 |
| 人像构图及风景模式下左右倾斜约 8°，再回正并稳持 | 两侧白线固定，金色中线向相反方向转动。回正合拢后人像淡出，风景在构图仍未完成时保留弱提示。平放、快速晃动时隐藏。检查震动开关与倒计时 |
| 切换横竖屏和四种画幅，在亮墙、树叶、夜景前取景 | 对比轮廓清晰度与虚线间距。点按对焦、长按 👁、调淡、隐藏和拍照均可用，系统相册照片无辅助层 |

反馈时请附机型、系统版本、画幅、模板和发生问题的拍摄阶段。若提供录屏，请选用可分享的测试画面。

## Android 连续拍摄压测（Windows）

[Phase 2.7](../docs/ROADMAP.md#p27)先做双端 15 分钟实测。Phase 6 使用最终 Android Release 做 30 分钟连续取景与间歇拍照，确认预览流畅、隐藏或后台停发分析、恢复时无过期结果。以下 Dev Client 命令仅用于开发定位。正式验收使用上方 Release 安装包，断开 Metro，按同一流程记录。

1. 连接 USB 调试真机：`adb devices`
2. 原生改动后先重编安装：`cd /d D:\frameline\app && npx expo run:android --device`
3. 启动服务 `npx expo start --dev-client`，在设置中开启「性能压测浮层」。
4. 另开命令行定期采集内存与温度（建议 0 / 5 / 10 / 15 / 30 分钟）：

```bat
adb shell dumpsys meminfo com.frameline.app
adb shell dumpsys thermalservice
adb shell dumpsys battery
```

记录进程 TOTAL PSS、热状态、快门反馈、相册对账和降级恢复。电池温度仅作辅助记录。处理 Hz、有效姿态 Hz 与预览 FPS 分开记录。新包显示最近最多 60 个任务的分析 P95，截图无法推算整段实测或输入响应 P95。按[报告表](../docs/ROADMAP.md#report)登记，再复测 [T01～T08](../docs/ROADMAP.md#mobile-tests)。

<a id="ios-ipa"></a>

## iOS 真机打包与自签

`3ccfc7f` 的历史 IPA 仅用于 Apple Vision 和缺模型降级对照。从 Build 3 起，在 macOS 执行 `node scripts/fetch-models.mjs --ios` 后再进行 iOS Prebuild、`pod install` 与归档，工作流已包含这些步骤。

### 1. GitHub Actions 生成未签名 IPA

1. 将 [工作流](../.github/workflows/ios-ipa.yml)、应用完整源码、测试、插件、`scripts/verify_ipa.py` 和 npm 锁文件一并纳入版本控制。首次手动触发要求工作流已在默认分支。操作方式见 [GitHub 手册](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)。
2. 在 **Actions → Build Unsigned iOS IPA → Run workflow** 选择待测提交所在分支和 `Release`。Release 内置 JS，可脱离 Metro 启动。Debug 用于连接开发服务器，不计入离线验收。
   在 Mac 手动构建时，还需从 `app/` 执行 `python3 -B scripts/prepare_ios_runtime.py` 后再安装 Pods。[官方 Pod 下载服务故障](https://github.com/microsoft/onnxruntime/issues/34408)期间，脚本使用同版本微软 NuGet 的 XCFramework 和固定提交的 Objective-C 源码，校验 NuGet 与 Pod 规格摘要。此二进制与原 Pod 归档来自不同构建。
3. 使用 `macos-26`、Xcode 26.6、Node 22 和 iOS 16.4 以上真机。[Expo SDK 58](https://docs.expo.dev/versions/latest/) 要求 Xcode 26.4 或以上。若镜像更新导致指定路径失效，对照 [Runner 清单](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-Readme.md)更新 DEVELOPER_DIR。
4. 工作流依次执行 npm ci、类型检查、单测、Expo Prebuild、Pods 安装与真机 Archive。使用应用同名 Scheme，不需要上传 Apple ID、证书或描述文件。无需下载 Android 模型。产物检查覆盖 ARM64、iPhoneOS、权限、应用标识、ZIP 完整性及 Release 的 main.jsbundle。
5. 从 Artifacts 下载 `FrameLine-ios-Release-unsigned-ipa`，将外层 ZIP 中的 IPA 原件与校验文件解压到仓库根目录下的 `dist/ios/`。在仓库根目录打开 PowerShell，签名前执行以下命令。

```powershell
$file = 'dist/ios/FrameLine-unsigned-Release.ipa'
$expected = ((Get-Content -Raw "$file.sha256") -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 $file).Hash -ne $expected) { throw 'IPA 校验失败，请重新下载' }
```

若构建失败，先看失败步骤首个错误，再下载可用的 `ios-build-logs-*`。检查 Podfile.lock 中的 FramelineVision、VisionCameraWorklets，核对应用 Scheme 和 JS 打包日志。归档产物保留 14 天，故障日志保留 5 天。

### 2. Windows 本地自签

1. 按 [Sideloadly 官方说明](https://sideloadly.io/)安装 Windows 桌面版 iTunes、iCloud 和 Sideloadly。首次通过 USB 连接并在 iPhone 上信任电脑。
2. 将校验后的 IPA 拖进 Sideloadly，确认设备，使用自己的 Apple 账号在本机完成签名与验证。首次可启用自动 Bundle ID，记录最终标识。后续覆盖安装保持相同账号和标识，验收时检查应用数据是否延续。
3. 按设备提示开启「设置 → 隐私与安全性 → 开发者模式」，重启并确认，在「通用 → VPN 与设备管理」中按需信任开发者。
4. 免费签名通常有效 7 天。需要自动续签时，在 Sideloadly 启用刷新服务并选择应用，确保后台服务运行、设备可连接。Wi-Fi 续签先完成 USB 配对，确保同一网络及 Bonjour 可用。此流程用于个人设备测试。

### 3. Phase 1 真机验收

| 操作 | 通过条件 |
| --- | --- |
| 退出 Metro，断网冷启动 Release | 可授权、预览、对焦、拍摄和保存。检查内置模板与 Skia 辅助线 |
| 打开性能压测浮层，在空镜、单人、多人间切换 | 压测浮层每约 2 秒刷新采样频率，已处理帧数持续增加。有连续新样本与姿态结果，移动人物时轮廓与点选对齐。识别失败不切到风景 |
| 横竖屏和四画幅切换，后台恢复，连续开关参考库 | 无旧帧回填、卡住或相机持续报错，快门可用。若降级到普通拍照，实时分析仍记未通过 |
| 无场景模型时导入私人参考 | Apple Vision 正常时可手选、叠影、重启恢复和删除。待编码条目不进入自动推荐 |

记录提交号、设备、iOS 版本、IPA 哈希、有效帧频、延迟、温升和异常日志。详细分工见[Phase 1 计划](../docs/ROADMAP.md#stage-1)。 Phase 2 复查新帧、资源释放和恢复，Phase 6 换用正式候选包重复走查。

### Build 6 内置模板

街头、户外、咖啡馆、夜景各 12 套。选图时查看彩色漫画，拍摄时按等比居中的线稿对齐。切到叠影后可切换黑白线、调透明度或按住查看漫画。私人参考沿用本机副本。新图使用独立 ID，旧图的收藏和屏蔽不会套用到新姿势。

### Build 5 场景模型迁移

- TinyCLIP-8M INT8 只使用视觉子图，8,957,217 字节。双端 Release 检查权重和许可。切换后必须重建原生包，旧 Dev Client 只提供姿态能力。
- 无版本和旧版本的私人向量不参与自动推荐。原有图片、手选与叠影保留。可在“更多”中选择“补算私人参考的场景特征”，只在本机处理，中止后可继续。外部导入包请用新版建库工具重新生成。
- 使用旧向量训练的调试头与新空间不兼容，需重新训练、配套导出。

### Build 4 开发验证

- 在“更多”打开性能压测浮层。A～G 组按原方案逐项测试。导出时由系统分享面板发送 JSON。每次最多保留 240 条内存记录，关闭或清空即丢弃，进行中的任务不会回填旧记录。
- 每条记录给出相对时间、测试组、配置、压力、降级级别和任务状态。取帧、预处理、推理及总耗时单位为 ms。总耗时包含调度开销。Android 亮度直采计入取帧，回退转换另计。按组和任务统计成功样本的 P50/P95，失败、过期、取消、未返回分别计数。这里的频率不代表预览 FPS。
- 两个 GitHub 工作流都可选 `verify_only`，只验证构建，不上传安装包。普通测试包默认行为保留。执行前阅读[第三方许可](../THIRD_PARTY_NOTICES.md)。正式分发审计使用 `python -B scripts/release_audit.py --distribution`。
- G01 在干净的同一提交构建本地 Android Release。下载同一 SHA 的 Actions 产物 `FrameLine-android-G01`，解压到仓库的 `dist/cloud`。在 app 下运行 `python -B scripts/compare_apk.py ../dist/android/FrameLine-Release.apk --output ../dist/local.json --compare ../dist/cloud/g01.json`。检查版本、ABI、签名证书、JS、模型及整包 SHA-256。不同构建机使用不同调试证书，包摘要可不同。JS 差异须单独核查。

<a id="model-release"></a>

## v1.0 双端模型验包（P0，原生 IPA 待验证）

[Android 验包](scripts/build_android.py)检查双模型和推理库。[IPA 校验](scripts/verify_ipa.py)检查应用结构、平台、权限、离线 JS 和唯一的场景模型。Release 缺少、重复、损坏或夹带未批准权重时停止上传。Debug 可测试缺模型降级。

1. **构建前**　锁定[场景模型版本](../docs/MODEL_TRAINING.md#tinyclip)和转换产物摘要。构建机从已获授权、可追溯的来源获取资源，校验后再执行 Prebuild。正式候选包缺场景权重就失败，单独保留能模拟故障的测试构建。
2. **资源入包**　[准备脚本](scripts/fetch-models.mjs)按[共享清单](scripts/android-models.json)验证 ONNX，将副本放进 `modules/frameline-vision/ios/Resources/`。本地 Pod 将其复制到应用主包，[Expo 插件](plugins/withFramelineModels.js)配置模块化头文件，Apple Vision 继续负责姿态。
3. **归档检查**　对照平台清单检查 APK 和 IPA 内实际资源、摘要与所需运行库。编译资源按产物文件清单验完整性，另记来源摘要。v1.0 仅打包已验收的姿态与场景模型。测试缺文件、错散列、错误版本和未批准权重时应拒绝产物上传。
4. **真机验证**　先核对原包 SHA-256，iOS 再本地自签。断网新装、清缓存重启，实测准备、编码、Top-3、导入与补算；测试包单独演练损坏与恢复。按[发布清单](../docs/ROADMAP.md#mobile-tests)记录 T04～T08，附构建号、设备、模型清单与耗时。
