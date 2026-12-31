# 定格线（FrameLine）· v1.0 精简开发与验收计划

> **目标与定位**：单人自用 + 开源展示，最快交付一台出门真正好用的离线引导相机 v1.0。代码基线为 `7453973`。本文维护[功能现状](#status)、[4 阶段路线图](#roadmap)、[已复现基线问题](#evidence)与[真机验收清单](#release)。
>
> **核心策略调整**：将「自训端侧路线 D 模型、大规模人工标注与 ShutterMuse 知识蒸馏」从 v1.0 拆出至 **v1.5 / v2.0 独立研究线**（详见 [MODEL_TRAINING.md](MODEL_TRAINING.md)）。v1.0 采用 **修复后的几何规则 + 现成预训练构图裁剪模型（GAIC/CACNet ONNX）+ MediaPipe/Vision + MobileCLIP + 高体感手机交互（参考原图叠影、姿势镜像翻转、倒计时）**，用最高性价比完成上线。

## 一、功能现状与 4 阶段路线图

<a id="status"></a>

### 1.1 功能现状与缺口

| 功能 | 当前状态与实现依据 | v1.0 剩余工作 | 阶段 |
| --- | --- | --- | --- |
| 基础相机与权限 | 已实现预览、焦段、四画幅、曝光、干净保存；但 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 挂载即请求相册权限 | 去掉启动时相册弹窗，改为保存/导入按需请求；补 3s/10s 倒计时 | Phase 0～1 |
| 连续拍摄与保存队列 | 部分实现，当前 `capturingRef` 覆盖拍照+裁剪+写相册 | 快门与后台有界保存队列解耦，支持连拍、状态反馈、失败重试与重启恢复 | Phase 1 |
| 人像引导与帮拍体验 | 部分实现。[portraitFsm.ts](../app/src/engine/portraitFsm.ts) 存在滞回重叠，`cafe-03` 无可比关节卡死 | 修滞回与零关节退出；轮廓低透明常驻 + 口令化文案 + 一键水平镜像翻转 + Skia 双层描边 | Phase 0～1 |
| 三模式与精简布局 | 待开发，当前仅人像/风景，底部控件偏多 | 上线 `智能 / 人像 / 风景` 三模式；参考库挪至快门右侧，辅助线挪至顶栏；长按预览统一为锁 AE/AF | Phase 1 |
| 参考复刻与导入 | 已实现内置 28 张模板、个人包、相册导入与合影选人；缺场景模型阻断导入 | Phase 1 上线**参考原图半透明叠影（Ghost Overlay + 透明度滑条 + 按住对比）**；Phase 2 支持缺模型纯手动参考入库与补齐 28 张模板景别 | Phase 1～2 |
| 实时性能与内存帧 | 部分实现，三处各自 `takeSnapshot()` 落盘 JPEG；Android 实时加载 `full` 姿态模型 | 合并统一采样器，启用 VisionCamera v5 内存帧（保留快照回退）；Android 实时切 `pose_landmarker_lite.task` | Phase 1 |
| 预训练构图增强 | 待开发（原路线 D 拆出 v1.0） | 接入公开预训练轻量候选框构图模型（GAIC/CACNet 导 ONNX），输出「保持/建议微调区域」；切头由几何规则兜底 | Phase 2 |
| 拍后查看与深度点评 | 部分实现，已有缩略图与主动单帧请求 | 补保存状态/重试；深度点评增加发送前确认、取消，API Key 迁入系统安全存储 | Phase 1～2 |
| 双端平台与推理栈 | Android 支持 MediaPipe + ONNX；iOS 用 Apple Vision，但 [FramelineVisionModule.swift](../app/modules/frameline-vision/ios/FramelineVisionModule.swift) 存在无效下载且缺场景模型 | Android 主力跑通；Phase 1 清理 iOS 无效下载并完成 EAS 基础构建冒烟；Phase 2 评估双端统一 ONNX Runtime Mobile（CoreML EP） | Phase 1～3 |
| A/B 既有脚本修复 | 已有 Colab 脚本，但存在 1～5 分量纲与训练内评估泄漏 bug | 修复 `encode_cadb.py` 与 `route_b` 评估 bug，留作干净对照（不阻塞 v1.0 手机端） | Phase 0 |
| 路线 D 自训、蒸馏、动作头、语音/连拍 | 仅设计，已从 v1.0 剥离 | 归入 v1.5 / v2.0 独立研究线，详见 [MODEL_TRAINING.md](MODEL_TRAINING.md) | v1.5+ |

<a id="roadmap"></a>

### 1.2 v1.0 四阶段排期（单人务实节奏）

| 阶段 | 定位 | 核心目标 | 完成标志 |
| --- | --- | --- | --- |
| [Phase 0 · 修痛点](#stage-0) | P0 · 基线修复 | 修复已复现的滞回跳步、`cafe-03` 卡死、启动弹相册权限与训练脚本 bug | 新增回归单测全绿，启动不再乱弹相册权限 |
| [Phase 1 · 好用相机](#stage-1) | P0 · 核心可用 | 快门保存解耦、精简布局与无歧义手势、三模式、参考叠影/镜像翻转/倒计时、轮廓常驻、内存帧 + `lite` 姿态、iOS EAS 早期冒烟 | Android 可出门日常实拍连拍不卡；iOS EAS 预览包能装能拍 |
| [Phase 2 · 构图增强](#stage-2) | P0 · 体验跃升 | 接入预训练 GAIC/CACNet 候选框 ONNX、评估双端共享 ONNX Runtime Mobile、补齐模板景别与遮挡保轨迹、缺模型手动导入、点评确认与安全存储 | 预训练构图模型在真实取景中有效不扰民，异常时无感回退规则 |
| [Phase 3 · 真机收口](#stage-3) | P0 · v1.0 交付 | Android 30 分钟实拍压测、iOS EAS 预览包实机走查、无网/损坏回退演练、开源文档与 Demo 整理 | 通过核心 8 项真机用例，按双端实测结果发布 v1.0 |

<a id="evidence"></a>

## 二、已复现的基线问题（来自代码实测 `7453973`）

以下问题已经通过脚本复现，是 Phase 0 优先修复的直接依据：

### 2.1 人像引导反复退回与零关节卡死

用 28 张内置模板关键点构造水平偏移输入，调用 [observePerson](../app/src/engine/portrait.ts) 与 [stepPortraitFsm](../app/src/engine/portraitFsm.ts)（每 100 ms 步进，持续 4 秒）：

| 对照场景 | 实测结果 | 根因 |
| --- | --- | --- |
| 28 张模板自匹配 | 27 张进 `clean`，`cafe-03` 永久卡在姿势阶段 | `cafe-03` 按 0.35 阈值统计仅有 **0 组**可比关节，缺少安全跳过路径 |
| 上述 27 张右移 0%、1%、1.9% | 27/27 正常进入姿势阶段 | — |
| 同样 27 张右移 2%、3% | **0/27** 进入姿势阶段，但末帧仍判构图达标 | 归一化误差已除以 `0.14`，状态机又拿归一化值与 `0.14` 比较，真实退出边界变成 `0.14×0.14 = 1.96%`，与 `6%` 进入条件重叠 |

28 张内置模板的现状统计：场景分布为街头/户外/咖啡馆/夜景各 7 张，但实际景别为 **半身 16、全身 12、环境人像 0、特写 0**；排除自身做 MobileCLIP 场景检索，Top-1 同场景 21/28（75%）、Top-3 包含同场景 27/28（96.4%，街头与咖啡馆混淆最多）。

### 2.2 其他已核实的实现缺口

1. **三处独立抽帧竞争**：[usePortraitVision.ts](../app/src/engine/usePortraitVision.ts)、[useLandscapeGuidance.ts](../app/src/engine/useLandscapeGuidance.ts) 与 [usePreviewBrightness.ts](../app/src/camera/usePreviewBrightness.ts) 各自调用 `takeSnapshot()` 落盘 JPEG。
2. **启动即索要相册权限**：[CameraScreen.tsx](../app/src/camera/CameraScreen.tsx#L384-L401) 挂载即弹窗请求相册权限。
3. **iOS 原生模块冗余下载**：[FramelineVisionModule.swift](../app/modules/frameline-vision/ios/FramelineVisionModule.swift) 实际使用 Apple Vision，却仍在 `prepareInternal` 尝试下载 MediaPipe `.task` 与 ONNX 模型，且 Core ML 场景模型 URL 为空。
4. **训练对照脚本 bug**：[encode_cadb.py](../tools/training/route_a/encode_cadb.py) 把 1～5 分制的 1 分和 5 分都映射成 `1.0` 且缺失填 `0.7`；[route_b/train.py](../tools/training/route_b/train.py) 在训练样本自身上算 Recall@3。

---

## 三、分阶段任务明细

<a id="stage-0"></a>

### Phase 0　修复基线痛点（P0）

- [ ] **0.1 修复人像滞回重叠**：保留原始物理量（横向中心偏差、身高占比误差、头顶留白误差、手机水平倾角、关节角偏差），分别判定进入与退出条件，移除二次阈值计算。初始阈值沿用：横向中心 `≤6% / >14%`、身高占比 `≤12pp / >20pp`、头顶留白 `≤4pp / >8pp`、水平 `≤1.2° / >2.6°`、关节角 `≤22° / >32°`。在 [portrait.test.ts](../app/src/engine/portrait.test.ts) 与 [portraitFsm.test.ts](../app/src/engine/portraitFsm.test.ts) 中固化 `1.9% / 2% / 3% / 10% / 15%` 回归用例。
- [ ] **0.2 修复不可比模板卡死**：统计模板可用关节组；0 组（固化 `cafe-03` 用例）或实时持续不可测时，构图达标后安全结束并标「仅参考构图」，不卡在姿势阶段。
- [ ] **0.3 移除挂载期相册权限弹窗**：从 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 启动流程移出相册权限请求，改为拍照保存与相册导入时按需触发。
- [ ] **0.4 修复 A/B 既有脚本 bug**：修正 [encode_cadb.py](../tools/training/route_a/encode_cadb.py) 显式量纲归一化 `(s - min)/(max - min)` 与缺失隔离；修正 [route_b/train.py](../tools/training/route_b/train.py) 分组留出与多正例指标，确保 `python -m pytest tests training/tests` 全绿。

<a id="stage-1"></a>

### Phase 1　可用好用的手机相机与核心交互（P0）

#### 1.1 快门与保存队列解耦
- [ ] 将拍照互斥锁仅限原生拍照在途期间，拿到照片后立即释放快门锁，转入后台有界保存队列（如上限 6 张）完成裁剪与写相册。
- [ ] 冻结按下快门瞬间的画幅、方向与焦段，防止保存期间切画幅或转屏污染旧照片。
- [ ] M06 展示「处理中 / 已保存 / 待重试」状态，相册拒权或写盘失败保留临时文件供重试，重启可恢复未完成任务。

#### 1.2 精简布局、无歧义手势与高体感功能
- [ ] **布局重排**：顶栏放置「倒计时（关/3s/10s）、画幅、👁辅助线、⋮更多」；底部缩减为 3 层（焦段条 + 方案条 + `智能 / 人像 / 风景` 模式栏 + `最近照片 / 快门 / 参考库` 主操作栏）。
- [ ] **无歧义手势**：长按预览任意处统一 = 锁定 AE/AF；长按顶栏 👁 辅助线图标 = 按住期间临时纯取景，松手恢复。
- [ ] **参考原图半透明叠影（Ghost Overlay）**：进入参考复刻后支持一键切「原图叠影 / 轮廓引导」，带 10%～60% 透明度滑条与按住对比原图，允许轻量缩放/拖动轮廓贴合现场。
- [ ] **一键水平镜像翻转（⇄ 翻转）**：人像模板与参考图均支持水平镜像翻转，同步翻转目标落点、33 点轮廓（交换左右对称关节）与提示方向。
- [ ] **人像低透明常驻轮廓 + 口令化文案 + Skia 双层描边**：进入人像方案即以 ~25% 透明度柔和预显轮廓，文字仍按「先构图、后姿势」一次只说一句可直接念给被拍者的口令；Skia 线框全部加暗色外描边防强光隐身。
- [ ] **3s / 10s 倒计时**：读秒大字显示，中途点按随时取消。

#### 1.3 三模式分流、统一帧通道与 iOS 早期冒烟
- [ ] **智能模式分流**：实现稳定滞回分流（点人锁人像、点静物锁风景、稳定单主角进人像、稳定无人进风景、路人穿行不切模式、不可靠时 `unknown` 保持安静）；兼容旧 `frameline.captureMode` 偏好迁移（新装默认智能，老安装保留原偏好）。
- [ ] **统一采样 + 内存帧 + `lite` 姿态**：合并三处 `takeSnapshot` 为统一串行调度器；优先基于 VisionCamera v5 `useFrameOutput` + Nitro 跑通原生内存帧（保留快照开关回退）；Android 实时姿态改用 `pose_landmarker_lite.task`，相册导入按需用 `full`。
- [ ] **iOS 早期 EAS 冒烟**：清理 [FramelineVisionModule.swift](../app/modules/frameline-vision/ios/FramelineVisionModule.swift) 对 `.task` 和 `.onnx` 的无效下载，跑通一次 `eas build --platform ios --profile preview` 并安装到主力 iPhone 验证预览、拍照、Apple Vision 与 Skia。

<a id="stage-2"></a>

### Phase 2　构图增强、参考库补齐与深度点评（P0 / v1.0 增强）

#### 2.1 接入预训练轻量候选框构图模型（替代 v1.0 自训路线 D）
- [ ] 选型并导出开源预训练轻量构图裁剪模型（优先 `GAIC` Grid-Anchor-based Image Cropping 或 `CACNet` 导 ONNX，目标体积 10～25 MB、端侧单帧 < 80 ms），验证 Python 与 Android ONNX 输出数值一致。
- [ ] 实现 [TECH_DESIGN.md](TECH_DESIGN.md#analyzer) 中的 `IFramingEvaluator`：输入旋正补边后的完整有效画幅，对当前目标画幅的 50～80 个候选框与整图同时打分；几何规则先拦切头/切脚/歪斜，再由 `bestCropScore - fullFrameScore` 决定 `keep`（安静）或 `refine`（画出建议框）。
- [ ] 先在测试机上以诊断模式对比规则与预训练模型效果，确认不乱跳、不裁切人像头脚、发热可控后正式启用，保留设置内一键开关回退。

#### 2.2 双端统一推理评估与体验补齐
- [ ] **iOS 统一 ONNX 验证**：尝试在 iOS 集成 `onnxruntime-objc`（开启 CoreML Execution Provider），若构建顺利且性能达标，双端直接共享 `mobileclip_s0_vision.onnx` 与构图模型 `.onnx`（若遇兼容阻塞，iOS 场景检索切 Apple 官方 Core ML MobileCLIP，构图模型标记 Android 先行）。
- [ ] **主体遮挡保轨迹**：参考 `AI-Camera` 的 `SubjectTracker`，短暂遮挡（≤3 秒）保留原主角轨迹不跳路人，超时再提示重选。
- [ ] **模板与导入完善**：把 28 张内置模板补齐环境人像与特写（不再为 0 张）；相册导入支持缺场景模型时存入「纯手动参考（支持原图叠影）」，绝不写零向量；多帧水平仪与可选轻量天空/水面分割边界分离（无可靠边界绝不伪造地平线达标）。
- [ ] **深度点评收尾**：M08 加入冻结单帧 + 发送前确认弹窗 + 取消与旧请求隔离；API Key 迁至 `expo-secure-store` 并清理旧明文。

<a id="stage-3"></a>

### Phase 3　v1.0 真机验收与开源收口（P0）

- [ ] **Android 主力端压测**：完成下节 T01～T08 全部走查 + 30 分钟连续取景与间歇连拍压测，记录采样 P50/P95、快门到保存耗时、内存与温升；确认模型缺失/损坏与断网均可正常拍照。
- [ ] **iOS EAS 预览包验收**：在主力 iPhone 上实测 T01～T08，如实记录 iOS 与 Android 的能力差异（例如近似关节、构图模型/场景模型支持情况）。
- [ ] **开源收口**：核对模板素材与预训练权重的开源许可；同步 [README.md](../README.md) 实测结果、截图/GIF 演示与 Windows + Android / EAS iOS 构建步骤；将所有未纳入 v1.0 的能力明确标注在 v1.5+ 路线图中。

---

<a id="release"></a>

## 四、v1.0 精简验收清单

### 4.1 放行底线（四条硬标准）

- [ ] **随时可拍不丢图**：连按快门不卡死、保存期间转屏/切画幅不影响成片、成片绝对不含任何辅助线或叠影、写盘失败可重试。
- [ ] **引导稳且帮得上忙**：原 28 张模板自匹配与 `2%/3%` 偏移不再反复跳步，`cafe-03` 安全结束；人像翻转、参考叠影、3s/10s 倒计时顺手好用。
- [ ] **性能与离线可靠**：断网冷启动、模型缺失或损坏时正常取景拍照；隐藏辅助或切后台立即停推理，无临时文件堆积。
- [ ] **隐私边界清晰**：未点深度点评确认发送前网络请求为 0；API Key 不以明文存普通存储或日志。

<a id="mobile-tests"></a>

### 4.2 核心真机走查用例（T01～T08）

| 用例 | 操作步骤 | 通过标准 |
| --- | --- | --- |
| **T01 权限与启动** | 新装拒绝相机后再去设置开启；升级已有偏好安装 | 新装不弹相册权限且默认智能；升级保留原模式；返前台自动恢复预览 |
| **T02 拍摄与队列** | 连续快速按快门 5 次 + 拍完立刻切画幅/转屏 + 开启 3s 倒计时中途取消 | 每次快门快速释放；成片画幅与按下瞬间一致且干净无辅助线；取消倒计时不误拍 |
| **T03 布局与手势** | 点按对焦、拖小太阳调曝光、长按空白锁 AE/AF、长按顶栏 👁 临时纯取景 | 无手势串扰；长按预览永远锁 AE/AF；隐藏辅助后停止后台推理 |
| **T04 人像帮拍全流程** | 智能模式点选朋友 → 调整构图 → 观察低透明常驻轮廓 → 一键 ⇄ 翻转 → 路人穿行 | 构图达标不反复退回，口令清晰，翻转方向同步正确，路人不抢主角 |
| **T05 参考叠影与导入** | 快门右侧进参考库 → 导入合影选一人 & 导入无人风景 → 切原图叠影调透明度 → 退出参考 | 叠影清晰、按住对比流畅、缺场景模型不阻断导入；退出后恢复原模式 |
| **T06 Phase 2 构图模型** | 对比好构图与偏斜/杂乱构图画面；模拟关闭/删除构图模型文件 | 好构图保持安静，明显可微调画面给出合理框且不切头；模型缺失无感回退规则 |
| **T07 深度点评隐私** | 断网点点评；联网打开点评后取消；确认发送一张后立刻切图 | 未确认前不发请求；取消与迟到响应不污染界面；Key 已安全存储 |
| **T08 续航与双端验证** | Android 30 分钟实拍压测 + iOS EAS 预览包全链路走查 | 无 OOM/崩溃/临时文件泄漏，发热可触发降载，双端差异如实记录 |

### 4.3 自动化回归命令

- App 端（`app/` 目录）：`npm run typecheck`、`npm test`（新增单测需同步登记到 [package.json](../app/package.json) 的 `test` 脚本）
- 工具端（`tools/` 目录）：`python -m pytest tests training/tests`

---

## 五、v1.5 / v2.0 进阶方向（不阻塞 v1.0）

完成 v1.0 并积累一定真实个人实拍样本后，按兴趣与痛点选做：
1. **模型自训与微调**：基于 [MODEL_TRAINING.md](MODEL_TRAINING.md)，在预训练候选框架构上做个人审美微调，或验证 ShutterMuse 蒸馏与真实机位动作头。
2. **个人偏好与本地重排**：按收藏/选用记录在本地微调参考排序（Masked Pooling 去人像背景特征，避免重型端侧背景修复）。
3. **拍摄扩展**：前置自拍、远距离语音口令播报、本地连拍选片与生成式姿势建议。
