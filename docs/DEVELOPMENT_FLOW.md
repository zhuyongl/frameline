# 定格线 · 从相机开发到模型迭代

**当前进度**　Phase 1 的三模式、参考叠影、倒计时、统一采样与保存恢复已接入，待真机验收。1.4～1.6 已接入 IPA 校验、iOS 帧输出和缺场景模型时的手动导入。1.7～1.8 已配置 [Android 本地和云端打包](../app/README.md#android-apk)，待 Android 云端首构、iOS 自签与双端实测。v1.0 可以先使用规则和现有模型。

[① 整体开发](#overview) · [② 预训练模型怎么选](#selection) · [③ 新模型怎么迭代](#training)

<a id="overview"></a>

## ① 什么时候能发布 v1.0？

实线表示开发顺序，虚线表示按需开展。P0 必须完成，P1 可以跳过。图中各阶段为计划，实际进度见[功能现状](OPTIMIZATION_PLAN.md#status)。

```mermaid
flowchart TD
    Now(["初始相机 · 人像 / 风景"]) --> P0["Phase 0 · 已修复，待真机确认<br/>引导跳步、卡死、权限与 A/B 评估"]
    P0 --> P1["Phase 1 · 已接入，待验收<br/>可靠保存、参考叠影、单关节引导、三段式水平仪、双端实测"]
    P1 --> UI["Phase 2 · 手机端并行开发<br/>遮挡跟踪、模板与向量补算"]
    P1 --> Eval["Phase 2 · 比较两种预训练模型<br/>与同一批画面的几何规则对照（见图 ②）"]
    Eval --> Decide{"实拍有改善且可交付？"}
    Decide -->|是| Model["仅在验证通过的场景和平台启用"]
    Decide -->|否| Rules["几何规则 + 手选参考"]
    UI --> QA["Phase 3 · 双端验收<br/>八项用例、断网回退、Android 压测"]
    Model --> QA
    Rules --> QA
    QA --> QAGate{"双端验收通过？"}
    QAGate -->|否| Fix["修复对应环节或关闭有问题的增强"]
    Fix --> QA
    QAGate -->|是| Ship(["发布 v1.0"])
    Ship -.->|仍有反复出现的实拍问题| Train["v1.5 · 评估自训收益（见图 ③）"]
    classDef start fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
    classDef ship fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef decision fill:#fff4d6,stroke:#ca8a04,color:#713f12
    class Now,P0 start
    class Decide,QAGate decision
    class Ship ship
```

**第一道验收**　不开启新构图模型也能拍照。Phase 1 确认照片和任务都落盘后才能继续拍摄。iPhone 必须跑通自签安装、拍照及 Frame Output 实时姿态。Android 保留快照，内存帧加速可选。Phase 3 两端都要完成 [T01～T08](OPTIMIZATION_PLAN.md#release)，Android 另做 30 分钟压测。

<a id="selection"></a>

## ② Phase 2 在验证什么？

用同一个问题比较三种办法。比如拍海边人像时，规则能检查水平和切头，CACNet 直接给一个取景框，GAIC 给多个候选框排序。建议只影响取景提示，不能自动裁剪成片。

```mermaid
flowchart TD
    Check["2.0 · 分别核查权重、许可和算子"] --> Gate20{"至少一个候选合规可用？"}
    Gate20 -->|否| R["关闭构图模型<br/>验证规则与手动参考回退"]
    Gate20 -->|是| C["2.1 · CACNet<br/>复现单框与四画幅扩展"]
    Gate20 -->|是| G["2.1 · GAIC<br/>复现候选框排序与整图分"]
    C --> O["2.2 · 导出 FP32 ONNX<br/>与 Python 原版核对数值与画幅"]
    G --> O
    O --> Gate22{"有候选通过导出与数值对齐？"}
    Gate22 -->|否| R
    Gate22 -->|是| A["2.3 · Android 同机实拍<br/>仅记录差异，不改界面提示"]
    A -.->|坐标或画幅偏移| O
    A --> V["2.4 · 验证集校准阈值<br/>冻结参数，再做独立实拍盲测"]
    V --> D{"比规则更有用且足够稳定？"}
    D -->|均未通过| R
    D -->|通过| F["按平台保留合格 FP32 版本"]
    F --> Opt{"是否做 2.5 可选优化？<br/>(P1 量化 / iOS CoreML EP)"}
    Opt -->|跳过 P1| QA(["进入 Phase 3"])
    Opt -->|执行| Q["2.5 · 量化或 iOS 加速<br/>重测精度、速度与温升"]
    Q --> QGate{"复验有收益且不退化？"}
    QGate -->|是| Fast["启用通过复验的优化版"] --> QA
    QGate -->|否| Back["退回合格 FP32<br/>或关闭该平台增强"] --> QA
    R --> QA
    classDef decision fill:#fff4d6,stroke:#ca8a04,color:#713f12
    classDef ship fill:#dcfce7,stroke:#16a34a,color:#14532d
    class Gate20,Gate22,D,Opt,QGate decision
    class QA ship
```

- **每个候选独立推进**。2.0～2.4 的 P0 要求是给出结论。某个候选早期失败就停止该分支，另一个继续；两者都在 2.0～2.2 提前阻塞时，直接走规则与手动参考回退，跳过 2.3～2.5 的模型专属检查。
- **调试与验收分开**。先在 Colab 用 15～20 张获准图片调试坐标（重点检查 `9:16` / `1:1` 扩展有效率）。实拍再看合格画面是否被打扰、可改善的画面有多少得到有效提示、是否切头以及提示延迟。小样本调试结果不能证明准确率。
- **先定位错误**。Python 框正确但手机框偏移，先回 2.2 查旋转、缩放与坐标；框对了却总在催用户移动，先回 2.4 查阈值和稳定性。两类问题都可先通过工程修复验证。

详见[阶段安排](OPTIMIZATION_PLAN.md#stage-2)、[手机裁决顺序](TECH_DESIGN.md#decision)与[模型复现](MODEL_TRAINING.md#pretrained)。

<a id="training"></a>

## ③ v1.5 如何把一次实拍失误变成下一轮改进？

假设逆光合影时模型反复建议裁掉边缘人物。先确认原始框就有问题，再收集同类失败图和构图本来就好的对照图。私人参考库不会自动加入训练集。

```mermaid
flowchart TD
    Error["归类失败案例，记录当前规则或模型的表现"] --> Data["本地核实授权、去重、按拍摄会话分组<br/>切分 train / val / 独立封存 test"]
    Data --> A1["A1 · GAICD 公开框标注<br/>训练或复用轻量候选框基底"]
    A1 -.->|个人场景仍有问题| A2["A2 · 叠加个人实拍难例<br/>学习保持、微调与重新取景"]
    A1 --> Base["无教师学生基线（H0）"]
    A2 --> Base
    Base --> ValBase{"验证集相对现网有改善？"}
    ValBase -->|否| Error
    ValBase -->|是| OptKD{"是否尝试阶段 B 蒸馏？<br/>(可选 P1)"}
    OptKD -->|否，直接用无教师版| Freeze["冻结最终候选<br/>一次性运行封存测试集"]
    OptKD -->|是| Teacher{"150~300 张盲评：<br/>教师合格且许可清晰？"}
    Teacher -->|否| KeepBase["放弃蒸馏，保留合格无教师版"] --> Freeze
    Teacher -->|是| KD["教师离线标注 + 人工复核<br/>训练 H1 / K1 蒸馏学生"] --> Compare{"验证集稳定超过<br/>同起点同步数 H0？"}
    Compare -->|是| PickKD["选用蒸馏版作为最终候选"] --> Freeze
    Compare -->|否| KeepBase
    Freeze --> OfflineGate{"封存测试达标且无关键退化？"}
    OfflineGate -->|否| Old(["继续用旧版，记录失败类型"])
    OfflineGate -->|是| Export["导出 ONNX、核对原版数值<br/>在真机完成回放与压测"]
    Export --> PhoneGate{"真机验收通过？"}
    PhoneGate -->|是| New(["替换旧版，保留回退包"])
    PhoneGate -->|否| Old
    New -.->|新场景暴露问题| Error
    Old -.->|另备独立封存测试集| Error
    classDef decision fill:#fff4d6,stroke:#ca8a04,color:#713f12
    classDef ship fill:#dcfce7,stroke:#16a34a,color:#14532d
    class ValBase,OptKD,Teacher,Compare,OfflineGate,PhoneGate decision
    class New ship
```

| 实际问题 | 操作与判断 |
| --- | --- |
| 去哪里训练？ | Windows 本地整理数据，允许上云的样例先用 Colab。长时间微调或批量跑教师时再评估租用 GPU。手机只运行验收通过的推理模型。 |
| 要先标多少图片？ | A1 可复用获准的 GAICD 框评分。A2 建议从 300～800 张个人开发图起步，另留 150～200 张图和 20～30 段视频做封存测试。同一原图的裁剪、邻帧和近重复不能分到不同集合。 |
| 蒸馏到底在做什么？ | 先确认无教师学生（H0）在验证集上已有收益，再用 150～300 张独立人工样例考核教师。通过后试标 500 张未标注图。H1 加入审核通过的教师标签；教师能输出可比较的类别原始分数时才尝试 K1 软蒸馏。若蒸馏未稳定超过 H0，保留合格无教师版继续推进，不会推翻 H0。 |
| 如何判定值得替换？ | 预先选定主指标。分类看宏平均 F1 提升至少 2 个百分点，定位看建议框与认可框的平均重叠度 IoU 提升至少 0.02。误打扰率增幅不超过 1 个百分点，切头率不升高，覆盖率不明显下降。以上是建议门槛，尚无实测结论。 |
| 失败后怎么办？ | 验证失败先看错例分布、标签和预处理。封存测试在导出上机前一次性运行，一旦用结果指导下一轮改动，就重新准备独立测试集。 |

路线 A 的整图打分和路线 B 的姿势检索仅作对照。上图的 A1、A2、B 是[训练手册](MODEL_TRAINING.md#contract)里的研究阶段号，与旧路线名无关。继续查看[数据准备](MODEL_TRAINING.md#data)、[学生训练](MODEL_TRAINING.md#student)、[蒸馏对照](MODEL_TRAINING.md#distill)和[替换门槛](MODEL_TRAINING.md#evaluation)。
