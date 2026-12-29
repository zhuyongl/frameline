# 定格线（FrameLine）· 技术实现方案文档（v1 定稿）

> **开发与运行环境**：Windows 电脑开发；日常 USB 连安卓真机本地热调试，验收后通过 Expo `EAS Build` 云端打 iOS 包上主力 iPhone  
> **仓库结构**：单仓库 Monorepo（`frameline/{app, tools, docs}`）  
> **核心技术栈**：`React Native (TypeScript)` + `Expo Dev Client` + `react-native-vision-camera` v5 + `React Native Skia`  
> **v1 模型策略**：全端侧跨平台现成模型（`MediaPipe` + `ONNX Runtime Mobile` + `MobileCLIP-S0` 零训练检索），预留 v1.5 自训练模型热替换接口

---

## 一、系统 5 层架构

```text
[1. 采集与传感层]  VisionCamera v5 (预览 / useFrameOutput 2~5 FPS / 原图拍照) + expo-sensors (60Hz 陀螺仪)
        │ YUV 抽帧 + 倾角
        ▼
[2. 端侧视觉推理层] MediaPipe Pose Landmarker (姿态) + YOLO11n/MediaPipe (主体) + MobileCLIP-S0 ONNX (512d 场景向量)
        │ 关键点 / 主体框 / 场景向量
        ▼
[3. 引导状态机与规则引擎] 模板锁定器 + 两步依次淡出 FSM (STEP1 机位构图 -> STEP2 姿势对齐 -> CLEAN 淡出) + 滞回缓冲
        ▲ Top-3 模板与参数
[5. 本地存储与可选云端]  SQLite + 本地沙盒 (内置 20~30 模板 + Python 离线导入包) | P1 OpenAI 兼容协议按需点评
        │ 单步指令 + 虚线状态
        ▼
[4. 虚线视觉与触觉层]  React Native Skia 60fps 透明叠加层 (SVG 柔滑虚线轮廓 / 亮色箭头 / 变绿淡出) + expo-haptics 轻震
```

---

## 二、核心模块技术选型

| 模块 | 实现方案 | 延迟 / 性能预算 |
| :--- | :--- | :--- |
| 相机控制（对焦/曝光/变焦） | `react-native-vision-camera` v5 `CameraController`：`focusTo()`、`setExposureBias()`（按硬件范围 clamp）、`lockCurrentExposure()`、`setZoom()` | 实时交互 < 16 ms |
| 水平校正与晃动检测 | `expo-sensors` DeviceMotion（60Hz）+ 指数滑动平均滤波（EMA）；误差 ±1° 锁定，角速度超阈值暂停引导 | 60Hz 低功耗 |
| 虚线视觉渲染与原图直出 | `React Native Skia` 透明覆盖层 + `DashPathEffect` 渲染平滑人形 SVG 虚线路径；拍照走原生 PhotoOutput 物理隔离 | 60 FPS UI 线程 |
| 端侧人体姿态检测 | 跨平台 `MediaPipe Pose Landmarker`（33 关键点），`useFrameOutput` 相机线程 3~5 FPS 抽帧，`try/finally` 调用 `frame.dispose()` | ~20~40 ms / 帧 |
| 风景主体与纯大风光分流 | 跨平台轻量目标检测（`YOLO11n` ONNX 或 `MediaPipe Object Detector`）；高置信度单主体（占比 5%~65%）走主体构图，否则切纯大风光地平线三分线 | 2~3 FPS，~25 ms |
| 场景 → 模板零训练检索 | `MobileCLIP-S0` 图像编码器 ONNX（11.4M 参数，`ONNX Runtime Mobile` CPU EP）；平稳 ≥ 0.6s 时抽 1 帧算 512d L2 向量，点积召回 Top-3 并锁定 Top-1 | 按需触发，< 40 ms |
| 模板库与离线建库 | 本地 `SQLite` 存元数据与 512d `Float32Array` 向量；v1 用 `tools/` Python 脚本批量读取 Unsplash/Pexels 或个人照片，提取 33 关键点 + 分割掩码平滑为柔滑 SVG 虚线路径；v1.5 迁入 App 内 | v1 App 端零预处理开销 |
| P1 按需深度点评 | 标准 **OpenAI 兼容协议**（配置 `baseURL` / `apiKey` / `model` 自由切换 Gemini / OpenAI / Qwen-VL），单帧压缩至长边 768px JPEG | 云端按需 2~4 s |

---

## 三、两步引导状态机与滞回防闪烁算法

- **状态流转**：`IDLE (寻景)` → `STEP1_FRAMING (机位与构图虚线)` → `STEP2_POSE (柔滑人形虚线，仅人像)` → `CLEAN_CAPTURE (全部淡出纯净抓拍)`。
- **模板锁定**：进入 `STEP1` 即锁定当前模板 ID，挪动手机不再跳换；仅主动点击「换一批」、自选模板或离开原场景超 3 秒才重新匹配。
- **第一步误差判定**：检查水平倾角（|θ| ≤ 1.2°）、中心落点偏移（≤ 6% 画面宽）、景别身高占比（误差 ≤ 12%）与头顶留白（8%~15%），按优先级单步提示。
- **第二步宽松姿态对齐**：按躯干中心平移、肩宽/躯干长归一化，只比对可见的核心 6~8 组大关节角度，容差 **±20°~25°** 即达标，仅对未对齐部位亮色箭头提示。
- **进严出宽滞回缓冲**：偏差 < 6% 且稳定 0.5s 进入 `CLEAN`（变绿轻震 0.5~0.8s 后淡出）；淡出后仅当偏差 > 14% 且持续 0.6s 才重新唤出虚线。

---

## 四、SQLite 模板库 Schema

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` / `source` | TEXT | 唯一 ID；`builtin`（内置 20~30）或 `user`（个人导入） |
| `mode` / `framing` / `posture` | TEXT | `portrait \| landscape`；`env \| full \| half \| closeup`；`stand \| sit` |
| `tags` / `is_pinned` / `is_hidden` | JSON / INT | 场景标签、收藏置顶、屏蔽标记 |
| `thumb_uri` | TEXT | 左上角参考小图本地路径（可点击放大） |
| `bg_embedding` | BLOB (2 KB) | `MobileCLIP-S0` 512 维 L2 归一化 `float32` 场景向量 |
| `framing_spec` | JSON | `{ cx, cy, heightRatio, headroom, recommendedZoom }` |
| `pose_spec` | JSON | 归一化 33 关键点 + 预平滑柔滑人形 SVG 虚线路径（仅人像非空） |

---

## 五、Monorepo 目录规划与里程碑

```text
frameline/
├── app/                     # React Native (TS) + Expo Dev Client 移动端工程
│   ├── src/
│   │   ├── camera/          # VisionCamera v5 控制层（对焦/曝光/焦段/抽帧）
│   │   ├── vision/          # MediaPipe / ONNX Runtime 端侧推理与抽象接口
│   │   ├── engine/          # 两步引导状态机、构图规则与滞回防闪烁算法
│   │   ├── overlay/         # React Native Skia 柔滑虚线轮廓与方向箭头渲染
│   │   ├── storage/         # SQLite 模板库与内置资源加载
│   │   └── services/        # P1 OpenAI 兼容协议按需点评客户端
├── tools/                   # Python 离线建库脚本与 v1.5 模型训练脚本
│   ├── raw_photos/          # 待处理的 Unsplash/Pexels 或个人样片（不提交原图）
│   ├── build_templates.py   # 离线提取关键点、柔滑虚线 SVG 与 MobileCLIP 向量
│   └── requirements.txt
└── docs/                    # PRD、技术实现方案与模型训练方案文档
```

### 开发里程碑
1. **M1（第 1 周）**：Windows + 安卓 USB 真机跑通相机预览、多焦段、点按对焦/EV 曝光、横竖屏与原图拍照。
2. **M2（第 2 周）**：风景模式闭环（60Hz 水平仪、主体检测与纯大风光分流、4 种虚线构图与滞回淡出）。
3. **M3（第 3~4 周）**：完成 `tools/` Python 离线建库脚本生成 20~30 内置模板；App 接入 `MobileCLIP-S0` + `MediaPipe Pose` 跑通人像自动推荐锁定与两步虚线淡出。
4. **M4（第 5 周）**：安卓连续拍摄发热压测、Expo `EAS Build` 云端打 iOS 包上主力 iPhone、按需接入 P1 OpenAI 兼容点评。
5. **v1.5 演进**：App 内实时相册导入；通过解耦接口 `ICompositionScorer` / `IPoseRetriever` 热替换 Colab 自训练模型。
