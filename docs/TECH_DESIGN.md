# 定格线 · v1.0 手机端技术架构

> Phase 0 的修复前基线为 `5d14bfb`。本文面向单人开发与开源交付，聚焦 v1.0（Phase 0～3）的务实架构落地：修复现有瓶颈、充分利用 VisionCamera v5 + Nitro 能力、验证双端推理能力，并在规则基线上评估预训练构图模型。产品范围见[PRD.md](PRD.md)，交互细节见[MOBILE_INTERACTION.md](MOBILE_INTERACTION.md)，进阶模型自训见[MODEL_TRAINING.md](MODEL_TRAINING.md)。

## 架构演进边界

| 阶段 | 能力与技术交付 |
| --- | --- |
| 当前可复用 | React Native 0.88 + Expo 58 + VisionCamera v5 + Skia、曝光/手势、28 张内置模板、相册导入、Android MediaPipe + ONNX、iOS Apple Vision |
| Phase 0（P0） | 原始偏差滞回、零关节退出、相册权限按需触发及训练分组评估已实现，待双端走查 |
| Phase 1 | P0 完成可靠保存、双端统一采样、三模式、参考副本与叠影、翻转、倒计时和 iOS 基础冒烟。iOS 帧输出为 P0，Android 内存帧为 P1。实时姿态先用 full 作对照，lite 达标再切换 |
| [Phase 2](OPTIMIZATION_PLAN.md#stage-2) | P0 按 2.0 来源审查 → 2.1 原版复现 → 2.2 转换 → 2.3 Android 实拍 → 2.4 校准依次验证。并行处理遮挡保护与手动导入。2.5 量化和 iOS 模型加速为 P1。CACNet 与 GAIC 均未通过时保留规则与手动参考，轻量自训留到 v1.5 |
| Phase 3（P0） | Android 30 分钟实拍压测、iOS（GitHub Actions + Sideloadly）实机验收、损坏与无网回退演练 |
| v1.5+（P1/P2） | 路线 D 候选框微调/多任务自训、蒸馏、机位动作头、个性化排序（见 [MODEL_TRAINING.md](MODEL_TRAINING.md)） |

## 一、模块职责拆分：分离拍摄、分析与绘制

继续沿用 React Native + TypeScript + Expo Dev Client + VisionCamera v5 + Skia + 原生视觉模块，不重写基础技术栈，重点拆解 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 的耦合：

| 现状入口 | 目标职责与边界 |
| --- | --- |
| [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx)、[previewGesture.ts](../app/src/camera/previewGesture.ts) | 页面只负责装配预览、工具栏与抽屉；独立相机会话管理设备、焦段、权限、对焦曝光和倒计时；相机启动不等待模型 |
| [aspect.ts](../app/src/camera/aspect.ts)、[crop.ts](../app/src/camera/crop.ts)、[media.ts](../app/src/camera/media.ts) | 独立保存服务管理不可变拍摄参数与有界后台队列；只消费相机成片输出，绝不截屏或叠加 Skia 层 |
| [useUnifiedVision.ts](../app/src/engine/useUnifiedVision.ts)、[frameScheduler.ts](../app/src/vision/frameScheduler.ts) | 双端统一调度器每轮最多请求一张图，按各分析器到期时间串行分发 |
| [nativeVision.ts](../app/src/vision/nativeVision.ts)、[frameline-vision](../app/modules/frameline-vision/) | 原生侧持有像素并完成缩放与推理，JS 只收小型结构化结果和计时；明确上报各能力就绪状态 |
| [portrait.ts](../app/src/engine/portrait.ts)、[portraitFsm.ts](../app/src/engine/portraitFsm.ts)、[landscape.ts](../app/src/engine/landscape.ts) | 纯函数统一裁决一条界面引导状态，处理滞回、水平镜像翻转映射与参考叠影状态 |
| [PortraitOverlay.tsx](../app/src/overlay/PortraitOverlay.tsx)、[LandscapeOverlay.tsx](../app/src/overlay/LandscapeOverlay.tsx) | Skia 绘制轮廓、角标、关节箭头与风景网格。共用三段式水平仪和淡出动画。原图叠影由 GhostOverlay 单独显示 |
| [templatePrefs.ts](../app/src/storage/templatePrefs.ts) | 本地模板、短期会话与模型缓存独立存储，全流程离线不发起照片上传 |

```text
设备相机 → 原生预览 ──────────────────────────────────────→ 取景底图
  ├─ 快门或读秒结束 → 相机输出 → 照片与任务落盘 → 释放快门锁 → 裁剪/写相册 → M06
  └─ 统一采样（Android 快照，iOS 帧输出）→ 坐标元数据 → 姿态 / 场景 / 构图分析 ──┐
                                                                               ▼
触控、传感器、模板库、参考叠影/翻转 ──────────────────────────────────→ 会话与引导状态机
                                                                               │
                                                                               ▼
                                                                  单一 UI 状态 → Skia(双层描边) + 控件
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
- **参考叠加与三模式解耦**：从快门右侧选中参考图后写入 `referenceOverlay` 状态，退出复刻清空 `referenceOverlay` 并递增 revision，按当前模式重新测量，无需复制/恢复整套模式状态快照。
- **镜像翻转统一变换**：当 `flippedHorizontal === true` 时，纯函数统一对参考目标 `cx -> 1 - cx`、33 点模板关键点 `x -> 1 - x`（并交换左右对称关节索引）及叠影绘制做水平镜像，引导文案方向自动一致。
- **主体锁定与遮挡保护**：点选人物先对焦测光再按检测框绑定轨迹 ID。短暂遮挡（默认 ≤ 3 秒）保留原轨迹并暂停动作提示；超时提示「点一下要拍的人」，绝不把路人自动接成原主角。

### 2.2 智能模式分流规则

智能模式只更新内部 `resolvedScene`，不改动底部模式栏选中态：

| 优先级 | 输入证据 | 分流行为 |
| --- | --- | --- |
| 1 | 用户选定 `人像`、`风景`，或处于参考复刻 | 严格服从明确意图；参考图按自身类别与 `support` 级别运行 |
| 2 | 智能模式下点按命中可信人物 | 锁定人物。无可靠静物检测时点空白只对焦，指定静物落点使用手动风景模式 |
| 3 | 画面稳定且连续存在单一可信主角（含占比与稳定性滞回） | 切入人像；远景小人物保留点选入口 |
| 4 | 多人相近无主角，或仅有短暂过路者 | 多人提示「点一下要拍的人」；路人穿行不触发模式切换 |
| 5 | 画面稳定、检测正常且持续无可信主角 | 切入风景，提供水平仪、网格及 Phase 2 构图建议 |
| 6 | 剧烈晃动、检测失败或模型未就绪 | 输出 `unknown`，保持安静取景与手动模式可用；检测失败不等于无人 |

智能分流只用成功的姿态采样时间推进滞回。检测成功且无人时可累计空镜时间，检测异常、尚无有效样本或样本达到 1.5 秒未刷新时清空自动判断。手动意图、参考和显式选点优先。

### 2.3 事件失效与时序

- **会话与版本号**：冷启动、切前台、重建设备更新 `sessionId`；切画幅、旋转、变焦、切模式、翻转模板、改方案或换主角递增 `revision`。所有异步推理返回时核对 `sessionId` 和 `revision`，过期结果静默丢弃。
- **单调时钟与滞回**：进入/退出计时采用单调时间；缺测帧、晃动帧不累计达标时长，不用 `0` 填充缺失值。

### 2.4 人像引导的现有边界（Phase 0）

[构图与关节测量](../app/src/engine/portrait.ts)保留各项原始偏差。中心、身高占比、头顶留白、水平和关节角分别采用 6% / 14%、12 / 20 个百分点、4 / 8 个百分点、1.2° / 2.6°、22° / 32°。进入时各项不超过较小阈值，退出时任一项超过较大阈值。过暗、人物丢失、裁切等风险单独处理。

[状态机](../app/src/engine/portraitFsm.ts)区分模板可测组和当前可比组。模板无有效关节时，构图稳定后显示「仅参考构图」再淡出。人物仍可定位但关节不可比时进入 `pose_unavailable`，短暂遮挡恢复后重新累计姿势达标时间，持续 1.2 秒则安静结束。不可测不等于姿势匹配，不触发姿势成功震动。

### 2.5 Phase 1 · 单关节姿势引导与三段式水平仪

- **关节选择**　[姿势评估](../app/src/engine/portrait.ts)继续计算 8 组关节中所有可测项。原始最大角度偏差决定达标与退出。仅在超过 22° 的候选中选一个显示，上次焦点仍可测且目标未变时给予 5° 排序优先量，减少近似误差导致的跳动。首帧和换目标直接定位，同一目标的白点按上次 35%、本次 65% 平滑。显示排序和平滑都不参与达标计算。
- **单一反馈**　白点、黄圈、箭头和口令来自同一关节。位置接近但角度有偏差时可提示弯曲或伸直。关节不可测、快速晃动或智能模式多人待选择时不画旧箭头。稳定通过并且上次关节仍可测时才在该处显示确认勾。
- **坐标与画幅**　[绘制几何](../app/src/overlay/geometry.ts)在预览坐标中裁定四角与箭头。模板关键点已由引擎翻转，SVG 原路径只在绘制前镜像一次。先将归一化路径投影到取景宽高，再以 1.6 dp 线宽、4.5 / 6 dp 虚实间隔描边，避免按宽高非等比缩放笔画。箭头终点避开目标圈，屏幕距离小于 32 dp 时省略弧线。
- **水平反馈**　[水平状态](../app/src/engine/level.ts)复用原有重力读数，无新增传感器订阅。[水平仪](../app/src/overlay/GuidePrimitives.tsx)只旋转中央短线，方向为负滚转角。可靠读数进入 ±1.2° 后合拢，持续 500 ms 后锁定。锁定后保持安静，达到退出阈值 2.6° 或当前构图明确要求旋转时恢复提示。安静取景仍遵循原有 600 ms 重引导规则。手机平放、晃动、过暗和人像姿势阶段隐藏水平仪。
- **触觉与渲染**　明显倾斜后首次校平允许轻震。构图同时达标时复用原状态机的轻震，避免同一帧重复触发。读取用户震动开关，倒计时暂停判断。取景层只处理显示，原图叠影、拍照裁剪、保存队列和模型推理独立运行。

## 三、统一帧调度、内存帧与双端推理栈

<a id="frame-pipeline"></a>

### 3.1 Phase 1 · 双端帧源与统一调度

[相机页面](../app/src/camera/CameraScreen.tsx)挂载独立的 Photo Output。分析层通过 [useUnifiedVision](../app/src/engine/useUnifiedVision.ts) 串行请求新画面，亮度、姿态、场景和构图评分按到期时间共享图像。普通快门不依赖模型就绪。

| 环节 | Android | iOS |
| --- | --- | --- |
| 取帧 | [预览快照](../app/src/vision/useFrameSource.ts) | [Frame Output](../app/src/vision/useFrameSource.ios.ts)，VisionCamera 5.2.5 的预览快照仅支持 Android |
| 处理 | 保留原有 MediaPipe、ONNX 及规则路径 | 同版本 VisionCamera Worklets + Worklets 0.13.3，目标 VGA 4:3、YUV、物理旋正，按界面方向和可见画幅居中裁剪 |
| 失败处理 | 跳过失败样本 | 请求超时或转换失败时使检测结果失效。相机启动前若发生非瞬时错误，移除分析输出并尝试普通拍照，不能回退到 iOS 快照 |

**iOS 帧生命周期**

1. 调度器通过[单帧请求](../app/src/vision/frameRequest.ts)发布编号，同时最多等待一张图。相机线程未收到请求时直接释放帧。每个原始 Frame 在 finally 中释放一次。
2. 收到请求时，同步用 HybridFrameConverter 渲染独立的 Nitro Image，交给 RN 线程。原始 Frame 不跨线程。请求超时为 1.2 秒，取消或过期的图像副本立即释放。可见区域按预览 cover 裁剪，核对横竖屏方向和边缘人物位置。
3. 亮度采用缩小图。需要姿态或场景时写一张临时 JPEG，沿用 Swift 文件接口。Apple Vision 关键点映射到 33 点，近似点不能视为独立测量。分析结束清理临时文件、释放图像副本。将来评估直接处理像素缓冲。
4. 仅当 sceneReady 为真时请求场景和构图模型。可选模型文件放在 `app/assets/models/mobileclip_s0_vision.mlmodel`，Prebuild 插件将其作为 .bin 资源添加到应用目标，Swift 复制为原始文件名并编译。默认无此模型，姿态和手选参考仍可用。
5. 真机目标为每秒 3～5 个有效新样本，记录采集、转换、JPEG、推理耗时与跳帧。对比切画幅、开关辅助、后台恢复后的内存和温升。Android 同机比较 lite 与 full，单图导入可保留 full。

### 3.2 统一图像坐标约定

1. 每帧附带原始宽高、旋正角度、有效画幅裁剪区、预览显示尺寸与单调时间戳，建立 `传感器 ↔ 有效画面 ↔ 预览 ↔ 模型输入` 的单一变换函数。
2. **预处理按权重版本区分**。CACNet 先照[上游配置](https://github.com/bo-zhang-cs/CACNet-Pytorch/blob/main/config_cropping.py)对完整有效画面分别缩放宽高至 224×224，保存两轴变换。GAIC 按所选版本的缩放与区域约定运行。MobileCLIP 保持自己的中心裁剪，不共用构图输入。更改为等比缩放、多尺寸或补边都需重新核对锚点、特征层尺寸和输出。自训练可对比 RGB 与额外掩码通道，详见[训练手册](MODEL_TRAINING.md#contract)。
3. 点击从预览反算到有效画面（忽略黑边与工具栏），预测建议框按实际缩放映射回预览，最后用实拍边角标定图确认预览与成片视场一致。

<a id="analyzer"></a>

### 3.3 Phase 2 · 预训练模型的接口与适配

以下为待实现接口。按[分阶段计划](OPTIMIZATION_PLAN.md#stage-2)和[训练手册](MODEL_TRAINING.md#pretrained)执行，规则始终独立可用。

| 路径 | 原始结果与适配 | 未通过时 |
| --- | --- | --- |
| CACNet 单框 | [上游网络](https://github.com/bo-zhang-cs/CACNet-Pytorch/blob/main/CACNet.py)使用 VGG16、固定锚点、特征融合与 `grid_sample`。提取三元组中的像素框，在原版直接缩放路径上分别除以输入宽高即为有效画面归一化坐标，不重复缩放。分类输出与热图不能充当裁剪改善分数 | 锚点不匹配、输出异常或目标画幅无法满足时弃判。先对比原版，再试不同输入尺寸 |
| GAIC 原版 | 保留 [RoIAlign、RoDAlign 和原评分头](https://github.com/HuiZeng/Grid-Anchor-based-Image-Cropping-Pytorch/blob/master/croppingModel.py)。逐项对比区域特征、分数与候选次序，单独验证整图分与候选分可比性 | 转换不等价或整图分不可靠时停用该分差策略，回到规则 |
| 研究线两段式模型 | 主干输出空间特征，原生层按训练时的池化方式产生候选特征，评分头批量打分。若更改区域语义或维度，重新训练评分头并评估是否微调主干 | 与原 GAIC 作为不同模型包管理，不直接复用其评分权重。v1.0 不依赖此路径 |

每次推理关联模型包、预处理、候选生成器与阈值版本。设备后端按实测选择，记录模型大小、图分区、算子回退、数据复制与端到端耗时。即使避开某个算子，也需以 CPU 基线和真机分析结果决定是否开启加速。

```ts
type Box = [number, number, number, number] // 有效画面归一化 [x1, y1, x2, y2]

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

1. **先检查时效、参考锁与目标**。切镜头、转屏、改画幅、换主体、进入或退出参考、切换参考图或更换模型时递增 revision。异步结果的会话、版本或帧序已过期则丢弃，不能清除更新的建议。**处于参考复刻状态（`referenceOverlay != null`）时暂停 Phase 2 自动构图建议框**，避免与原图叠影或参考轮廓打架。用户锁定与可信的几何风险优先，模型不得覆盖手选方案。原画面明确缺少必要内容且画内无法补救时可由规则提示重新取景。
2. **校验候选并匹配画幅**。先按当前实际拍照比例取得有效画面 W×H，遵循[相机画幅定义](../app/src/camera/aspect.ts)，`3:4`、`4:3` 与 `1:1` 固定，`16:9` 横握为 16:9、竖握为 9:16。检查坐标有限、有序、正面积且在有效区内，仅修正舍入误差。单框像素尺寸为 w×h 时，取 `s = max(w/W, h/H)`，以原中心扩展成 `sW × sH`，再将左上角限制在 `[0, W−sW] × [0, H−sH]`。例如 900×1600 的画面中，810×1000 的框应扩为 810×1440。复查原框包含关系、主体保护和可用测量，失败返回 `unknown`。评分路径直接生成目标比例候选，若重裁则重新打分。
3. **衡量几何变化**。以调整后的框计算 `d = max(abs(cx - 0.5), abs(cy - 0.5))`，中心按有效宽高分别归一化。框完全在画内且与画面同宽高比时，忽略像素取整有 `IoU = s²` 和 `d ≤ (1 - s)/2`。记阈值为 τ 和 δ，初试 `IoU < τ 或 d > δ`，取 τ=0.72、δ=0.05。为使偏移分支能独立触发，应满足 `1 - 2δ > √τ`。例如 s=0.87、d=0.06 时仅偏移触发，s=0.80、d=0 时仅面积触发。阈值须经验证集校准。无可靠结果时弃判。
4. **按能力判定**。CACNet 单框路线仅在框有效、几何变化达到校准条件且连续稳定时返回 `refine`。GAIC 评分路线还需同尺度的 `bestCropScore - fullFrameScore > margin`，缺分或尺度不可信时返回 `unknown`。证据充分但改善不足才返回 `keep`。后续学习型 `reframe` 头须单独验收。引导仅画一个建议区域，不自动裁片或从框猜步数。
5. **校准与回退**。按[Phase 2.4](OPTIMIZATION_PLAN.md#phase-2-4)记录四种画幅、人物景别、光照和有无手选的误提示、漏提示、反向跳变与弃判。先在验证集固定进入、退出、持续时间和分差配置，样本不足时用已验证的共享阈值或停用。正式验收只使用独立留出样本。失败时按平台和任务关闭，保留原有规则。

## 四、模板与本地参考存储

- **运行期存储**：沿用内置 JSON（[templates.json](../app/assets/templates/templates.json)）、离线个人包 `frameline-user-pack/` 与手机导入目录 `frameline-imported/`；偏好独立持久化。离线建库仍支持 SQLite 交换格式。

<a id="reference-copy"></a>

### 4.1 本地参考图的生命周期

- **已有数据**。[相册导入](../app/src/import/processPhoto.ts)持久化的是宽 192 像素的缩略图。解析时的工作图和系统选图地址都不能作为重启后的可靠来源。
- **Phase 1 新导入**。用户确认存入私人库时，按方向旋正并等比生成中等分辨率本地副本，保留完整构图，不放大低分辨率原图。重新编码并检查已去除 GPS 等位置元数据，缩略图从净化后的副本派生。分辨率按叠影清晰度与存储占用实测决定。副本仅在应用私有目录保存，不写系统相册，不自动上传或训练。
- **写入与恢复**。在暂存区生成并校验文件，再将相对路径、宽高、缩略图和模板 ID 关联写入索引。「本次使用」仅保留临时图，退出复刻时删除。取消导入或写入失败时清理未提交文件，原有条目保持可用。重启时对照已提交索引清理上次中断遗留的临时图和无引用副本。重启后从副本加载叠影，列表仍使用缩略图。旧模板、副本丢失或离线包仅有小图时提示清晰度受限，私人参考可重选源图补建，不擅自读取相册。
- **显示与删除**。按 `contain` 居中等比显示，叠影、目标点和轮廓使用同一内容矩形与镜像变换。手动缩放或平移只影响参考显示。删除私人参考或清空私人库时释放相关锁并取消补算，移除索引、偏好、特征、缩略图与副本。共享文件在最后一个引用解除后清理。清理失败保留待清理记录并重试，不动系统相册原图。清理模型缓存不得删除私人副本。
- **Phase 1.6 缺场景模型导入**。缺场景编码器时置 `embeddingPending: true`，先存手动参考，不写零向量或参与自动检索。只有有效姿态才提供轮廓，点位不可测时只提供叠影。Phase 2 计划在模型恢复后用仍存在的本地副本补算，提交前核对条目版本与删除状态。

<a id="capture"></a>

## 五、快门、保存队列与故障恢复

[相机页面](../app/src/camera/CameraScreen.tsx)负责拍摄互斥和倒计时，[暂存服务](../app/src/camera/captureQueue.ts)负责文件交接，[队列控制器](../app/src/camera/captureQueueCore.ts)串行提交索引与处理保存任务。当前按下快门或倒计时到期时，检查前台会话、权限、相机就绪、6 个队列槽位和最低 16 MiB 可用空间。该预检值仍需真机校准，写入时继续检查文件大小并处理失败。

索引先写临时文件并回读校验，再将旧索引改名为备份，最后将临时文件改名为正式索引。提交成功后才发布入队状态。主索引缺失或损坏时尝试备份，来自备份的排队项转待核对。未登记的完整 JPEG 也转待核对，用户确认后按原图保存。相册权限调用异常转待重试，后续照片继续处理。写入相册后登记失败时保留暂存并提示核对。

以下为验收要求。

1. **触发与预留**。倒计时期间只持有可取消的读秒状态。切后台、换模式、打开参考库或系统返回立即取消，读秒结束再次检查会话、相机、空间与队列容量。普通拍摄在按下时、倒计时在实际触发时冻结画幅、方向与焦段。预留一个有界槽位并生成 `shotId`，原生失败释放槽位并明确提示。
2. **持久化交接**。将相机临时文件移入受控的持久目录，内存 Photo 需先写成文件。按 `shotId` 校验文件完整并提交含相对路径和冻结参数的任务记录。两者都落盘后才标为 `queued`、释放拍摄锁并允许继续拍摄。裁剪和写相册不占用拍摄锁。若交接失败则明确报错并释放锁，尽量保留已有文件供恢复，不能宣称已保存或可恢复。
3. **后台处理**。按 `queued → processing → saved | retryable | needsCheck` 处理，合并相册权限请求。裁剪失败保留原画幅并告知。拒权或明确写入失败转待重试。只有系统相册写入成功且结果已登记，才显示已保存。
4. **恢复与去重**。启动按 `shotId` 对账任务、文件和已有写入凭据。落盘中断的孤立文件单独核对，任务缺文件明确报错。相册可能已写入但结果未登记时转 `needsCheck`，优先用已有资源标识核实，无法确认时提示可能重复，不自动重写。仅清理已确认保存或用户明确放弃的暂存。分析帧与参考库的清理逻辑不能访问拍照暂存目录。

## 六、双端平台策略与早期 iOS 验证

**策略：Android 主力跑通，iOS 早期验证防翻车，优先统一双端 ONNX 推理栈。**

| 能力 | Android（主力开发端） | iOS（GitHub Actions + Sideloadly 自签） | 失败回退 |
| --- | --- | --- | --- |
| 实时姿态 | MediaPipe full 基线，实时 lite 通过后可选 | Apple Vision `VNDetectHumanBodyPoseRequest`（标注近似点，只比对共同可见关节） | 仅做构图与原图叠影 |
| 场景检索 | ONNX Runtime（`mobileclip_s0_vision.onnx`） | **Phase 1 清理无效下载**；Phase 2.5 可选验证 **ONNX Runtime Mobile + CoreML EP** 复用同一 `.onnx`（备选 Apple 官方 Core ML MobileCLIP） | 手选参考，不伪造自动推荐 |
| 构图增强（Phase 2） | 对照 Android CPU 与设备可用的 ONNX 后端，先只记录后展示 | 2.5 可试 CoreML EP，单独核对算子分区、回退与真实耗时 | 关闭构图框，保留几何规则 |
| 实时帧 | 预览快照，内存帧加速可选 | Frame Output 与 Worklets 必需 | 暂停识别，保留普通拍照 |

- **Android ARM64 测试包（Phase 1）** 由本地和 [android-apk.yml](../.github/workflows/android-apk.yml) 共用 [构建脚本](../app/scripts/build_android.py)。[清单](../app/scripts/android-models.json)固定 MediaPipe Pose Full 与 MobileCLIP-S0 视觉模型哈希。下载缓存、Expo 生成资源与成品内的 `assets/frameline-models/` 三处必须一致。Release 还要包含 JS、MediaPipe 和 ONNX Runtime 原生库。[R8 保留规则](../app/modules/frameline-vision/android/consumer-rules.pro)保护 ONNX Runtime 通过 JNI 访问的类和成员。校验签名和包名后输出到 `dist/android/`，调试证书仅供内部验证。详见[打包手册](../app/README.md#android-apk)。
- **早期无签名 IPA 冒烟（Phase 1）**：鉴于依赖版本较新（RN 0.88 + Expo 58 + VisionCamera v5），在 Phase 1 通过 [ios-ipa.yml](../.github/workflows/ios-ipa.yml) 在 `macos-26`、Xcode 26.6 Runner 生成无签名 `Release` `.ipa`，并用 Windows **Sideloadly** 自签装入主力 iPhone，尽早暴露 Pod / Nitro / Skia 链接问题，绝不拖到最后验收。
- **清理 [FramelineVisionModule.swift](../app/modules/frameline-vision/ios/FramelineVisionModule.swift) 遗留问题**：立即移除 iOS 上对 `pose_landmarker_full.task` 的无意义下载，并在模型缺失时准确回报能力状态。
