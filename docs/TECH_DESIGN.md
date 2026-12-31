# 定格线 · v1.0 手机端技术架构

> 代码基线为 `7453973`。本文面向单人开发与开源交付，聚焦 v1.0（Phase 0～3）的务实架构落地：修复现有瓶颈、充分利用 VisionCamera v5 + Nitro 能力、统一双端端侧推理栈，并以预训练轻量候选框模型替代 v1.0 阶段的自训路线 D。产品范围见[PRD.md](PRD.md)，交互细节见[MOBILE_INTERACTION.md](MOBILE_INTERACTION.md)，进阶模型自训见[MODEL_TRAINING.md](MODEL_TRAINING.md)。

## 架构演进边界

| 阶段 | 能力与技术交付 |
| --- | --- |
| 当前可复用 | React Native 0.88 + Expo 58 + VisionCamera v5 + Skia、曝光/手势、28 张内置模板、相册导入、Android MediaPipe + ONNX、iOS Apple Vision |
| Phase 0（P0） | 原始偏差滞回、零关节退出、相册权限按需触发及训练分组评估已实现，待双端走查 |
| Phase 1（P0） | 拆出有界保存队列、统一采样器与 VisionCamera v5 内存帧通道、实时姿态切 `pose_landmarker_lite`、三模式与参考叠加状态机（叠影/翻转/倒计时）、清理 iOS 无效下载并完成 EAS 基础冒烟 |
| Phase 2（P0） | 接入预训练轻量候选框构图模型（GAIC/CACNet 导 ONNX）、评估双端统一 ONNX Runtime Mobile（iOS CoreML EP）、遮挡保轨迹、缺模型手动参考导入、点评凭据迁入安全存储 |
| Phase 3（P0） | Android 30 分钟实拍压测、iOS EAS 预览包实机验收、损坏与无网回退演练 |
| v1.5+（P1/P2） | 路线 D 候选框微调/多任务自训、蒸馏、机位动作头、个性化排序（见 [MODEL_TRAINING.md](MODEL_TRAINING.md)） |

## 一、模块职责拆分：分离拍摄、分析与绘制

继续沿用 React Native + TypeScript + Expo Dev Client + VisionCamera v5 + Skia + 原生视觉模块，不重写基础技术栈，重点拆解 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 的耦合：

| 现状入口 | 目标职责与边界 |
| --- | --- |
| [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx)、[previewGesture.ts](../app/src/camera/previewGesture.ts) | 页面只负责装配预览、工具栏与抽屉；独立相机会话管理设备、焦段、权限、对焦曝光和倒计时；相机启动不等待模型 |
| [aspect.ts](../app/src/camera/aspect.ts)、[crop.ts](../app/src/camera/crop.ts)、[media.ts](../app/src/camera/media.ts) | 独立保存服务管理不可变拍摄参数与有界后台队列；只消费相机成片输出，绝不截屏或叠加 Skia 层 |
| [usePortraitVision.ts](../app/src/engine/usePortraitVision.ts)、[useLandscapeGuidance.ts](../app/src/engine/useLandscapeGuidance.ts)、[usePreviewBrightness.ts](../app/src/camera/usePreviewBrightness.ts) | 合并为**统一帧调度器**：一帧只取一次，按各分析器到期时间串行分发，消除三路 `takeSnapshot` 竞争 |
| [nativeVision.ts](../app/src/vision/nativeVision.ts)、[frameline-vision](../app/modules/frameline-vision/) | 原生侧持有像素并完成缩放与推理，JS 只收小型结构化结果和计时；明确上报各能力就绪状态 |
| [portrait.ts](../app/src/engine/portrait.ts)、[portraitFsm.ts](../app/src/engine/portraitFsm.ts)、[landscape.ts](../app/src/engine/landscape.ts) | 纯函数统一裁决一条界面引导状态，处理滞回、水平镜像翻转映射与参考叠影状态 |
| [PortraitOverlay.tsx](../app/src/overlay/PortraitOverlay.tsx)、[LandscapeOverlay.tsx](../app/src/overlay/LandscapeOverlay.tsx) | Skia 纯绘制已裁决的点、线、双层描边轮廓、半透明参考叠影和建议框，不做状态判断 |
| [templatePrefs.ts](../app/src/storage/templatePrefs.ts)、[reviewClient.ts](../app/src/services/reviewClient.ts) | 本地模板、短期会话、模型缓存与主动网络点评彻底隔离；安全存储持有点评凭据 |

```text
设备相机 → 原生预览 ─────────────────────────────────→ 取景底图
  ├─ 快门(+倒计时) → 相机输出 → 释放快门锁 → 后台保存队列 → 裁剪/写相册 → M06
  └─ 统一采样(优先内存帧/回退快照) → 坐标元数据 → 姿态 / 场景 / 构图评分(Phase 2)
触控、传感器、模板库、参考叠影/翻转 ──────────────────→ 会话与引导状态机
                                                      ↓
                                            单一 UI 状态 → Skia(双层描边) + 控件
显式单帧 → 用户确认 → 独立点评请求 → M08
```

<a id="runtime"></a>

## 二、会话状态、三模式与参考叠加

### 2.1 类型边界与旧偏好迁移

保持原模板的 `CaptureMode = 'portrait' | 'landscape'` 不变，保证离线建库脚本与既有模板包完全兼容：

```ts
type CaptureIntent = 'smart' | 'portrait' | 'landscape'
type ResolvedScene = 'portrait' | 'landscape' | 'unknown'
type SupportLevel = 'overlayOnly' | 'framing' | 'framingAndPose'
type SessionKey = { sessionId: string; revision: number }
type Point = { x: number; y: number }

type ReferenceOverlayState = {
  templateId: string
  scene: Exclude<ResolvedScene, 'unknown'>
  support: SupportLevel
  displayMode: 'outline' | 'ghost'
  ghostOpacity: number // 0.1 ~ 0.6，默认 0.28
  flippedHorizontal: boolean
  offset?: Point // 参考轮廓轻量平移微调
  scale?: number // 参考轮廓轻量缩放微调
}

type ShotPlan = {
  id: string
  source: 'auto' | 'manual' | 'reference'
  scene: Exclude<ResolvedScene, 'unknown'>
  support: SupportLevel
  templateId?: string
  flippedHorizontal: boolean
  targetCenter?: Point
  targetHeightRatio?: number
  suggestedZoom?: number
  framing?: 'env' | 'full' | 'half' | 'closeup'
  posture?: 'stand' | 'sit'
}
```

- **偏好迁移**：读取 [persist.ts](../app/src/camera/persist.ts) 原始键 `frameline.captureMode`（不经默认值包装）。已有有效值保留原模式；全新安装默认 `smart`。写入新键确认后再记迁移完成。
- **参考叠加与三模式解耦**：从快门右侧选中参考图后写入 `referenceOverlay` 状态，退出复刻仅清空 `referenceOverlay`，无需复制/恢复整套模式状态快照。
- **镜像翻转统一变换**：当 `flippedHorizontal === true` 时，纯函数统一对参考目标 `cx -> 1 - cx`、33 点模板关键点 `x -> 1 - x`（并交换左右对称关节索引）及叠影绘制做水平镜像，引导文案方向自动一致。
- **主体锁定与遮挡保护**：点选人物先对焦测光再按检测框绑定轨迹 ID。短暂遮挡（默认 ≤ 3 秒）保留原轨迹并暂停动作提示；超时提示「点一下要拍的人」，绝不把路人自动接成原主角。

### 2.2 智能模式分流规则

智能模式只更新内部 `resolvedScene`，不改动底部模式栏选中态：

| 优先级 | 输入证据 | 分流行为 |
| --- | --- | --- |
| 1 | 用户选定 `人像`、`风景`，或处于参考复刻 | 严格服从明确意图；参考图按自身类别与 `support` 级别运行 |
| 2 | 智能模式下点按命中可信人物，或点按静物定落点 | 分别切入人像或风景；点空白仅对焦 |
| 3 | 画面稳定且连续存在单一可信主角（含占比与稳定性滞回） | 切入人像；远景小人物保留点选入口 |
| 4 | 多人相近无主角，或仅有短暂过路者 | 多人提示「点一下要拍的人」；路人穿行不触发模式切换 |
| 5 | 画面稳定、检测正常且持续无可信主角 | 切入风景，提供水平仪、网格及 Phase 2 构图建议 |
| 6 | 剧烈晃动、检测失败或模型未就绪 | 输出 `unknown`，保持安静取景与手动模式可用；检测失败不等于无人 |

### 2.3 事件失效与时序

- **会话与版本号**：冷启动、切前台、重建设备更新 `sessionId`；切画幅、旋转、变焦、切模式、翻转模板、改方案或换主角递增 `revision`。所有异步推理返回时核对 `sessionId` 和 `revision`，过期结果静默丢弃。
- **单调时钟与滞回**：进入/退出计时采用单调时间；缺测帧、晃动帧不累计达标时长，不用 `0` 填充缺失值。

### 2.4 人像引导的现有边界（Phase 0）

[构图与关节测量](../app/src/engine/portrait.ts)保留各项原始偏差。中心、身高占比、头顶留白、水平和关节角分别采用 6% / 14%、12 / 20 个百分点、4 / 8 个百分点、1.2° / 2.6°、22° / 32°。进入时各项不超过较小阈值，退出时任一项超过较大阈值。过暗、人物丢失、裁切等风险单独处理。

[状态机](../app/src/engine/portraitFsm.ts)区分模板可测组和当前可比组。模板无有效关节时，构图稳定后显示「仅参考构图」再淡出。人物仍可定位但关节不可比时进入 `pose_unavailable`，短暂遮挡恢复后重新累计姿势达标时间，持续 1.2 秒则安静结束。不可测不等于姿势匹配，不触发姿势成功震动。

<a id="analyzer"></a>

## 三、统一帧调度、内存帧与双端推理栈

### 3.1 告别重复 JPEG 落盘：VisionCamera v5 内存帧优先

当前 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 通过 `camera.takeSnapshot()` 写临时 JPEG 到磁盘再解码，单帧白白消耗 80～150 ms I/O 与编解码开销。v1.0 Phase 1 优先优化：

1. **统一调度器**：合并亮度、姿态、场景与构图分析，同一时刻最多在途 1 帧，忙时丢弃旧请求，下一次只取最新帧。
2. **内存帧通道（VisionCamera v5 + Nitro）**：
   - 利用项目已安装的 `react-native-vision-camera ^5.2.5` + `react-native-nitro-modules` + `react-native-nitro-image`，在原生侧通过 `useFrameOutput`（配合 Nitro HybridObject）或内存图像对象直接向 `FramelineVision` 传递帧缓冲，原生完成旋正与缩放，**避免临时 JPEG 磁盘读写和 JS 大字节拷贝**。
   - 保留 `takeSnapshot()` 作为可开关回退路径，确保任意机型都能稳定运行。
3. **分任务频率与模型减重**：
   - **Android 实时姿态改用 `pose_landmarker_lite.task`**（5～10 Hz，大幅降低中低端机发热与内存），仅在相册导入单张解析时使用 `pose_landmarker_full.task`（按需加载/释放）。
   - **场景编码（MobileCLIP-S0）**：仅在画面稳定且未锁定时低频运行（0.5～1 Hz）。
   - **预训练构图模型（Phase 2）**：2～4 Hz；达标安静后降频复核，长期隐藏辅助线或切后台立即停推理。
   - **热降载**：当单帧推理 P95 持续超出预算或系统上报发热时，依次停用构图评分 → 降场景检索频率 → 仅留基础水平仪与网格。

### 3.2 统一图像坐标约定

1. 每帧附带原始宽高、旋正角度、有效画幅裁剪区、预览显示尺寸与单调时间戳，建立 `传感器 ↔ 有效画面 ↔ 预览 ↔ 模型输入` 的单一变换函数。
2. 构图模型（GAIC/CACNet）接收**旋正后、等比缩放补边（letterbox）的完整有效画幅**，保留完整边缘信息；MobileCLIP 保留原中心裁剪路径，两者不混用预处理结果。
3. 点击从预览反算到有效画幅（忽略黑边与工具栏），预测建议框先逆补边再映射回预览，最后用实拍边角标定图确认预览与成片视场一致。

### 3.3 Phase 2：预训练候选框构图接口（替代 v1.0 自训路线 D）

v1.0 不从头训练单框回归网络，改为接入**开源预训练轻量候选框评分模型**（优先评估 `GAIC` Grid-Anchor-based Image Cropping 或 `CACNet`，权重约 10～25 MB，已基于 GAICD / CADB 训练好）：

```ts
type Box = [number, number, number, number] // 有效画面归一化 [x1, y1, x2, y2]

type FramingCandidateResult = {
  sessionId: string
  revision: number
  frameId: number
  decision: 'keep' | 'refine' | 'reframe' | 'unknown'
  fullFrameScore?: number
  bestCropBox?: Box
  bestCropScore?: number
  confidence?: number
  reason?: 'lowConfidence' | 'unsupported' | 'invalid' | 'timeout'
}

interface IFramingEvaluator {
  evaluate(request: {
    sessionId: string
    revision: number
    frameId: number
    frameRef: string
    targetAspect: [number, number]
  }): Promise<FramingCandidateResult>
}
```

**为什么候选框评分更适合 v1.0**：
- **零手标启动**：直接加载预训练权重导出 ONNX，即可对当前目标画幅（`3:4`、`4:3`、`16:9`、`1:1`）生成 50～80 个候选框并和整图一起打分。
- **自然推导决策**：
  - 几何规则优先拦住明确切头/切脚/严重遮挡（必要时提示 `reframe` 或向上抬镜）；
  - 其余场景若 `bestCropScore - fullFrameScore <= margin` 则判 `keep`（安静不打扰）；
  - 若存在明显更优候选框且覆盖主体完整，则判 `refine` 并画出 `bestCropBox` 建议区域；
  - 低置信、超时或模型缺失时返回 `unknown`，无感回退几何规则。
- **平滑过渡至 v1.5**：同一 `IFramingEvaluator` 接口在 v1.5/v2.0 可直接替换为微调后的候选框模型或路线 D 多任务模型，上层 UI 与状态机零重写。

## 四、模板存储与安全配置

- **运行期存储**：沿用内置 JSON（[templates.json](../app/assets/templates/templates.json)）、离线个人包 `frameline-user-pack/` 与手机导入目录 `frameline-imported/`；偏好独立持久化。离线建库仍支持 SQLite 交换格式。
- **缺模型导入兜底**：无场景编码器时，导入记录存入手动参考区并标记 `embeddingPending: true`，**严禁写入全零 512 维向量**，不参与自动场景检索，但立即可用于原图叠影与轮廓引导。
- **点评凭据安全存储（Phase 2）**：[reviewConfig.ts](../app/src/services/reviewConfig.ts) 迁移至 `expo-secure-store`（iOS Keychain / Android Keystore）保存 API Key，普通配置仅留端点与模型名，迁移成功后清除旧明文。

<a id="capture"></a>

## 五、快门、保存队列与故障恢复

将现有 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 中覆盖“拍照+裁剪+权检+写相册”的单一 `capturingRef` 拆分为两段：

1. **接收与冻结**：确认相机就绪且保存队列未满（例如上限 6 张），生成 `shotId` 并冻结按下瞬间的画幅、方向与焦段。
2. **极速释放快门锁**：原生拍照在途期间防重入；拿到临时文件（或 VisionCamera v5 内存 `Photo`）后立刻登记持久化待办任务并**释放相机互斥锁**，用户无需等裁剪和写相册即可继续拍下一张。
3. **后台有界保存队列**：串行执行裁剪、编码与写入相册。相册权限按需合并请求一次，被拒后将任务留在待重试状态并给出入口，不每张重复弹窗。
4. **状态确认与崩溃恢复**：任务状态机 `queued → processing → saved | retryable | needsCheck`。仅写入成功才更新已保存；裁剪失败保留原画幅并明确告知；App 重启时扫描未完成任务并清理已确认完成的临时文件（分析帧清理器绝不触碰照片暂存目录）。

## 六、双端平台策略与早期 iOS 验证

**策略：Android 主力跑通，iOS 早期验证防翻车，优先统一双端 ONNX 推理栈。**

| 能力 | Android（主力开发端） | iOS（EAS 云构建 + 主力 iPhone） | 失败回退 |
| --- | --- | --- | --- |
| 实时姿态 | MediaPipe `pose_landmarker_lite.task`（导入用 `full`） | Apple Vision `VNDetectHumanBodyPoseRequest`（标注近似点，只比对共同可见关节） | 仅做构图与原图叠影 |
| 场景检索 | ONNX Runtime（`mobileclip_s0_vision.onnx`） | **Phase 1 清理无效下载**；Phase 2 优先验证 **ONNX Runtime Mobile + CoreML EP** 复用同一 `.onnx`（备选 Apple 官方 Core ML MobileCLIP） | 手选参考，不伪造自动推荐 |
| 构图评分（Phase 2） | ONNX Runtime（GAIC/CACNet `.onnx`） | 优先复用同一 `.onnx`（CoreML EP），避免维护两套导出管线 | 关闭构图框，保留几何规则 |
| 内存帧 | VisionCamera v5 `useFrameOutput` + Nitro | 同套 JS 接口，原生核对像素方向与释放 | 回退统一快照调度 |

- **早期 EAS 冒烟（Phase 1）**：鉴于依赖版本较新（RN 0.88 + Expo 58 + VisionCamera v5），必须在 Phase 1 就跑通一次 `eas build --platform ios --profile preview` 真机安装，尽早暴露 Pod / Nitro / ONNX 链接问题，绝不拖到最后验收。
- **清理 [FramelineVisionModule.swift](../app/modules/frameline-vision/ios/FramelineVisionModule.swift) 遗留问题**：立即移除 iOS 上对 `pose_landmarker_full.task` 的无意义下载，并在模型缺失时准确回报能力状态。
