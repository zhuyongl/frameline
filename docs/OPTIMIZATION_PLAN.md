# 定格线（FrameLine）· v1.0 精简开发与验收计划

> **目标与定位**：单人自用 + 开源展示，最快交付一台出门真正好用的离线引导相机 v1.0。以 `5d14bfb` 为修复前基线，Phase 0 代码、单测与真机验收已完成，AI 深度点评已在真机验收后移除。本文维护[功能现状](#status)、[4 阶段路线图](#roadmap)、[已复现基线问题](#evidence)与[真机验收清单](#release)。
>
> **交付策略**　v1.0 先保证几何规则、MediaPipe / Vision、MobileCLIP、参考叠影、镜像翻转和倒计时可用。Phase 2 先评估预训练构图模型，通过实测再按平台启用。路线 D 自训、大规模标注与教师蒸馏保留在 v1.5 / v2.0 [独立研究线](MODEL_TRAINING.md#student)。

先看[开发与模型迭代流程图](DEVELOPMENT_FLOW.md)，了解 v1.0 发布条件、预训练模型取舍和后续自训流程。

## 一、功能现状与 4 阶段路线图

<a id="status"></a>

### 1.1 功能现状与缺口

| 功能 | 当前状态与实现依据 | v1.0 剩余工作 | 阶段 |
| --- | --- | --- | --- |
| 基础相机与权限 | 已实现预览、焦段、四画幅、曝光、3s/10s 倒计时与 [PermissionGate](../app/src/overlay/PermissionGate.tsx) 前置说明 | 真机确认全新安装和拒权/设置恢复路径 | Phase 0～1 |
| 连续拍摄与保存队列 | 已实现 [captureQueueCore.ts](../app/src/camera/captureQueueCore.ts) / [captureQueue.ts](../app/src/camera/captureQueue.ts) 与 M06 [RecentShotsModal](../app/src/overlay/RecentShotsModal.tsx)，先落盘再解耦释放快门锁 | 真机验证磁盘满、中断重启对账与并发写盘 | Phase 1 |
| 人像引导与帮拍体验 | 已实现低透明常驻轮廓、Skia 双描边、口令化文案、水平镜像翻转（⇄ 翻转）与「跳过姿势」 | 真机确认强光可见度与帮拍体验 | Phase 0～1 |
| 三模式与精简布局 | 已上线 `智能 / 人像 / 风景` 三模式、顶栏 4 键、底部 3 行控制区、M07 [SettingsModal](../app/src/overlay/SettingsModal.tsx) 与长按无歧义手势 | 真机确认单手可达性与智能分流体感 | Phase 1 |
| 参考复刻与导入 | 已上线 [GhostOverlay](../app/src/overlay/GhostOverlay.tsx)（28% 默认透明度、15%~60% 预设、按住对比、拖动缩放、异画幅建议、本地副本清理与 M04 删除确认） | Phase 1 验证缺场景模型时手动入库，Phase 2 补齐模板景别与向量补算 | Phase 1～2 |
| 实时性能与内存帧 | 已接入 [useUnifiedVision](../app/src/engine/useUnifiedVision.ts) 串行调度和 iOS 帧输出，已移除三入口竞争 | 真机压测 3～5 Hz 吞吐、按需试测 Android 内存帧（P1）与 `lite`/`full` 姿态对照 | Phase 1 |
| 预训练构图增强 | 待开发。CACNet、GAIC 仍是候选 | 先验证原版，再做转换、Android 实测与规则融合。未通过则关闭模型，保留拍摄与手动参考 | Phase 2.0～2.5 |
| 拍后查看 | 已上线 M06 最近拍摄队列状态（排队中/保存中/已保存/待重试/待核对）与失败重试（已移除 AI 深度点评） | 真机验证权限拒权恢复重存 | Phase 1 |
| 双端平台与推理栈 | Android 支持 MediaPipe + ONNX；已清理 [FramelineVisionModule.swift](../app/modules/frameline-vision/ios/FramelineVisionModule.swift) 无效下载；已配置 [ios-ipa.yml](../.github/workflows/ios-ipa.yml) | Android 实测 Phase 1；通过 GitHub Actions + Sideloadly 在主力 iPhone 完成冒烟；Phase 2 评估双端 ONNX Runtime Mobile | Phase 1～3 |
| A/B 训练脚本 | 已支持来源量纲、同源分组、独立留出和多正例指标 | 真实数据按[分组清单](../tools/training/README.md#groups)重新提取和评估，保留为对照 | Phase 0 |
| 路线 D 自训、蒸馏、动作头、语音/连拍 | 仅设计，已从 v1.0 剥离 | 归入 v1.5 / v2.0 独立研究线，详见 [MODEL_TRAINING.md](MODEL_TRAINING.md) | v1.5+ |

<a id="roadmap"></a>

### 1.2 v1.0 四阶段排期（单人务实节奏）

| 阶段 | 定位 | 核心目标 | 完成标志 |
| --- | --- | --- | --- |
| [Phase 0 · 修痛点](#stage-0) | P0 · 基线修复 | 修复已复现的滞回跳步、`cafe-03` 卡死、启动弹相册权限与训练脚本 bug | 新增回归单测全绿，启动不再乱弹相册权限 |
| [Phase 1 · 好用相机](#stage-1) | P0 · 核心可用 | 快门保存解耦、三模式、参考叠影、镜像翻转、倒计时、轮廓常驻、双端实时帧源、Android 可选内存帧加速（P1）与 lite 对照、iOS IPA 自签冒烟 | Android 可持续拍摄，iPhone 通过无签名 IPA 自签可装能拍。双端须有有效实时帧，分析异常时保留拍照 |
| [Phase 2 · 构图增强](#stage-2) | P0 · 2.0～2.4 与并行功能，P1 · 2.5 | 候选复现、转换、Android 对照、阈值校准。并行完成模板、轨迹与手动导入 | 每个候选有启用或停用证据，基础功能不依赖权重。选入的增强项通过对应平台验证 |
| [Phase 3 · 真机收口](#stage-3) | P0 · v1.0 交付 | Android 30 分钟实拍压测、iOS Sideloadly 预览包实机走查、无网/损坏回退演练、开源文档与 Demo 整理 | 通过核心 8 项真机用例，按双端实测结果发布 v1.0 |

<a id="evidence"></a>

## 二、已复现的基线问题（历史实测 `7453973`，源码定位按 `5d14bfb`）

以下为修复前的复现记录。修复后的结果见 [Phase 0 回归记录](#stage-0)。

### 2.1 人像引导反复退回与零关节卡死

用 28 张内置模板关键点构造水平偏移输入，调用 [observePerson](../app/src/engine/portrait.ts) 与 [stepPortraitFsm](../app/src/engine/portraitFsm.ts)（每 100 ms 步进，持续 4 秒）：

| 对照场景 | 实测结果 | 根因 |
| --- | --- | --- |
| 28 张模板自匹配 | 27 张进 `clean`，`cafe-03` 永久卡在姿势阶段 | `cafe-03` 按 0.35 阈值统计仅有 **0 组**可比关节，缺少安全跳过路径 |
| 上述 27 张右移 0%、1%、1.9% | 27/27 正常进入姿势阶段 | — |
| 同样 27 张右移 2%、3% | **0/27** 进入姿势阶段，但末帧仍判构图达标 | 归一化误差已除以 `0.14`，状态机又拿归一化值与 `0.14` 比较，真实退出边界变成 `0.14×0.14 = 1.96%`，与 `6%` 进入条件重叠 |

28 张内置模板的现状统计：场景分布为街头/户外/咖啡馆/夜景各 7 张，但实际景别为 **半身 16、全身 12、环境人像 0、特写 0**；排除自身做 MobileCLIP 场景检索，Top-1 同场景 21/28（75%）、Top-3 包含同场景 27/28（96.4%，街头与咖啡馆混淆最多）。

### 2.2 其他已核实的实现缺口

1. **三处独立抽帧竞争（已修）**。相机页面通过 [useUnifiedVision.ts](../app/src/engine/useUnifiedVision.ts) 串行调度亮度、人像和风景分析，吞吐与发热待真机验证。
2. **挂载期自动弹权限（已修）**。M01 说明相机用途，保存和相册导入按需请求权限。
3. **iOS 冗余下载（已修）**。[原生模块](../app/modules/frameline-vision/ios/FramelineVisionModule.swift) 使用 Apple Vision，已移除无效下载，仍需安装验证。
4. **训练对照脚本历史问题（已修）**。旧版 [encode_cadb.py](../tools/training/route_a/encode_cadb.py) 把 1～5 分制的 1 分和 5 分都映射成 `1.0` 且缺失填 `0.7`；[route_b/train.py](../tools/training/route_b/train.py) 在训练样本自身上算 Recall@3。

---

## 三、分阶段任务明细

<a id="stage-0"></a>

### Phase 0　修复基线痛点（P0）

下列勾选表示代码与本地回归完成。设备和真实数据验证单列。

- **人像回放**。将 28 张内置模板的观测中心分别平移 0%、1.9%、2%、3%，每 100 ms 一帧，共 4 秒。四组均为 28/28 进入 `clean`。其中 `cafe-03` 只确认构图，不发姿势成功震动。已对齐后偏移 10% 保持，偏移 15% 持续 600 ms 重新引导。
- **本地验证**。App 单元测试（含 [libraryPermission.test.ts](../app/src/camera/libraryPermission.test.ts) 对按需授权与永久拒权跳转设置逻辑的覆盖）、TypeScript 检查和训练工具单元测试（含 `encode_cadb.py` 多余/错配评分行校验）均通过。A/B 各完成演示和分组样本 CPU 单轮试跑，未使用真实照片，不能据此判断准确率。
- [x] **真机已确认**。已完成 Android 真机实测与验收（并在真机体验后移除实用性有限的 AI 点评功能）。后续若调整权限或状态机，仍需按同样步骤回归。


- [x] **0.1 修复人像滞回重叠**：保留原始物理量（横向中心偏差、身高占比误差、头顶留白误差、手机水平倾角、关节角偏差），分别判定进入与退出条件，移除二次阈值计算。初始阈值沿用：横向中心 `≤6% / >14%`、身高占比 `≤12pp / >20pp`、头顶留白 `≤4pp / >8pp`、水平 `≤1.2° / >2.6°`、关节角 `≤22° / >32°`。在 [portrait.test.ts](../app/src/engine/portrait.test.ts) 与 [portraitFsm.test.ts](../app/src/engine/portraitFsm.test.ts) 中固化 `1.9% / 2% / 3% / 10% / 15%` 回归用例。
- [x] **0.2 修复不可比模板卡死**：统计模板可用关节组；0 组（固化 `cafe-03` 用例）或构图定位仍可用、实时关节持续 1.2 秒不可测时，构图达标后安全结束并标「仅参考构图」，不卡在姿势阶段。
- [x] **0.3 移除挂载期相册权限弹窗**：从 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 启动流程移出相册权限请求，改为拍照保存与相册导入时按需触发，并在永久拒权（`!canAskAgain`）时提供「打开系统设置」入口；在 [libraryPermission.test.ts](../app/src/camera/libraryPermission.test.ts) 固化权限流转单测。
- [x] **0.4 修复 A/B 基线**。按来源声明的量纲归一化 [CADB 分数](../tools/training/route_a/encode_cadb.py)，隔离缺失值。A 的编码结果保留 `group_id`，按[共用清单](../tools/training/common/groups.py)留出完整组。[训练](../tools/training/route_a/train.py)中仅在各自集合内派生样本对，演示也不得把验证行用于训练。B 按会话与原图分组，独立评估多正例 Hit@3 和 Recall@3。两路都要测试同源裁剪、近重复和训练验证交集为零。

<a id="stage-1"></a>

### Phase 1　可用好用的手机相机与核心交互（P0）

> Phase 1 已接入并通过本地回归（App 129 项，IPA 脚本 2 项，工具及训练脚本 32 项）。勾选表示代码已实现，阶段验收仍需完成以下真机项目。

- [ ] **Android 保存与交互**。连续按快门直至 6 个槽位占满，验证拒权恢复、低空间拦截与索引写入中断。重启后核对未登记原图和相册写入结果未知的照片，确认不重复写入。检查倒计时切后台、停相机和打开参考库均取消。
- [ ] **智能模式与性能**。交替拍摄单人、空镜和多人，检查检测失败时不切风景、点空白只对焦、长按不换主体。打开性能压测浮层，记录实际采样频率、耗时与发热。

#### 1.1 快门与保存队列解耦
- [x] 代码与单测（[captureQueueCore.test.ts](../app/src/camera/captureQueueCore.test.ts)）已就绪：原生拍摄后先拷贝暂存到独立持久化目录并落盘队列索引，再释放快门锁；`crop` 与相册写入在后台有界队列（上限 6 张）串行执行。待真机验证：交接失败、磁盘满与队列满边界。
- [x] 普通拍摄在按下快门时冻结画幅、方向与焦段，倒计时在读秒结束实际触发时冻结；后续切画幅或转屏不影响已入队照片。
- [x] M06 [RecentShotsModal.tsx](../app/src/overlay/RecentShotsModal.tsx) 已实现排队中 / 保存中 / 已保存 / 待重试 / 待核对状态与失败重试 / 放弃 / 跳系统设置，并在冷启动时自动执行 `reconcileOnRestart`（`processing` 转 `needsCheck` 防重复写相册）。待真机模拟中断对账。

#### 1.2 精简布局、无歧义手势与高体感功能
- [x] **布局重排**：顶栏已配置「定时（关/3s/10s）、画幅、👁 辅助线、⋮ 更多」；焦段条置于取景区下沿，底部 3 行为（方案条 + `智能 / 人像 / 风景` 三模式 + `最近照片 / 快门 / 参考库`）。
- [x] **无歧义手势**：[previewGesture.ts](../app/src/camera/previewGesture.ts) 与 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 已固定为长按预览锁定 AE/AF，长按顶栏 👁 仅临时纯净预览、松手恢复。
- [x] **参考叠影**：[processPhoto.ts](../app/src/import/processPhoto.ts) / [persistImported.ts](../app/src/import/persistImported.ts) 已生成去定位的 ≤1280px 本地 JPEG 副本并支持删除清理；[GhostOverlay.tsx](../app/src/overlay/GhostOverlay.tsx) 已实现 28% 默认叠影、15%～60% 快速档位、按住对比、拖动缩放微调、轮廓/叠影切换与异画幅 1-tap 切换建议。
- [x] **一键水平镜像翻转（⇄ 翻转）**：[mirror.ts](../app/src/engine/mirror.ts) 已同步翻转 `framingSpec.cx` 与 33 点左右对称关键点，`PortraitOverlay` 同步水平镜像 SVG 轮廓，支持人像与参考图叠影。
- [x] **人像低透明常驻轮廓 + 口令化文案 + Skia 双层描边**：[PortraitOverlay.tsx](../app/src/overlay/PortraitOverlay.tsx) 与 [LandscapeOverlay.tsx](../app/src/overlay/LandscapeOverlay.tsx) 已添加暗色外描边；人像 Step 1 常驻低透明（~28%）柔和轮廓并提供 Step 2「跳过姿势」按钮与口令化引导。
- [x] **3s / 10s 倒计时**：[countdown.ts](../app/src/camera/countdown.ts) 与 [CameraScreen.tsx](../app/src/camera/CameraScreen.tsx) 已接入：拍后保留档位、冷启动归零、读秒暂停震动与引导变化，并在手动取消、切后台、切模式、开弹窗或系统返回时安全终止（绝不误拍）。

#### 1.3 三模式分流与统一帧调度
- [x] **M01 权限**：[PermissionGate.tsx](../app/src/overlay/PermissionGate.tsx) 已替换挂载期相机弹框，拒权仍可浏览 [PortraitHud](../app/src/overlay/PortraitHud.tsx) 参考库与导入流程。
- [x] **智能模式分流**：[smartRoute.ts](../app/src/engine/smartRoute.ts) 与 [intentMigration.ts](../app/src/camera/intentMigration.ts) 已实现稳定滞回分流（单人/无人防误切、多人标记点选、检测失败安全保持）与老安装偏好无损迁移。
- [x] **统一调度**。[调度器](../app/src/vision/frameScheduler.ts)与[分析入口](../app/src/engine/useUnifiedVision.ts)串行执行采样。实际帧源按平台选择，算法共享同一轮图像。

#### 1.4 GitHub Actions 与真机包校验（P0）

- [x] [工作流](../.github/workflows/ios-ipa.yml)使用 macOS 26、Xcode 26.6 和 Node 22。检查应用 Scheme、原生模块、ARM64、权限、应用标识和 Release 内置 JS，提供 SHA-256 与失败日志。
- [ ] 首次云端构建。确认默认分支包含工作流、锁文件、测试和所有新增源码，执行 Release。记录提交号、运行链接、工具链版本、归档结果和包校验值。只有产物校验通过才能进入安装验证。

#### 1.5 iOS 实时帧与 Apple Vision（P0）

- [x] [iOS 帧源](../app/src/vision/useFrameSource.ios.ts)用 Frame Output 与 Worklets 响应单次采样请求，裁剪至可见预览区域。Android 保留预览快照。缺场景模型时跳过场景编码和构图评分。
- [ ] 验证 Apple Vision 确实收到新帧。分别测试单人、多人和空镜，检查四画幅、横竖屏、前后台切换、开启参考库再返回。采样失败不能误报空镜，切换后不得显示旧结果。

#### 1.6 缺场景模型时的手动导入（P0）

- [x] 姿态检测可用时，缺场景编码器或编码失败允许保存私人参考。标记 `embeddingPending`，省略向量并排除自动检索。可选 Core ML 文件通过 Xcode 资源阶段挂载。
- [ ] 在无场景模型的 iPhone 上导入人像和风景，断网重启、手选、叠影、删除并检查系统原图。姿态模块不可用时的纯图片导入、后续补算向量留到 Phase 2。

#### 1.7 安装与离线冒烟（P0）

- [ ] 按[自签手册](../app/README.md#ios-ipa)解压并校验 IPA，用 Windows Sideloadly 安装到主力 iPhone。关闭 Metro、断网冷启动，检查权限、预览、快门、Skia、Apple Vision、手选参考和相册成片。记录续签覆盖安装后私人参考是否保留。

#### 1.8 双端验收（P0）

- [ ] 执行本阶段开头的保存、交互和性能检查。双端记录设备、系统、画幅、有效采样频率、P95 耗时、跳帧、内存与温升。3～5 Hz 是实测目标。普通相机能打开、但实时识别无有效帧，仍判未通过。
- [ ] Android 同机对比 `pose_landmarker_lite.task` 和 full 的远景、遮挡、关键点偏差、时延与发热。达标才切换，未达标保留 full。

#### 1.9 可选性能优化（P1）

- [ ] Android 评估 Frame Output 替代快照，iOS 评估直接消费像素缓冲以省去 JPEG 中转。按收益决定启用，均不阻塞 Phase 2。

<a id="stage-2"></a>

### Phase 2　构图模型选型、实拍验证与体验补齐

**P0 要求给出验证结果，不强制启用某个模型。** 从 2.0 逐项推进，某候选不满足前置条件就记录原因并停止该分支。没有候选通过时，在 2.3～2.4 验证规则路径和模型关闭后的体验，其余模型专属检查标为未执行，不得记作通过。2.5 仅优化已通过的模型，不训练新权重。若 CACNet 和 GAIC 都未通过，v1.0 用规则与手动参考交付，公开数据轻量自训留到 v1.5。Phase 1 的 iOS 基础冒烟和 Phase 3 的 iOS 真机验收仍为 P0。

| 子阶段 | 优先级 | 主要交付 | 下一步条件 |
| --- | --- | --- | --- |
| [2.0 来源与兼容性](#phase-2-0) | P0 | 权重与许可记录、输入输出和算子清单 | 有可用权重与明确试验范围 |
| [2.1 原版复现](#phase-2-1) | P0 | Python 固定样例、规则和原模型的输出 | 可重复运行，能够解释坐标和表现 |
| [2.2 转换与对齐](#phase-2-2) | P0 | 适配器、FP32 ONNX、跨端校验样例 | 与原版等价，四种画幅通过或明确关闭受限画幅 |
| [2.3 Android 实拍](#phase-2-3) | P0 | 仅记录模式、同机性能与实拍差异报告 | 有候选值得进入联合验证，否则保留规则 |
| [2.4 融合与校准](#phase-2-4) | P0 | 分流与阈值配置、盲测结果、回退演练 | 通过的平台和场景才允许展示建议 |
| [2.5 压缩与 iOS 加速](#phase-2-5) | P1 | 精度与后端对照、可选平台包 | 不达标时保留通过验收的浮点版本或关闭增强 |

<a id="phase-2-0"></a>

#### Phase 2.0 · 核实权重、许可与算子（P0）

- [ ] 逐项登记[候选模型](MODEL_TRAINING.md#pretrained)的源码提交、配置、权重来源和散列。区分本地评估、训练与随 App 分发的权限。缺分发许可的权重不得打入安装包。
- [ ] 对照代码列出输入尺寸、输出单位、锚点生成、区域算子及目标后端。CACNet 先验证 VGG16 体积、固定锚点和采样算子。GAIC 先验证 RoI 与 RoD 特征能否保真。实际大小计入所有权重文件。

<a id="phase-2-1"></a>

#### Phase 2.1 · 复现原版推理（P0）

- [ ] 在独立环境分别评估可用的 CACNet 与 GAIC。关闭随机镜像，固定版本，保留原始输入、输出、候选排序与叠图。无法复现的依赖或权重列为阻塞项。
- [ ] 先用 15～20 张获准样例覆盖横竖、四画幅、多人、边缘人物和合格构图。按[实际画幅](../app/src/camera/aspect.ts)验证比例扩展和主体保护，尤其检查 `16:9` 竖握时按 `9:16` 计算，`3:4` 和 `4:3` 不互换。对比几何规则，记录各候选能回答的问题。此批只作调试，不能证明泛化效果。

<a id="phase-2-2"></a>

#### Phase 2.2 · 输出适配与 ONNX 导出（P0）

- [ ] 按[导出协议](MODEL_TRAINING.md#export)将 CACNet 像素框还原到有效画面，单测宽高顺序、比例修正、边界与主体完整性。GAIC 保留两路区域特征和原评分头，无法等价转换则停用。改池化并重训另归研究线。
- [ ] 对照原版、包装器和桌面 ONNX 的中间结果、最终框、排序和决策，附失败样例、容差、模型清单及校验向量。先解决差异再上手机。

<a id="phase-2-3"></a>

#### Phase 2.3 · Android 真机对照（P0）

- [ ] 接入 [IFramingEvaluator](TECH_DESIGN.md#analyzer)，首次只在测试包记录差异，不改界面。用同机、同画幅、同采样负载比较规则、原模型与移动端结果，检查过期帧、旋转、画幅切换、断网、缺模型与损坏。
- [ ] 记录完整包体、加载峰值、冷启动、推理和从采样到提示的 P50/P95、快门耗时、温升、执行后端及 CPU 回退。10～25 MB 与单帧推理低于 80 ms 是初始预算，超出需说明实拍收益与取舍，不得当作已测数据。

<a id="phase-2-4"></a>

#### Phase 2.4 · 融合、校准与启用（P0）

- [ ] 按[裁决规则](TECH_DESIGN.md#decision)先检查用户选择、测量与主体完整性，再分单框和评分路径。在独立开发验证集按画幅、景别和光照校准阈值，冻结后才做留出实拍对照。
- [ ] 记录合格画面误提示、可改善画面覆盖率、切头切脚、建议可执行性、抖动及回退耗时。改善不足或关键场景劣化时关闭相应输出。验证用户手动关闭后旧结果不再显示。

<a id="phase-2-5"></a>

#### Phase 2.5 · 可选量化与 iOS 加速（P1）

- [ ] 比较 FP32、FP16、静态 INT8 的精度、体积、功耗与延迟。按[量化准入标准](MODEL_TRAINING.md#evaluation)选择版本。包括仅用 GAICD 的轻量自训在内，所有需要重训主干或评分头的工作归入 v1.5。
- [ ] iOS 独立验证 ONNX Runtime Mobile + CoreML EP，分别测构图模型与 MobileCLIP 的图分区、回退和内存。不能共用时可单独评估 Core ML，或保留 Apple Vision、可用检索和手选模板。每次替换重走 2.2～2.4 的对应平台检查。

#### 与选型并行的体验任务（P0）

这些功能不等候选权重，直接进入 Phase 3 的 T04 和 T05。

- [ ] **主体遮挡保轨迹**：参考 `AI-Camera` 的 `SubjectTracker`，短暂遮挡（≤3 秒）保留原主角轨迹不跳路人，超时再提示重选。
- [ ] **模板与导入完善**：把 28 张内置模板补齐环境人像与特写（不再为 0 张）；完善姿态模块缺失时的纯图片导入及场景向量补算；多帧水平仪与可选轻量天空/水面分割边界分离（无可靠边界绝不伪造地平线达标）。

<a id="stage-3"></a>

### Phase 3　v1.0 真机验收与开源收口（P0）

- [ ] **Android 主力端压测**：完成下节 T01～T08 全部走查 + 30 分钟连续取景与间歇连拍压测，记录采样 P50/P95、快门到保存耗时、内存与温升；确认模型缺失/损坏与断网均可正常拍照。
- [ ] **iOS 真机包验收**：在主力 iPhone（GitHub Actions Release IPA + Sideloadly 自签）上实测 T01～T08，如实记录 iOS 与 Android 的能力差异（例如近似关节、构图模型/场景模型支持情况）。
- [ ] **开源收口**：核对模板素材与预训练权重的开源许可；同步 [README.md](../README.md) 实测结果、截图/GIF 演示与 Windows + Android / GitHub Actions + Sideloadly iOS 构建步骤；将所有未纳入 v1.0 的能力明确标注在 v1.5+ 路线图中。

---

<a id="release"></a>

## 四、v1.0 精简验收清单

### 4.1 放行底线（四条硬标准）

- [ ] **随时可拍不丢图**：连按快门不卡死、保存期间转屏/切画幅不影响成片、成片绝对不含任何辅助线或叠影、写盘失败可重试。
- [ ] **引导稳且帮得上忙**：原 28 张模板自匹配与 `2%/3%` 偏移不再反复跳步，`cafe-03` 安全结束；人像翻转、参考叠影、3s/10s 倒计时顺手好用。
- [ ] **性能与离线可靠**：断网冷启动、模型缺失或损坏时正常取景拍照；隐藏辅助或切后台立即停推理，无临时文件堆积。
- [ ] **隐私边界清晰**。全流程纯端侧运行，不向任何网络服务上传照片。模型下载与资源校验单独可控。

<a id="mobile-tests"></a>

### 4.2 核心真机走查用例（T01～T08）

| 用例 | 操作步骤 | 通过标准 |
| --- | --- | --- |
| **T01 权限与启动** | 新装拒绝相机后再去设置开启；升级已有偏好安装 | 新装不弹相册权限且默认智能；升级保留原模式；返前台自动恢复预览 |
| **T02 拍摄与队列** | 连按五次，读秒时中断，保存中转屏，分别在暂存交接和系统写入前后模拟重启 | 取消不误拍。按触发参数保存，逐张有结果。已交接照片可恢复，结果未知先核对，无静默丢失或重复写入 |
| **T03 布局与手势** | 点按对焦、拖小太阳调曝光、长按空白锁 AE/AF、长按顶栏 👁 临时纯取景 | 无手势串扰；长按预览永远锁 AE/AF；隐藏辅助后停止后台推理 |
| **T04 人像帮拍全流程** | 智能模式点选朋友 → 调整构图 → 观察低透明常驻轮廓 → 一键 ⇄ 翻转 → 路人穿行 | 构图达标不反复退回，口令清晰，翻转方向同步正确，路人不抢主角 |
| **T05 参考叠影与导入** | 导入带定位测试图、合影及风景图，断网重启并切画幅，验证缺模型、旧记录和删除 | 副本和缩略图无定位，重启可用，叠影无拉伸且无自动构图框。缺模型可手动参考，删除清理副本且保留系统原图 |
| **T06 Phase 2 构图模型** | 四画幅分别回放合格、可微调、主体缺失和错误框，切模式并模拟关停、文件损坏 | 启用时建议比例正确、不误切主体，过期结果作废。未启用时验证规则与手动参考可用，模型收益标为未验收 |
| **T07 离线与异常回退** | 断网冷启动、移除或损坏模型文件、隐藏辅助与切后台 | 仍可正常取景与干净保存，零网络上传请求，隐藏/切后台立即停止推理 |
| **T08 续航与双端验证** | Android 30 分钟实拍压测 + iOS（Sideloadly 预览包）全链路走查 | 无 OOM/崩溃/临时文件泄漏，发热可触发降载，双端差异如实记录 |

### 4.3 自动化回归命令

- App 端（`app/` 目录）：`npm run typecheck`、`npm test`（新增单测需同步登记到 [package.json](../app/package.json) 的 `test` 脚本）
- 工具端（`tools/` 目录）：`python -m pytest tests training/tests`

---

## 五、v1.5 / v2.0 进阶方向（不阻塞 v1.0）

完成 v1.0 并积累一定真实个人实拍样本后，按兴趣与痛点选做：
1. **模型自训与微调**：基于 [MODEL_TRAINING.md](MODEL_TRAINING.md)，v1.5 可先用获准的 GAICD 训练轻量模型，再按需做个人审美微调，或验证 ShutterMuse 蒸馏与真实机位动作头。
2. **个人偏好与本地重排**：按收藏/选用记录在本地微调参考排序（Masked Pooling 去人像背景特征，避免重型端侧背景修复）。
3. **拍摄扩展**：前置自拍、远距离语音口令播报、本地连拍选片与生成式姿势建议。
