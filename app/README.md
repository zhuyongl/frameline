# 定格线 App · v1.0 开发与验证

React Native（TypeScript）+ Expo Dev Client。日常在 Windows 上通过 USB 连接 Android 真机热调试，iOS 通过 GitHub Actions 打包无签名 `.ipa` 并使用 Windows 端 Sideloadly 自签安装到主力 iPhone 验证。全项目统一遵循[功能现状](../docs/OPTIMIZATION_PLAN.md#status)、[四阶段排期](../docs/OPTIMIZATION_PLAN.md#roadmap)与[真机验收清单](../docs/OPTIMIZATION_PLAN.md#release)。

## 当前实现与待办

| 目录 | 当前实现（Phase 1 待验收） | v1.0 剩余工作 |
| --- | --- | --- |
| [camera](src/camera/) | 三模式、3s/10s 倒计时、持久暂存与后台队列 | 验证队列满、低空间、权限异常与中断恢复 |
| [vision](src/vision/) 与 [原生模块](modules/frameline-vision/) | Android MediaPipe + MobileCLIP，iOS Apple Vision | 同机对比 lite / full，GitHub Actions + Sideloadly 冒烟。Phase 2 按平台验证 CACNet / GAIC |
| [engine](src/engine/) | 双端统一采样调度、智能分流、镜像、人像两步引导与风景规则 | 实测 3～5 Hz、发热和切换稳定性 |
| [overlay](src/overlay/) | 三层底栏、参考叠影、轮廓常驻、双层描边与最近拍摄 | 验证单手操作、强光下的可见性与保存提示 |
| [storage](src/storage/) 与 [import](src/import/) | 模板包、相册导入与[去定位副本](../docs/TECH_DESIGN.md#reference-copy) | Phase 1 验证缺场景模型手动入库，Phase 2 补齐模板景别和向量补算 |
| [types](src/types/) | 三模式意图、参考状态、模板和 A/B 适配器类型 | Phase 2 扩展构图评估接口 |

### 当前操作（Phase 1）

- **相机**：支持设备可用的 `0.5× / 1× / 2× / 3×` 焦段与 `4:3 / 3:4 / 16:9 / 1:1` 画幅；支持点按对焦、拖动调曝光、长按锁 AE/AF、辅助线显隐切换，辅助层不写入系统相册照片。
- **风景与人像**：风景提供水平线、三分/对称/黄金/引导线、主体点选与焦段建议；人像提供 28 张内置模板、自动推荐、先构图后姿势与裁切提醒，无可比关节时提示「仅参考构图」。
- **导入**：从相册选图，合照可点选主角，无人照转为风景参考；也可加载[个人离线模板包](assets/templates/user/README.md)。
- **智能模式**点人物锁定主角，点空白仅对焦。要指定静物落点，先切到风景模式。
- **最近拍摄**可重试或放弃。遇到「待核对」先检查系统相册，缺少画幅记录时仅恢复原图。
- **诊断**从顶栏更多进入设置，打开「性能压测浮层」。

## 本地运行

建议使用 Node.js 22.13 以上的 22.x 版本。新增 Worklets 原生依赖后，两端均需重建开发包。原生相机能力必须使用 Dev Client，不能用 Expo Go。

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
3. 启动服务 `npx expo start --dev-client`，在设置中开启「性能压测浮层」。
4. 另开命令行定期采集内存与温度（建议 0 / 5 / 10 / 15 / 30 分钟）：

```bat
adb shell dumpsys meminfo com.frameline.app
adb shell dumpsys thermalservice
adb shell dumpsys battery
```

记录 `TOTAL PSS` 是否稳定、温升是否触发合理降频、快门响应及 T01～T08 走查结果（见[真机验收清单](../docs/OPTIMIZATION_PLAN.md#mobile-tests)）。

<a id="ios-ipa"></a>

## iOS 真机打包与自签

### 1. GitHub Actions 生成未签名 IPA

1. 将 [工作流](../.github/workflows/ios-ipa.yml)、应用完整源码、测试、插件、`scripts/verify_ipa.py` 和 npm 锁文件一并纳入版本控制。首次手动触发要求工作流已在默认分支。操作方式见 [GitHub 手册](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)。
2. 在 **Actions → Build Unsigned iOS IPA → Run workflow** 选择待测提交所在分支和 `Release`。Release 内置 JS，可脱离 Metro 启动。Debug 用于连接开发服务器，不计入离线验收。
3. 使用 `macos-26`、Xcode 26.6、Node 22 和 iOS 16.4 以上真机。[Expo SDK 58](https://docs.expo.dev/versions/latest/) 要求 Xcode 26.4 或以上。若镜像更新导致指定路径失效，对照 [Runner 清单](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-Readme.md)更新 DEVELOPER_DIR。
4. 工作流依次执行 npm ci、类型检查、单测、Expo Prebuild、Pods 安装与真机 Archive。使用应用同名 Scheme，不需要上传 Apple ID、证书或描述文件。无需下载 Android 模型。产物检查覆盖 ARM64、iPhoneOS、权限、应用标识、ZIP 完整性及 Release 的 main.jsbundle。
5. 从 Artifacts 下载 `FrameLine-ios-Release-unsigned-ipa` 并解压外层 ZIP。保留 IPA 文件本身及同目录校验文件，在 PowerShell 中执行以下命令。

```powershell
$file = 'FrameLine-unsigned-Release.ipa'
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

记录提交号、设备、iOS 版本、IPA 哈希、有效帧频、延迟、温升和异常日志。详细分工见[Phase 1 计划](../docs/OPTIMIZATION_PLAN.md#stage-1)。
