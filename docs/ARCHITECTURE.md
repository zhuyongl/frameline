# 定格线技术架构设计

<a id="system-overview"></a>

## 系统整体架构图

相机同时提供预览、分析帧和拍照输出。沿中间一路看引导如何产生，沿右侧看照片如何保存。辅助线只画在取景界面上，按快门无需等待模型。

```mermaid
flowchart TD
    Camera["原生相机会话 · VisionCamera"]
    Camera --> Preview["实时预览<br/>持续显示相机画面"]
    Camera --> Frames["按需取帧<br/>裁剪到可见画幅"]
    Camera --> Photo["拍照输出<br/>快门或倒计时触发"]
    Frames --> Vision["端侧分析<br/>亮度、姿态、场景特征"]
    Vision --> Engine["引导决策<br/>选主角、调构图、提示姿势"]
    Context["触控与传感器<br/>模板库与私人参考"] --> Engine
    Engine --> Overlay["辅助层<br/>轮廓、水平仪、叠影和口令"]
    Preview --> Screen(["取景界面"])
    Overlay --> Screen
    Photo --> Queue["持久保存队列<br/>暂存原图与任务索引"]
    Queue --> Save["按画幅裁剪并写入相册"]
    Save --> Album[("系统相册<br/>仅保存成片")]
    Save -.->|写入结果| Recent["最近拍摄<br/>查看、重试或核对"]
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class Camera,Preview,Screen focus
    classDef sub fill:#f0eaff,stroke:#8863bc,color:#523588
    class Frames,Vision,Engine,Overlay sub
    classDef ok fill:#d9f5ea,stroke:#18826c,color:#105347
    class Photo,Queue,Save,Album ok
    classDef check fill:#fff2cf,stroke:#b97915,color:#68440b
    class Recent check
```

[技术栈](#tech-stack) · [多线程协作](#threading) · [双端模型部署](#model-deployment) · [数据存储](#storage-map)

本文说明相机、实时分析、取景引导和本地存储的实现。基线修复前提交为 `5d14bfb`。产品体验见[产品需求](PRD.md)，各阶段进度、构建和实测证据见[需求清单](ROADMAP.md#roadmap)。

[模块](#modules) · [会话](#runtime) · [分流图](#route-graph) · [当前帧源](#frame-pipeline) · [Android 时序图](#android-timing) · [实时分析目标](#pipeline) · [构图接口](#analyzer) · [参考存储](#storage) · [保存恢复图](#save-flow) · [换模](#model-contracts) · [平台差异](#platforms)

## 架构演进边界

| 阶段 | 能力与技术交付 |
| --- | --- |
| 当前可复用 | React Native 0.88 + Expo 58 + VisionCamera v5 + Skia、曝光/手势、[48 套内置漫画与透明线稿](ILLUSTRATIONS.md)、相册导入、Android MediaPipe + ONNX、iOS Apple Vision |
| Phase 0～1 | 已有权限、持久保存、统一调度、参考副本和双端构建。基线 Android 取预览快照，Phase 2 工作区已改为内存帧，iOS 帧输出仍有 JPEG 中转 |
| [Phase 2 实时重构](ROADMAP.md#stage-2) | P0 分离预览、分析和辅助绘制，Android 内存帧，双端分级降载与量化实测。iOS 直接像素缓冲为 P1 |
| Phase 3～4 | 主体跟踪、模板、导入和补算已有实现。Build 5 双端使用 TinyCLIP-8M INT8（ONNX Runtime 1.24.3）。Build 4 已冻结 `IFramingEvaluator`，四画幅规则构图待实拍（已取消 CACNet / GAIC） |
| Phase 5～6 | 校验替换接口和回滚，双端离线、持续取景、保存对账及开源发布 |
| v1.5 · Phase 7～12 | 训练构图与推荐模型，导出后按任务、平台、场景逐项替换，姿态仍复用成熟实现 |

<a id="modules"></a>

## 一、模块职责与目录

<a id="tech-stack"></a>

### 技术栈架构图

从上往下看每项能力由谁提供。相机和视觉推理都依赖原生模块，开发时使用 Expo Dev Client。离线建库和模型训练工具在电脑或云端单独运行。

```mermaid
flowchart TD
    App["定格线 App<br/>React Native 0.88 · Expo SDK 58"]
    App --> TS["TypeScript<br/>相机会话、引导规则与任务调度"]
    TS --> View["界面与绘制"]
    TS --> Capture["取景与拍照"]
    TS --> Model["视觉推理"]
    TS --> Local["本地数据"]
    View --> Draw["React Native 控件<br/>Skia 绘制轮廓与辅助线"]
    Capture --> VC["VisionCamera 5<br/>预览、照片、分析输出"]
    VC --> Work["Worklets 处理帧回调<br/>Nitro Image 裁剪与缩放"]
    Model --> Bridge["Expo 本地模块<br/>FramelineVision"]
    Bridge --> Android["Kotlin · Android<br/>MediaPipe 与 ONNX Runtime"]
    Bridge --> Apple["Swift · iOS<br/>Vision 与 ONNX Runtime"]
    Local --> Store["AsyncStorage 存偏好<br/>Expo FileSystem 管文件"]
    Local --> Album["ImageManipulator 裁剪<br/>MediaLibrary 写相册"]
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class App,TS focus
    classDef sub fill:#f0eaff,stroke:#8863bc,color:#523588
    class Bridge,Android,Apple sub
    classDef ok fill:#d9f5ea,stroke:#18826c,color:#105347
    class Store,Album ok
    classDef check fill:#fff2cf,stroke:#b97915,color:#68440b
    class View,Capture,Model,Local check
```

依赖版本见 [app/package.json](../app/package.json)。双端通过 [FramelineVision](../app/modules/frameline-vision/) 暴露统一的原生接口，具体能力见[双端模型部署图](#model-deployment)。

### 源码目录与职责边界

```text
frameline/
├── app/                     # React Native (TypeScript) + Expo Dev Client 移动端
│   ├── modules/frameline-vision/  # Expo 本地视觉模块（Kotlin / Swift）
│   └── src/
│       ├── camera/          # VisionCamera v5 控制层（对焦 / 曝光 / 焦段 / 拍摄保存）
│       ├── vision/          # MediaPipe / Apple Vision / ONNX Runtime 端侧推理与抽象接口
│       ├── engine/          # 两步引导状态机、构图规则与滞回防闪烁
│       ├── overlay/         # React Native Skia 双层描边轮廓、参考叠影与方向箭头
│       ├── import/          # 系统选图、参考副本与导入索引
│       ├── storage/         # 本地模板包、偏好与内置资源加载
│       └── types/           # TemplateSpec、GuidanceState、分析与检索接口
├── tools/                   # Python 离线建库与训练实验脚本
│   ├── raw_photos/          # 个人样片或公开素材（原图不入库）
│   ├── output/              # 生成的 SQLite / JSON 模板包
│   ├── training/            # A/B 对照脚本与 Colab 笔记本（v1.5 扩展自研构图与推荐模型）
│   ├── build_templates.py
│   └── requirements.txt
├── scripts/                 # 根目录维护脚本（如 Phase 1 验收表生成）
└── docs/                    # 产品需求、架构设计、开发验收、模型手册及 assets/ 附件（dist/ 与 data/ 为本地忽略目录，见 README）
```

沿用 React Native、TypeScript、Expo Dev Client、VisionCamera v5、Skia 和原生视觉模块，重点拆解 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 的耦合。

| 现状入口 | 目标职责与边界 |
| --- | --- |
| [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx)、[previewGesture.ts](../app/src/camera/previewGesture.ts) | 页面只负责装配预览、工具栏与抽屉；独立相机会话管理设备、焦段、权限、对焦曝光和倒计时；相机启动不等待模型 |
| [aspect.ts](../app/src/camera/aspect.ts)、[crop.ts](../app/src/camera/crop.ts)、[media.ts](../app/src/camera/media.ts) | 独立保存服务管理不可变拍摄参数与有界后台队列；只消费相机成片输出，绝不截屏或叠加 Skia 层 |
| [useUnifiedVision.ts](../app/src/engine/useUnifiedVision.ts)、[frameScheduler.ts](../app/src/vision/frameScheduler.ts) | 双端统一调度器每轮最多请求一张图，按各分析器到期时间串行分发 |
| [nativeVision.ts](../app/src/vision/nativeVision.ts)、[frameline-vision](../app/modules/frameline-vision/) | 原生侧持有像素并完成缩放与推理，JS 只收小型结构化结果和计时；明确上报各能力就绪状态 |
| [portrait.ts](../app/src/engine/portrait.ts)、[portraitFsm.ts](../app/src/engine/portraitFsm.ts)、[landscape.ts](../app/src/engine/landscape.ts) | 纯函数统一裁决一条界面引导状态，处理滞回、水平镜像翻转映射与参考叠影状态 |
| [PortraitOverlay.tsx](../app/src/overlay/PortraitOverlay.tsx)、[LandscapeOverlay.tsx](../app/src/overlay/LandscapeOverlay.tsx) | Skia 绘制轮廓、角标、关节箭头与风景网格。共用三段式水平仪和淡出动画。原图叠影由 GhostOverlay 单独显示 |
| [templatePrefs.ts](../app/src/storage/templatePrefs.ts) | 本地模板、短期会话与模型缓存独立存储，全流程离线不发起照片上传 |

<a id="runtime"></a>

## 二、会话状态、三模式与参考叠加

### 2.1 类型边界与旧偏好迁移

模板类别 `CaptureMode` 仍为 `portrait | landscape`，`smart` 只用于用户拍摄意图。下列拍摄意图、场景和参考状态与 [template.ts](../app/src/types/template.ts) 一致。

```ts
type CaptureIntent = 'smart' | 'portrait' | 'landscape'
type ResolvedScene = 'portrait' | 'landscape' | 'unknown'
type SupportLevel = 'overlayOnly' | 'framing' | 'framingAndPose'

type ReferenceOverlayState = {
  templateId: string
  scene: Exclude<ResolvedScene, 'unknown'>
  support: SupportLevel
  displayMode: 'outline' | 'ghost'
  ghostOpacity: number // 微调范围 0.10～0.60，预设 0.15 / 0.28（默认）/ 0.45 / 0.60
  flippedHorizontal: boolean
  offsetX: number
  offsetY: number
  scale: number
}
```

下列 `SessionKey` 和 `ShotPlan` 为目标接口草案。当前 [CameraScreen](../app/src/camera/CameraScreen.tsx) 将模式、画幅、方向、焦段、参考、模板、镜像和点选位置序列化为字符串 `revision`，由[统一调度器](../app/src/engine/useUnifiedVision.ts)在依赖变化时取消旧轮次的回写。

```ts
type SessionKey = { sessionId: string; revision: number }
type Point = { x: number; y: number }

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

- **偏好迁移**　[persist.ts](../app/src/camera/persist.ts) 调用 [intentMigration.ts](../app/src/camera/intentMigration.ts) 优先读取 `frameline.captureIntent`，无有效新值时再读旧键 `frameline.captureMode`（不经默认值包装）。已有有效值保留原模式；全新安装默认 `smart`。写入新键确认后再记迁移完成。
- **参考与模式**　选图时保留当前模式，按参考类别显示。人像默认轮廓，可切换为叠影。风景仅用叠影。切入与参考类别冲突的手动模式会清除参考，切到智能或同类模式仍保留。退出参考时清除主体锁和手选模板，按当前模式重新判断。
- **模板与人物分开管理**　[模板锁定逻辑](../app/src/vision/templateLock.ts)在状态不变时复用上次结果，避免每 80 毫秒都触发取景页更新。自动推荐的候选在连续 3 秒没有主体时可重新匹配。手选参考在人物离开后仍保留，缺少当前关节数据时停止动作提示。
- **叠影微调**　[GhostOverlay](../app/src/overlay/GhostOverlay.tsx) 以 `contain` 居中显示。初始偏移为零、缩放为 1。拖动更新 `offsetX` 和 `offsetY`，横向限制在 ±220、纵向限制在 ±260 个布局单位。按钮每次调整 0.1 倍，范围为 0.5～2 倍。按住对比时显示完全不透明的参考图，松开恢复原档位。
- **镜像翻转统一变换**：当 `flippedHorizontal === true` 时，纯函数统一对参考目标 `cx -> 1 - cx`、33 点模板关键点 `x -> 1 - x`（并交换左右对称关节索引）及叠影绘制做水平镜像，引导文案方向自动一致。
- **主体锁定与遮挡保护（Phase 3 目标）**：点选人物先对焦测光再按检测框绑定轨迹 ID。短暂遮挡（默认 ≤ 3 秒）保留原轨迹并暂停动作提示；超时提示「点一下要拍的人」，绝不把路人自动接成原主角。

<a id="smart-route"></a>

### 2.2 智能模式分流规则

<a id="route-graph"></a>

#### 智能模式什么时候切换？

已有参考、手动模式或点选结果时，按下表前三项优先处理。图中只画剩下的自动判断。转换时长从第一张符合条件的新帧开始计算。

```mermaid
flowchart TD
    Frame{"画面稳定且姿态结果有效？"}
    Frame -->|否| Unknown["回到未确定<br/>清空候选计时"]
    Frame -->|是| People{"有效人数"}
    People -->|无人| Empty["连续空镜<br/>初次 800 ms<br/>从人像切换 1800 ms"]
    People -->|一人| Height{"身高占画面至少 12%？"}
    People -->|多人| Pick["保持当前场景<br/>提示点选主角"]
    Height -->|否| Small["保持当前场景<br/>不累计空镜时间"]
    Height -->|是| One["连续单人<br/>初次 500 ms<br/>从风景切换 1500 ms"]
    Empty -->|满足时长| Land(["风景"])
    One -->|满足时长| Portrait(["人像"])
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class People focus
    classDef check fill:#fff2cf,stroke:#b97915,color:#68440b
    class Frame,Height check
    classDef ok fill:#d9f5ea,stroke:#18826c,color:#105347
    class Land,Portrait ok
    classDef stop fill:#ffe8e5,stroke:#bd5647,color:#862e29
    class Unknown stop
```

[分流状态机](../app/src/engine/smartRoute.ts)按表中顺序处理，命中后不再检查后续行。自动判断只更新内部 `resolvedScene`，保留模式栏选中态。人物高度占比取自[有效人物观测](../app/src/engine/portrait.ts)。

| 顺序 | 输入条件 | 当前行为 |
| --- | --- | --- |
| 1 | 存在参考 | 使用参考类别，纯叠影暂停实时分析 |
| 2 | 手动人像或风景 | 固定为相应模式。指定静物落点使用手动风景 |
| 3 | 智能模式下已点选主角 | 优先使用点选结果。点空白仅对焦 |
| 4 | 晃动、检测失败、未就绪或样本过期 | 自动判断回到 `unknown`，清空候选计时，保留拍照 |
| 5 | 有两人或更多有效人物 | 保留当前场景，清除候选计时，标记需要点选 |
| 6 | 单人且高度占比 ≥12% | 从未知进入人像需连续 500 ms，从风景转人像需 1500 ms |
| 7 | 检测成功且有效人数为零 | 从未知进入风景需连续 800 ms，从人像转风景需 1800 ms |
| 8 | 单人但高度占比 <12% | 保留当前场景，清空候选计时，可点选主角，不累计空镜时间 |

智能分流只用成功的姿态采样时间推进滞回。检测成功且无人时可累计空镜时间，检测异常、尚无有效样本或样本达到 1.5 秒未刷新时清空自动判断。手动意图、参考和显式选点优先。

### 2.3 事件失效与时序（Phase 2 待补全）

- **会话与版本号**：冷启动、切前台、重建设备更新 `sessionId`；切画幅、旋转、变焦、切模式、翻转模板、改方案或换主角递增 `revision`。所有异步推理返回时核对 `sessionId` 和 `revision`，过期结果静默丢弃。
- **单调时钟与滞回**：进入/退出计时采用单调时间；缺测帧、晃动帧不累计达标时长，不用 `0` 填充缺失值。

### 2.4 人像引导的现有边界（Phase 0）

[构图与关节测量](../app/src/engine/portrait.ts)保留各项原始偏差。中心、身高占比、头顶留白、水平和关节角分别采用 6% / 14%、12 / 20 个百分点、4 / 8 个百分点、1.2° / 2.6°、22° / 32°。进入时各项不超过较小阈值，退出时任一项超过较大阈值。过暗、人物丢失、裁切等风险单独处理。

[状态机](../app/src/engine/portraitFsm.ts)区分模板可测组和当前可比组。模板无有效关节时，构图稳定后显示「仅参考构图」再淡出。人物仍可定位但关节不可比时进入 `pose_unavailable`，短暂遮挡恢复后重新累计姿势达标时间，持续 1.2 秒则安静结束。不可测不等于姿势匹配，不触发姿势成功震动。

### 2.5 Phase 1 · 单关节姿势引导与三段式水平仪

- **关节选择**　[姿势评估](../app/src/engine/portrait.ts)继续计算 8 组关节中所有可测项。原始最大角度偏差决定达标与退出。仅在超过 22° 的候选中选一个显示，上次焦点仍可测且目标未变时给予 5° 排序优先量，减少近似误差导致的跳动。首帧和换目标直接定位，同一目标的白点按上次 35%、本次 65% 平滑。显示排序和平滑都不参与达标计算。
- **单一反馈**　白点、黄圈、箭头和口令来自同一关节。位置接近但角度有偏差时可提示弯曲或伸直。关节不可测、快速晃动或智能模式多人待选择时不画旧箭头。稳定通过并且上次关节仍可测时才在该处显示确认勾。
- **坐标与画幅**　[绘制几何](../app/src/overlay/geometry.ts)在预览坐标中裁定四角与箭头。模板关键点已由引擎翻转，SVG 原路径只在绘制前镜像一次。先将归一化路径投影到取景宽高，再以 1.6 dp 线宽、4.5 / 6 dp 虚实间隔描边，避免按宽高非等比缩放笔画。箭头终点避开目标圈，屏幕距离小于 32 dp 时省略弧线。
- **水平反馈**　[水平状态](../app/src/engine/level.ts)复用原有重力读数（工作区通过 [useHorizonFeed](../app/src/camera/useHorizon.ts) 与 [useSharedLevel](../app/src/engine/useSharedLevel.ts) 局部订阅，避免高频传感微动触发整页重渲染），无新增传感器订阅。[水平仪](../app/src/overlay/GuidePrimitives.tsx)只旋转中央短线，方向为负滚转角。可靠读数进入 ±1.2° 后合拢，并带 1.8° `settling` 退出滞回以防临界闪烁，持续 500 ms 后锁定。锁定后保持安静，达到退出阈值 2.6° 或当前构图明确要求旋转时恢复提示。安静取景仍遵循原有 600 ms 重引导规则。手机平放、晃动、过暗和人像姿势阶段隐藏水平仪。
- **触觉与渲染**　明显倾斜后首次校平允许轻震。构图同时达标时复用原状态机的轻震，避免同一帧重复触发。读取用户震动开关，倒计时暂停判断。取景层只处理显示，原图叠影、拍照裁剪、保存队列和模型推理独立运行。

## 三、统一帧调度、内存帧与双端推理栈

<a id="threading"></a>

### 多线程协作架构图

一次分析与一次拍照可以交错进行。图中按执行职责分列，原生模块与保存队列代表异步任务，实际工作线程由运行时调度。

```mermaid
sequenceDiagram
    participant UI as 取景界面
    participant JS as JS 调度
    participant Cam as 相机与帧回调
    participant AI as 原生推理
    participant Q as 保存队列
    Cam-->>UI: 原生预览持续更新
    JS->>Cam: 仅空闲时请求一帧
    Cam-->>JS: 交回图像副本，释放原帧
    JS->>AI: 异步提交到期的分析任务
    par 推理尚未返回时按快门
        UI->>JS: 拍照请求
        JS->>Cam: 检查通过后触发拍照
        Cam-->>JS: 返回独立照片
        JS->>Q: 暂存照片并提交索引
        Q-->>JS: 交接成功
        JS-->>UI: 允许继续拍摄
        Q->>Q: 串行裁剪、写入相册
        Q-->>JS: 更新保存状态
    and 分析任务完成
        AI-->>JS: 返回检测结果
        JS->>JS: 校验当前会话与帧龄
        JS-->>UI: 仅用有效结果刷新引导
    end
```

- **取帧**　[帧回调](../app/src/vision/useLiveFrame.ts)在 VisionCamera 分析线程的 Worklet 上运行。未请求的帧直接释放。需要时通过 `scheduleOnRN` 将独立图像交回 JS，原始帧在回调结束时释放。
- **推理**　[JS 调度器](../app/src/engine/useUnifiedVision.ts)按需取一帧，场景加载和编码共用独立单任务队列。等待场景结果时仍可请求下一帧姿态并处理快门。姿态与场景分帧调度，慢场景任务对下一帧的影响仍需[同机测量](ROADMAP.md#p23)。
- **保存**　[相机页](../app/src/camera/CameraScreen.tsx)先暂存照片，再等待[队列](../app/src/camera/captureQueueCore.ts)提交索引。交接成功后可继续拍摄，后续裁剪和相册写入按序执行。

<a id="frame-pipeline"></a>

### 3.1 双端帧源与统一调度（Phase 2 工作区）

[相机页面](../app/src/camera/CameraScreen.tsx)挂载独立的 Photo Output。分析层通过 [useUnifiedVision](../app/src/engine/useUnifiedVision.ts) 串行请求新画面，亮度、姿态、场景和构图评分按到期时间共享图像。普通快门不依赖模型就绪。

| 环节 | Android | iOS |
| --- | --- | --- |
| 取帧 | [共享 Frame Output](../app/src/vision/useLiveFrame.ts)，目标 VGA 4:3、YUV、物理旋正、按需消费 | 共享单次请求机制，按可见画幅裁剪 |
| 处理 | [实时分析](../app/src/vision/liveAnalysis.ts)输出限尺寸 RGBA，经 Uint8Array 传给 Kotlin 的 `analyzeRgba`，同一 Bitmap 供场景和姿态使用，亮度复用像素 | 亮度使用缩小图，Apple Vision 和可选场景编码沿用文件接口 |
| 失败处理 | 相机启动前非瞬时错误移除分析输出后尝试普通拍照。取帧失败退避，旧结果失效 | 同样保留普通拍照回退 |

<a id="android-timing"></a>

#### 一帧在 Android 上怎样完成分析？

当前智能模式的正常路径。相机启动回调与首帧可见时间要分开测量。图中 350 ms 是调度延迟，实际耗时仍需真机测量。

```mermaid
sequenceDiagram
    participant Cam as 相机
    participant JS as 调度器
    participant Native as 原生推理
    participant UI as 取景界面
    Cam->>UI: 预览独立更新，快门可用
    Cam->>JS: 相机报告启动
    Note over JS: 延迟约 350 ms
    JS->>Native: 按需准备本地姿态模型
    Native-->>JS: 返回就绪状态
    JS->>Cam: 请求一张新帧
    Cam-->>JS: 返回独立图像，释放原始帧
    JS->>Native: 传入长边最多 480 px 的 RGBA
    Native-->>JS: 姿态结果或成功空镜
    alt 会话仍有效且帧龄小于 1.5 秒
        JS->>UI: 更新分流与引导
    else 过期或切换会话
        JS-->>JS: 丢弃结果
    end
    opt 后续需要自动推荐
        JS->>Native: 按需加载场景模型
    end
```

- [调度器](../app/src/engine/useUnifiedVision.ts)在相机启动回调后延迟启动。模型加载与状态查询分离，按需求准备本地资源，停止引擎时释放。弹窗等短暂停止采样时保留已加载模型。
- 未请求帧直接释放。请求帧转换为独立图像，再对可见区域裁剪、缩放。长边不超过 480 px 的推理图仍需经过 JS 和原生复制，Android 仅测亮度时在相机线程读取 Y 平面 16 × 16 个点，考虑行跨度、旋转和视频范围，不支持时回退到 96 × 128。相册导入仍可走文件接口。
- 同一时刻最多一个取帧请求与一个独立场景任务。取消时废弃结果，原生调用结束后再释放槽位。画幅、焦段或目标变化后丢弃过期回写。姿态和场景结果从请求帧开始计时，耗时达到 1.5 秒时丢弃。两类推理分帧执行。首轮同时到期时优先姿态，之后若场景推理已超过调度周期，仍让下一次已到期的姿态先执行。实测与剩余工作见[本轮进度](ROADMAP.md#android-progress)。

**iOS 帧生命周期**

1. 调度器通过[单帧请求](../app/src/vision/frameRequest.ts)发布编号，同时最多等待一张图。相机线程未收到请求时直接释放帧。每个原始 Frame 在 finally 中释放一次。
2. 收到请求时，同步用 HybridFrameConverter 渲染独立的 Nitro Image，交给 RN 线程。原始 Frame 不跨线程。请求超时为 1.2 秒，取消或过期的图像副本立即释放。可见区域按预览 cover 裁剪，核对横竖屏方向和边缘人物位置。
3. 亮度采用缩小图。需要姿态或场景时写一张临时 JPEG，沿用 Swift 文件接口。Apple Vision 关键点映射到 33 点，近似点不能视为独立测量。分析结束清理临时文件、释放图像副本。将来评估直接处理像素缓冲。
4. `prepareRealtime` 与 `prepareScene` 按需分别准备 Apple Vision 和场景编码。Build 5 使用主包 `tinyclip_8m_vision_int8.onnx`，创建会话前校验 SHA-256。检查输入输出名，运行全零 FP32 张量，校验 512 维归一化向量三个分量后才启用。模型失效时保留手选和系统姿态。
5. 真机目标为每秒 3～5 个有效新样本，记录采集、转换、JPEG、推理耗时与跳帧。对比切画幅、开关辅助、后台恢复后的内存和温升。Android `lite` 与 `full` 姿态对照见 [Phase 2.5](ROADMAP.md#p25)，单图导入可保留 `full`。

<a id="pipeline"></a>

### 从当前实现到目标管线

下图描述预期的线程与数据边界。当前 Android 已使用独立帧输出，仍将限尺寸的像素传给 JS，再交给 Kotlin。原生直接消费 YUV、按任务独立发布和热状态分级降载仍需完善。

```mermaid
flowchart TD
    C[相机会话] --> P[原生预览]
    C --> S[Photo Output]
    S --> Q[照片暂存与保存队列]
    C --> F[低分辨率 Frame Output]
    F --> T{当前有请求且空闲}
    T -->|否| R[立即释放]
    T -->|是| B[提取亮度与有效画面]
    B --> W[原生工作线程]
    W --> V[姿态或场景结果]
    V --> G{会话与时间有效}
    G -->|是| UI[更新局部辅助层]
    G -->|否| X[丢弃结果]
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    classDef done fill:#d9f5ea,stroke:#18826c,color:#105347
    classDef decision fill:#fff2cf,stroke:#b97915,color:#68440b
    class C,F,W focus
    class P,Q,UI done
    class T,G decision
```

按[分组诊断](ROADMAP.md#p21)验证旧包快照、当前内存帧和后续原生直读的成本。

| 位置 | 现状与改造 | 关键不变量 |
| --- | --- | --- |
| [帧源](../app/src/vision/useFrameSource.ts) / [实时实现](../app/src/vision/useLiveFrame.ts) | 入口 `useFrameSource.ts` / `.ios.ts` 均转发自 `useLiveFrame.ts`。Android 已从预览快照改为独立分析输出，复用 iOS 单次请求语义；原生层按需消费 YUV 待补 | 最多一个任务在途，忙时立即归还帧，跨线程明确所有权 |
| [视觉模块](../app/modules/frameline-vision/) | Android 增加原生内存输入。相册导入保留文件输入。分别记录转换、推理与释放 | 正常实时路径不落 JPEG，JS 不搬运全图，超时不重复释放 |
| [统一分析](../app/src/engine/useUnifiedVision.ts) | 将当前的就绪和任务条件拆开。先查消费者再提特征，姿态不用等场景编码返回 | 按任务独立核对会话、版本、帧号与采样年龄。即使缺模型也能拍照 |
| [倾角](../app/src/camera/useHorizon.ts)与[取景层](../app/src/overlay/GuidePrimitives.tsx) | 工作区已使用局部订阅，下一步测相机页重渲染和输出绑定次数 | 倾角微动不重配相机，平放时不把无效读数当作水平 |
| [智能分流](../app/src/engine/smartRoute.ts) | 保留稳定观测窗口，超时进入明确降级，恢复后只接收新帧 | 区分分析失败与成功空镜，降级不改变手选意图 |

目标时序、停发和退避见[任务边界](#isolation)和[调度策略](#scheduling)。验证重点为同一帧的多任务复用、模型加载与切后台竞争、切画幅时旧结果晚到，以及用户按快门时推理仍在执行的情况。

<a id="native-frames"></a>

#### 分析帧的所有权与设备兼容

1. **流配置**　保留原生 Preview 和 Photo Output。分析流优先试 YUV、VGA 级分辨率、忙时丢帧，实测设备实际协商到的尺寸、帧率和视场。先验证三路输出共存，不改变成片分辨率来换分析速度。切换焦段、旋转和画幅后复核。
2. **消费协议**　调度器按需签发一个请求，帧回调只取到期的新帧。原生工作线程最多一个分析任务在途，不排图像队列。未被选中的帧马上归还。需要跨线程时只交接有明确所有权的引用或一次受控的缓冲区复制。禁止将完整图像跨 JS 桥传递。
3. **资源生命周期**　回调持有的原始帧在 finally 中归还一次。若推理持有独立数据，推理结束或取消后才回收。超时使结果失效，不能提前回收仍在读的缓冲区或将仍在执行的任务标成空闲。切后台先停发请求，再排空、取消并释放会话。加活跃数、峰值、重复释放和未归还计数。
4. **预处理**　能读 Y 平面时直接分区抽样亮度，核对行跨度、像素跨度及亮度范围。按需旋正、裁剪、缩放和颜色转换，复用同帧统计。MediaPipe 与 TinyCLIP 可共享原始有效区域，各自按输入协议预处理。先测带一次复制的安全实现，再决定是否继续消除复制。
5. **映射**　保留传感器尺寸、旋转、有效裁剪、缩放和镜像信息。按[统一坐标约定](#coordinates)做正反变换。四画幅 × 横竖屏 × 可用焦段，用边角标记、左右手及点击点比对预览和成片。参考图翻转不改变真实传感器坐标。
6. **切换**　先让新旧路径在不同测试轮次分析同一组固定样本，再单独启用新路径。Android 正常实时链路不再调用 `takeSnapshot()`、写临时 JPEG 或重新解码。保留相册导入的文件接口。必要时只在诊断包保留旧路径，不同时跑两套推理。
7. **不支持的设备**　分析流绑定失败先降分析分辨率或简化输出，限制重建次数。仍失败则移除分析流，优先恢复普通拍照、手选参考和可用的传感器辅助。不能循环重建相机或暗中恢复高频截图。基础拍摄回退成功与实时识别验收分开记。

<a id="isolation"></a>

#### 线程职责与过期结果

| 责任方 | 保留的职责 | 不能阻塞的操作 |
| --- | --- | --- |
| 相机会话 | 授权、首帧、方向、曝光、原生拍照和持久化交接 | 首帧、对焦、快门都不等模型完成。保留队列满、低空间及相机未就绪保护 |
| 分析工作线程 | 取帧、图像转换、模型调用、结果校验、释放 | 不在主线程编码，不持有相机会话锁等待推理 |
| 引导决策 | 智能分流、主体锁、滞回、口令优先级 | 姿态结果就绪即可发布，场景检索延迟不拖住姿态或快门 |
| 辅助绘制 | 传感器驱动水平线局部更新，模板几何按输入变化缓存 | 相机页仅订阅语义变化，禁止每个传感器读数都重建整页或相机输出 |

**最小结果字段**　`sessionId / revision / frameId / capturedAt / task / modelVersion / status / payload`。时间使用单调时钟，原生与 JS 时基无法直接比较时在同一侧算耗时并传差值。重建相机或恢复前台换会话，画幅、焦段、方向、主体、模式、参考、模型发生变化递增版本。按任务分别记录最后已提交帧号。

- 返回时校验会话、版本、任务仍启用、帧号递增和最大年龄。旧结果不能覆盖新结果，也不能清掉当前的主体锁。
- 明确区分成功有目标、成功空镜、未就绪、失败、取消和过期。只有可信的新观测推进模式切换或达标计时。暂停时冻结或清除引导，不补发旧口令和震动。
- 高速倾角只驱动局部绘制。统计相机页、引导层和水平仪的提交次数及相机会话重建次数。静置时重复相同状态不得引起整页持续刷新。
- 保留[保存队列](#capture)的独立故障边界。分析暂停或重建不得取消已交接照片、释放正在使用的照片文件或重试写入结果未知的任务。

<a id="scheduling"></a>

#### 按需加载、采样预算与降级

下表给出需要实测校准的目标。当前实现的延时、采样上限和失败退避见[首轮修复记录](ROADMAP.md#android-progress)。

**启动顺序**　权限满足后先建立取景和拍照，首帧可见再异步准备需要的姿态模型。智能识别可用时先分流，自动推荐有需求才加载场景编码器。v1.0 构图走几何规则，风景/智能路径不为不存在的评分头执行场景编码；v1.5 只有构图消费者已就绪、场景稳定且没有参考锁时，才调度额外构图计算。离线启动不等待网络。

**1.0.0 测试包实现**　以相机启动回调后约 350 ms 为调度起点。浮层另记页面挂载至预览回调的耗时。两者均不能代替外部冷启动实测。[负载策略](../app/src/vision/loadPolicy.ts)按非空的两秒窗口计算分析 P95。连续两窗超过 280 ms 先暂停场景，再降到最长边 320 px、间隔至少 900 ms。高温或 Android 低内存时停止请求分析帧，低内存时释放已加载的模型。每两秒检测一次，连续三次明确解除保护后才恢复低频姿态。连续三窗低于 160 ms 后逐级恢复，受热状态限制。分析失败按模块退避，连续六次失败后当前会话停止对应重试。参数待同机校准，预览 FPS 和 UI 长帧另用平台工具测量。

| 场景 | 正常档起点 | 减少负载的方式 |
| --- | --- | --- |
| 智能寻找主体 | 2～3 Hz 姿态探测 | 同一帧只做一次人体检测。多人允许点选，失败不能算空镜 |
| 单人跟随 | 3～5 Hz 有效姿态观测 | 首先停推荐和评分，再降分析尺寸或频率，低频时只保留可靠口令 |
| 手动风景 | 不持续跑人体模型，亮度约 1～2 Hz | 水平、构图线与手选主体独立工作。静止无新需求不跑重模型 |
| 自动推荐 | 进入稳定场景或明显变化时触发，两次间隔先试 ≥2 秒 | 手选模板、参考复刻或模型缺失时停用。稳定画面复用已有结果 |
| 平放静置 | 无需跟随人物时降到约 0.5～1 Hz | 平放但仍在移动取景时保持俯拍反馈，移动或用户操作后恢复 |
| 读秒、纯叠影、阻塞弹窗 | 停发分析请求，不重置有效的静态参考 | 短暂停留优先复用可用会话。导入按独立任务处理，不与实时推理抢资源 |
| 隐藏辅助、后台、权限撤销 | 实时分析 0 Hz | 停发任务、取消回调并按生命周期释放，返回先预览再取新帧。长按临时纯预览与切换到隐藏分开验证 |

**降级状态机，以下为待校准初值**

1. 首帧后 3 秒仍无有效观测，撤下持续等待文案。保留可用基础提示、手选模式和拍照，低频探测恢复。成功空镜属于有效观测。
2. 用连续 2 秒窗口记录预览帧率、UI 长帧、分析 P95、过期率和热状态。两个窗口持续超预算先暂停场景及构图，再降低姿态分辨率或采样频率。低频窗口不足以稳定估计 P95 时结合超时与单帧耗时，不以空窗口作健康样本。
3. 连续 3 次任务失败或超时，隔离出错模块。出现严重热状态、内存警告或相机重建失败时立即停重任务，不等满窗口。禁止自动切到更重模型。
4. 资源恢复后按 5、10、20 秒退避尝试，连续稳定 3 个窗口才逐级升档。单一会话反复失败时停止自动重试，允许用户手动重试。记录降级理由、停留时间和恢复结果。
5. 替换模块前准备新版本并自检，失败回到已验证配置。低内存设备避免双模型同时驻留。配置改变不得清空私人参考或保存队列。

对应验收见[内存帧](ROADMAP.md#p22)、[时序与绘制](ROADMAP.md#p23)和[调度与恢复](ROADMAP.md#p24)。

<a id="coordinates"></a>

### 3.2 统一图像坐标约定

1. 每帧附带原始宽高、旋正角度、有效画幅裁剪区、预览显示尺寸与单调时间戳，建立 `传感器 ↔ 有效画面 ↔ 预览 ↔ 模型输入` 的单一变换函数。
2. **预处理按模型区分**。TinyCLIP 按短边 224 等比缩放、中心裁剪并按通道标准化，不与构图模型共用输入。v1.0 构图直接使用关键点与几何规则；v1.5 路线 D 采用自己的有效画面预处理（先对照 256 短边 RGB 与可选掩码通道），调整等比缩放或补边时同步核对锚点、特征层尺寸和输出，详见[训练手册](MODEL_TRAINING.md#contract)。
3. 点击从预览反算到有效画面（忽略黑边与工具栏），预测建议框按实际缩放映射回预览，最后用实拍边角标定图确认预览与成片视场一致。

<a id="scene-runtime"></a>

### Phase 3.5 · 场景检索的双端接入（P0，待双端实测）

**现有链路**　[取景器](../app/src/camera/CameraScreen.tsx)请求人像场景特征，[统一调度](../app/src/engine/useUnifiedVision.ts)经[原生桥](../app/src/vision/nativeVision.ts)取回向量，[检索器](../app/src/vision/poseRetriever.ts)按可见关节和景别筛选，再按点积排序。当前 [Swift 模块](../app/modules/frameline-vision/ios/FramelineVisionModule.swift)的 `prepareRealtime` 分别准备姿态和场景，[人像引导](../app/src/engine/usePortraitGuidance.ts)在缺模型时可能按兼容模板顺序给出备选。该分支没有现场相似度。

| 边界 | v1.0 验收要求 | 故障与并发处理 |
| --- | --- | --- |
| 资源与版本 | 每端清单标记任务、源权重指纹、转换产物摘要、输入输出名、精度、预处理版本与特征空间 ID。不同格式只在[同图验证](MODEL_TRAINING.md#tinyclip)通过后共用空间 ID | 启动时不依赖网络。安装包源文件与编译缓存分开验证，缓存按版本重建。缺文件、损坏、不兼容分别上报 |
| 原生准备 | iOS 使用按需准备接口，首帧和首次 Apple Vision 姿态不等待场景模型。后台异步编译、加载和预热，按版本复用一个实例。按配置绑定具名输入和视觉投影输出 | 并发请求合并，编译期间不持有姿态锁。失败退避、手动重试，退出或换版本后丢弃旧回调。系统姿态和保存继续运行 |
| 实时检索 | 人像自动模式、稳定、无手选或参考锁时低频编码。先做同帧方向与颜色校验，按 224 中心裁剪与 RGB 标准化协议得到 512 维单位向量。复用现有模板过滤和换景滞回 | 使用会话、版本、帧号与年龄检查，拒绝全零、非有限和长度错误的结果。过期或换景后不得沿用旧推荐。倒计时、拍照、热降级时让出算力 |
| 私人参考 | [导入与补算](../app/src/import/processPhoto.ts)复用相同编码器和版本。内置模板由[离线工具](../tools/template_builder/embed.py)生成同空间索引。旧条目无向量、版本未知或不兼容时先标为待补算 | 暂存新索引并校验，提交前复查条目 ID、副本版本和取消状态。只检索兼容条目。补算中断后可继续，删除不复活，清缓存不删私人副本 |
| 能力状态 | 分开报告姿态、场景和构图的未请求、准备中、就绪、暂停、缺失与错误。记录真正执行的后端、耗时、有效候选数和回退原因 | 无向量时标明按景别备选或手选。调试记录默认不存照片、私人向量和路径。打包验证与真机验收见[发布要求](../app/README.md#model-release) |

<a id="analyzer"></a>

### 3.3 构图评估接口与 v1.5 路线 D 接入边界

[现有离线裁决](../app/src/vision/framingEvaluation.ts)已定义基础类型并检查几何与时效，目前有合成输入测试。**v1.0 已取消 CACNet / GAIC 预训练模型移植，固定采用几何规则；下列空间构图接口冻结保留给 v1.5 路线 D。**

**调度与输出边界**　未来接入 v1.5 构图模型时，为图像构图新增独立就绪状态、开关与任务；输入为旋正的完整有效画面和目标比例，不复用 TinyCLIP 的中心裁剪或 512 维向量，也不走旧 `scoreComposition` 打分头。原生适配器返回候选来源、归一化框和可比分数，共同裁决层按版本、主体保护和时效输出决策；开关关闭、参考锁定或热降级时撤销建议，详见[构图取舍](MODEL_TRAINING.md#selection)与[替换门槛](MODEL_TRAINING.md#evaluation)。

| 路径 | 状态与适配边界 | 回退策略 |
| --- | --- | --- |
| v1.0 几何规则 | 当前已接入，处理人像中心/占比/留白/切头与风景水平/构图线 | 作为长期基线与兜底 |
| v1.5 路线 D 两段式模型 | 主干输出空间特征，原生层按训练时的池化方式产生候选特征，评分头批量打分，搭配独立 `reframe` 头（待 v1.5 开发） | 未达标或失效时立即关闭构图框，回到 v1.0 几何规则 |

每次推理关联模型包、预处理、候选生成器与阈值版本。设备后端按实测选择，记录模型大小、图分区、算子回退、数据复制与端到端耗时。即使避开某个算子，也需以 CPU 基线和真机分析结果决定是否开启加速。

```ts
type Box = readonly [number, number, number, number] // 有效画面归一化 [x1, y1, x2, y2]

type FramingEvaluationResult = {
  sessionId: string
  revision: number
  frameId: number
  decision: 'keep' | 'refine' | 'reframe' | 'unknown'
  bestCropBox?: Box
  fullFrameScore?: number // 候选框评分路线可选提供
  bestCropScore?: number
  confidence?: number
  reason?: 'lowConfidence' | 'unsupported' | 'invalid' | 'timeout' | 'aspectMismatch' | 'subjectCut'
}

interface IFramingEvaluator {
  readonly version: 1
  evaluate(request: {
    sessionId: string
    revision: number
    frameId: number
    frameRef: string
    targetAspect: [number, number]
  }): Promise<FramingEvaluationResult>
}
```

<a id="decision"></a>

### 3.4 建议框与规则的统一裁决顺序

1. **先检查时效、参考锁与目标**。切镜头、转屏、改画幅、换主体、进入或退出参考、切换参考图或更换模型时递增 revision。异步结果的会话、版本或帧序已过期则丢弃，不能清除更新的建议。**处于参考复刻状态（`referenceOverlay != null`）时暂停自动构图建议框（v1.5 路线 D）**，避免与原图叠影或参考轮廓打架。用户锁定与可信的几何风险优先，模型不得覆盖手选方案。原画面明确缺少必要内容且画内无法补救时可由规则提示重新取景。
2. **校验候选并匹配画幅**。先按当前实际拍照比例取得有效画面 W×H，遵循[相机画幅定义](../app/src/camera/aspect.ts)，`3:4`、`4:3` 与 `1:1` 固定，`16:9` 横握为 16:9、竖握为 9:16。检查坐标有限、有序、正面积且在有效区内，仅修正舍入误差。单框像素尺寸为 w×h 时，取 `s = max(w/W, h/H)`，以原中心扩展成 `sW × sH`，再将左上角限制在 `[0, W−sW] × [0, H−sH]`。例如 900×1600 的画面中，810×1000 的框应扩为 810×1440。复查原框包含关系、主体保护和可用测量，失败返回 `unknown`。评分路径直接生成目标比例候选，若重裁则重新打分。
3. **衡量几何变化**。以调整后的框计算 `d = max(abs(cx - 0.5), abs(cy - 0.5))`，中心按有效宽高分别归一化。框完全在画内且与画面同宽高比时，忽略像素取整有 `IoU = s²` 和 `d ≤ (1 - s)/2`。记阈值为 τ 和 δ，初试 `IoU < τ 或 d > δ`，取 τ=0.72、δ=0.05。为使偏移分支能独立触发，应满足 `1 - 2δ > √τ`。例如 s=0.87、d=0.06 时仅偏移触发，s=0.80、d=0 时仅面积触发。阈值须经验证集校准。无可靠结果时弃判。
4. **按能力判定**。单框路线仅在框有效、几何变化达到校准条件且连续稳定时返回 `refine`。候选框评分路线还需同尺度的 `bestCropScore - fullFrameScore > margin`，缺分或尺度不可信时返回 `unknown`。证据充分但改善不足才返回 `keep`。`reframe` 头须单独验收。引导仅画一个建议区域，不自动裁片或从框猜步数。
5. **校准与回退**。v1.5 接入前按[替换门槛](MODEL_TRAINING.md#evaluation)记录四种画幅、人物景别、光照和有无手选的误提示、漏提示、反向跳变与弃判。先在验证集固定进入、退出、持续时间和分差配置，样本不足时用已验证的共享阈值或停用。正式验收只使用独立留出样本。失败时按平台和任务关闭，保留原有规则。

<a id="storage"></a>

## 四、模板与本地参考存储

<a id="storage-map"></a>

### 数据存储架构图

参考照片、推理模型和待保存照片各有存放位置。删除私人参考只清理应用内的副本和关联记录，用户相册里的原图保留。

```mermaid
flowchart TD
    subgraph Ref["参考与偏好"]
        direction TB
        Built["内置模板与离线个人包<br/>templates.json 和缩略图"] --> Library["模板库<br/>合并可用条目"]
        Private["相册选图并导入"] --> Imports[("frameline-imported<br/>索引、缩略图与叠影副本")]
        Imports --> Library
        Prefs[("AsyncStorage<br/>收藏与隐藏偏好")] --> Library
        Library --> Use["手选参考与叠影<br/>有可用向量时参与检索"]
    end
    subgraph Models["推理资源"]
        direction TB
        Bundled["应用内模型资源"] --> Cache[("frameline-models<br/>本地模型文件")]
        Cache --> Infer["端侧模型加载"]
    end
    subgraph Shots["拍摄与交付"]
        direction TB
        Photo["相机拍照输出"] --> Spool[("frameline-capture-queue<br/>shots 原图和 queue.json")]
        Spool --> Writer["按序裁剪与写入"]
        Writer --> Photos[("系统相册")]
    end
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class Imports,Library,Prefs focus
    classDef sub fill:#f0eaff,stroke:#8863bc,color:#523588
    class Cache,Infer sub
    classDef ok fill:#d9f5ea,stroke:#18826c,color:#105347
    class Spool,Writer,Photos ok
```

[手机导入目录](../app/src/import/persistImported.ts)与[拍摄暂存目录](../app/src/camera/captureQueue.ts)分别管理。清理参考或模型缓存时不能删除待保存的照片。iOS 姿态检测使用系统 Vision，不需要单独保存人体姿态权重。

### 模板的运行期与交换格式

- **运行期存储**　沿用内置 JSON（[templates.json](../app/assets/templates/templates.json)）、离线个人包 `frameline-user-pack/` 与手机导入目录 `frameline-imported/`；偏好独立持久化。离线建库仍支持 SQLite 交换格式。

[离线导出器](../tools/template_builder/export.py)生成的 `templates` 表和手机端 [TemplateSpec](../app/src/types/template.ts) 有以下差异。手机端用 [parseTemplates.ts](../app/src/storage/parseTemplates.ts) 解析 JSON。

| 内容 | 离线 SQLite | 手机端 |
| --- | --- | --- |
| 标记与缩略图 | `is_pinned`、`is_hidden` 为整数，`thumb_uri` 为路径 | `isPinned`、`isHidden` 为布尔值，`thumbUri` 为路径 |
| 构图、姿态和标签 | `framing_spec`、`pose_spec`、`tags` 保存 JSON 文本，姿态可为空 | 解析为 `framingSpec`、`poseSpec` 与 `tags` |
| 场景向量 | `bg_embedding` 是必填的 float32 二进制数据 | 正常为 512 维 `Float32Array`。私人条目可标记 `embeddingPending: true` 并省略向量，解析后为 `null`，仅供手选 |
| 叠影副本 | 离线表没有副本字段 | 新导入的参考可带 `overlayUri`、`overlayWidth` 和 `overlayHeight` |

<a id="reference-copy"></a>

### 4.1 本地参考图的生命周期

- **旧版条目**。早期导入只持久化宽 192 像素的缩略图。解析时的工作图和系统选图地址都不能作为重启后的可靠来源。
- **Phase 1 新导入**。保存私人参考时，按方向旋正并等比生成中等分辨率本地副本，保留完整构图，不放大低分辨率原图。重新编码并检查已去除 GPS 等位置元数据，缩略图从净化后的副本派生。[当前实现](../app/src/import/processPhoto.ts)将副本最长边限制为 1280 px，缩略图宽 192 px，元数据清理仍需实机核查。副本仅在应用私有目录保存，不写系统相册，不自动上传或训练。
- **写入与恢复（Phase 3 完整目标）**。在暂存区生成并校验文件，再将相对路径、宽高、缩略图和模板 ID 关联写入索引。「本次使用」仅保留临时图，退出复刻时删除。取消导入或写入失败时清理未提交文件，原有条目保持可用。重启时对照已提交索引清理上次中断遗留的临时图和无引用副本。重启后从副本加载叠影，列表仍使用缩略图。旧模板、副本丢失或离线包仅有小图时提示清晰度受限，私人参考可重选源图补建，不擅自读取相册。 [索引操作](../app/src/import/persistImported.ts)串行执行，先写入并解析暂存 JSON，再保留旧索引备份并切换。主索引缺失时尝试恢复备份。遇到损坏的主索引停止常规写入与自动清理。仅当用户在「更多」明确确认清空私人参考时，才重建空索引并清理本地导入副本。
- **显示与删除（Phase 3 完整目标）**。按 `contain` 居中等比显示，叠影、目标点和轮廓使用同一内容矩形与镜像变换。手动缩放或平移只影响参考显示。删除私人参考或清空私人库时释放相关锁并取消补算，移除索引、偏好、特征、缩略图与副本。共享文件在最后一个引用解除后清理。清理失败保留待清理记录并重试，不动系统相册原图。清理模型缓存不得删除私人副本。
- **Phase 1.6 缺场景模型导入**。姿态模块可用但缺场景编码器时置 `embeddingPending: true`，先存手动参考，不写零向量或参与自动检索。只有有效姿态才提供轮廓，点位不可测时只提供叠影。无姿态时可直接保存叠影。模型恢复后在设置中手动补算，提交前重读索引，按不可变导入 ID、副本地址、尺寸、待补算标记和文件存在性复核。重新选图创建新 ID。

<a id="capture"></a>

## 五、快门、保存队列与故障恢复

<a id="save-flow"></a>

### 什么时候能继续拍，什么时候算保存成功？

拍摄锁在照片与任务索引都落盘后释放。相册写入另有回执。若重启后不确定相册里是否已有照片，先核对再决定是否重试。

```mermaid
flowchart TD
    Tap["按快门或倒计时到期"] --> Check{"相机、空间与队列可用？"}
    Check -->|否| Block["提示原因，保留已有任务"]
    Check -->|是| Hand{"照片与索引均已落盘？"}
    Hand -->|否| Fail["提示交接失败<br/>保留可找回的文件"]
    Hand -->|是| Queued["已入队，允许继续拍摄"]
    Queued --> Write["串行处理裁剪和写相册"]
    Write -->|成功且已登记| Done(["已保存"])
    Write -->|拒权或明确失败| Retry["待重试"]
    Write -->|写入结果不明| Verify["待核对<br/>先检查系统相册"]
    Boot["重启发现孤立原图<br/>或备份中的排队项"] --> Verify
    Verify -->|确认缺失并选择重试| Retry
    Retry -.->|用户重试| Write
    classDef check fill:#fff2cf,stroke:#b97915,color:#68440b
    class Check,Hand,Verify check
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class Queued,Write focus
    classDef ok fill:#d9f5ea,stroke:#18826c,color:#105347
    class Done ok
    classDef stop fill:#ffe8e5,stroke:#bd5647,color:#862e29
    class Block,Fail,Retry stop
```

[相机页面](../app/src/camera/CameraScreen.tsx)负责拍摄互斥和倒计时，[暂存服务](../app/src/camera/captureQueue.ts)负责文件交接，[队列控制器](../app/src/camera/captureQueueCore.ts)串行提交索引与处理保存任务。当前按下快门或倒计时到期时，检查前台会话、权限、相机就绪、6 个队列槽位和最低 16 MiB 可用空间。该预检值仍需真机校准，写入时继续检查文件大小并处理失败。

索引先写临时文件并回读校验，再将旧索引改名为备份，最后将临时文件改名为正式索引。提交成功后才发布入队状态。主索引缺失或损坏时尝试备份，来自备份的排队项转待核对。未登记的完整 JPEG 也转待核对，用户确认后按原图保存。相册权限调用异常转待重试，后续照片继续处理。写入相册后登记失败时保留暂存并提示核对。

以下为验收要求。

1. **触发与预留**。倒计时期间只持有可取消的读秒状态。切后台、换模式、打开参考库或系统返回立即取消，读秒结束再次检查会话、相机、空间与队列容量。普通拍摄在按下时、倒计时在实际触发时冻结画幅、方向与焦段。预留一个有界槽位并生成 `shotId`，原生失败释放槽位并明确提示。
2. **持久化交接**。将相机临时文件移入受控的持久目录，内存 Photo 需先写成文件。按 `shotId` 校验文件完整并提交含相对路径和冻结参数的任务记录。两者都落盘后才标为 `queued`、释放拍摄锁并允许继续拍摄。裁剪和写相册不占用拍摄锁。若交接失败则明确报错并释放锁，尽量保留已有文件供恢复，不能宣称已保存或可恢复。
3. **后台处理**。按 `queued → processing → saved | retryable | needsCheck` 处理，合并相册权限请求。裁剪失败保留原画幅并告知。拒权或明确写入失败转待重试。只有系统相册写入成功且结果已登记，才显示已保存。
4. **恢复与去重**。启动按 `shotId` 对账任务、文件和已有写入凭据。落盘中断的孤立文件单独核对，任务缺文件明确报错。相册可能已写入但结果未登记时转 `needsCheck`，优先用已有资源标识核实，无法确认时提示可能重复，不自动重写。仅清理已确认保存或用户明确放弃的暂存。分析帧与参考库的清理逻辑不能访问拍照暂存目录。

<a id="model-contracts"></a>

## 六、Phase 5 模型替换边界与样本准备

[现有类型](../app/src/types/models.ts)包含 ICompositionScorer、IPoseRetriever。前者只返回分数和方向。空间框、来源、可靠性和弃判能力需要扩展。下表是目标职责，允许使用现有模块实现，不要求重复封装。

| 能力 | 计划接口 | 输入与输出 |
| --- | --- | --- |
| 姿态与主体 | IPoseDetector、ISubjectTracker | 有效区域、时间戳、可见点与点击位置 → 关键点、可信度、轨迹和是否需重选 |
| 检索 | ISceneEncoder、IPoseRetriever | 指定编码器版本的场景向量与姿态条件 → 模板 ID、分数与适用说明 |
| 构图 | IFramingEvaluator | 有效画面、画幅和主体区域 → 单框、候选排序或弃判。旧评分接口仍限于打分 |
| 决策 | IGuidanceEngine | 时间有效的观测与用户选择 → 一条可执行提示或安静状态 |
| 加载 | IModelManager | 平台、任务、清单及资源状态 → 可用版本、后端、停用原因和回退版本 |

**模型包**　清单至少含任务、模型和协议版本、权重哈希、输入布局与归一化、输出含义和单位、适配器、运行后端、阈值、授权和校验样例。检索的场景投影、姿态塔和索引须同批兼容。先在暂存区校验、试推和比较固定样例，再原子切换引用。切换失败保留旧版本或规则。索引重建期间只展示兼容条目，手选始终可用。

**双端差异**　iOS [原生模块](../app/modules/frameline-vision/ios/FramelineVisionModule.swift)当前未开放训练头。v1.5 需要实际适配和端侧对齐，不能只复制 ONNX 文件。更换输入尺寸、池化、预处理或输出语义时同时升级适配器与测试。

**本地样本**　性能计数与训练记录分离。后者默认关闭，启用后记录样本 ID、来源与授权、会话分组、模型版本、画幅、候选和用户操作，图片须单独选择并去定位。支持撤销、删除和手动导出。采纳或跳过须经人工核实才可变成标签。详见[数据规范](MODEL_TRAINING.md#data)。

<a id="platforms"></a>

## 七、双端平台策略与发布

<a id="model-deployment"></a>

### 双端模型部署架构图

Android 普通包内置 Full 与 TinyCLIP。诊断包可额外内置 Lite。Android 在 SHA-256 校验通过后才替换私有模型文件，旧 A/B 头只进入 Debug 专用资源目录，Release 验包时拒绝模型目录的清单外文件。Build 5 的 iOS 使用系统姿态和与 Android 同源的场景模型。构图统一使用几何规则，AI 构图框留至 v1.5 路线 D。

```mermaid
flowchart TD
    Task["统一分析调度<br/>只请求当前需要的能力"]
    Task --> A["Android · Kotlin<br/>限尺寸 RGBA 内存帧"]
    Task --> I["iOS · Swift<br/>临时 JPEG，处理后清理"]
    A --> AP["MediaPipe Pose<br/>Full 姿态模型"]
    A --> AS["ONNX Runtime<br/>TinyCLIP-8M INT8"]
    I --> IP["Apple Vision<br/>系统人体姿态检测"]
    I --> IS["TinyCLIP-8M INT8<br/>ONNX Runtime"]
    Task --> Rules["几何规则构图<br/>v1.0 固定路径"]
    Task -.->|v1.5 路线 D| Crop["自研轻量构图模型<br/>通过同机验收后启用"]
    AP --> Pose["姿态观测<br/>统一关键点与可测性"]
    IP --> Pose
    AS --> Emb["场景向量<br/>匹配参考模板"]
    IS --> Emb
    Pose -->|有效| Guide["智能分流与人像引导"]
    Pose -.->|检测不可用| Manual["保留手动模式<br/>不按空镜切换"]
    Emb -->|有效| Rank["自动推荐候选"]
    Emb -.->|缺模型或编码失败| Pick["手选参考<br/>不伪造推荐结果"]
    classDef focus fill:#deebff,stroke:#3267bc,color:#153d75
    class Task,A,AP,AS focus
    classDef sub fill:#f0eaff,stroke:#8863bc,color:#523588
    class I,IP,IS,Crop sub
    classDef ok fill:#d9f5ea,stroke:#18826c,color:#105347
    class Rules,Guide,Rank ok
    classDef check fill:#fff2cf,stroke:#b97915,color:#68440b
    class Manual,Pick check
```

图中实线展示各能力的数据流，虚线表示待接入路径或异常回退。Android 通过 [Kotlin 模块](../app/modules/frameline-vision/android/src/main/java/expo/modules/framelinevision/FramelineVisionModule.kt)复用本地模型，iOS 的 [Swift 模块](../app/modules/frameline-vision/ios/FramelineVisionModule.swift)将系统姿态结果映射到统一关键点。近似点只用于可比较的动作。

### 平台差异与后续验证

v1.0 使用现成姿态/场景模型与几何规则，按平台验证每一项增强。v1.5 保留相机与状态机，分别验证自训练权重的收益。

| 能力 | Android（主力开发端） | iOS（GitHub Actions + Sideloadly 自签） | 失败回退 |
| --- | --- | --- | --- |
| 实时姿态 | MediaPipe full 基线，实时 lite 通过后可选 | Apple Vision `VNDetectHumanBodyPoseRequest`（标注近似点，只比对共同可见关节） | 仅做构图与原图叠影 |
| 场景检索（3.5 P0） | ONNX Runtime（`tinyclip_8m_vision_int8.onnx`） | ONNX Runtime 1.24.3，同一份权重与模板，待同图实测 | 按景别备选或手选，缺失时阻塞正式发布 |
| 构图增强 | v1.0 固定使用几何规则（已取消 CACNet / GAIC）；v1.5 路线 D 按双端同机对比启用 | 同左 | 固定保留几何规则 |
| 实时帧 | Frame Output 与 Worklets，限尺寸 RGBA 内存帧，原生直读待验证 | Frame Output 与 Worklets 必需 | 暂停识别，保留普通拍照 |

- **Android ARM64 测试包（Phase 1）** 由本地和 [android-apk.yml](../.github/workflows/android-apk.yml) 共用 [构建脚本](../app/scripts/build_android.py)。[清单](../app/scripts/android-models.json)固定 MediaPipe Pose Full 与 TinyCLIP-8M INT8 视觉模型哈希。下载缓存、Expo 生成资源与成品内的 `assets/frameline-models/` 三处必须一致。Release 还要包含 JS、MediaPipe 和 ONNX Runtime 原生库。[R8 保留规则](../app/modules/frameline-vision/android/consumer-rules.pro)保护 ONNX Runtime 通过 JNI 访问的类和成员。校验签名和包名后输出到 `dist/android/`，调试证书仅供内部验证。详见[打包手册](../app/README.md#android-apk)。
- **iOS 无签名 IPA 冒烟测试（Phase 1）** 通过 [ios-ipa.yml](../.github/workflows/ios-ipa.yml) 在 `macos-26`、Xcode 26.6 Runner 生成无签名 Release IPA。下载后将原件与校验文件放到 `dist/ios/`，按[打包手册](../app/README.md#ios-ipa)核对摘要，再用 Windows 上的 Sideloadly 自签安装，验证 RN 0.88、Expo 58、VisionCamera v5 组合下的 Pod、Nitro 和 Skia 链接与启动。构建和真机验证分别记录在[验收清单](ROADMAP.md#acceptance)中。
- iOS 已移除无效的 MediaPipe 下载。Apple Vision 的近似点需标注来源，无场景模型时验证手动参考。Phase 6 以最终构建重新执行双端[发布清单](ROADMAP.md#release)。
