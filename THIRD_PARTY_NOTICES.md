# 定格线 v1.0 第三方资源与发布检查

本仓库的 [Apache-2.0](LICENSE) 适用于项目自身按此许可提供的代码。随包依赖、模型、模板和商标分别适用其来源条款。当前分发检查未通过。使用或交付前须确认具体用途有授权，测试包、免费应用与未签名包都不能免除此要求。

## 模型与运行库

| 资源 | 依据与处理 |
| --- | --- |
| MobileCLIP-S0 | [Apple 权重协议](https://huggingface.co/apple/MobileCLIP-S0/blob/main/LICENSE) 与 [LICENSE_MODELS](https://github.com/apple-aiml-research/ml-mobileclip/blob/main/LICENSE_MODELS) 将模型及其派生版本限定于非商业科研，明确排除产品开发。仓库采用 [Xenova ONNX 转换版本](https://huggingface.co/Xenova/mobileclip_s0/tree/757d59c9c6870a76a4b0306f05f5061bca15c39f)。转换格式不提供额外许可。当前没有可核实的产品授权。取得覆盖开发、转换和分发的授权或更换编码器前，暂停产品用途与公开分发。研究范围内的再分发也须遵守附协议、署名及变更说明等条件。 |
| MediaPipe Pose Landmarker Full float16/1 | [MediaPipe LICENSE](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE) 与上游 [#6355](https://github.com/google-ai-edge/mediapipe/issues/6355)、[#6438](https://github.com/google-ai-edge/mediapipe/issues/6438) 给出 Apache-2.0 及模型分发依据。后者所列 SHA-256 与项目 Full 完全一致。保留 Apache-2.0、版权及适用 NOTICE。Lite 仅用于诊断，不随普通包交付。 |
| Android 原生依赖 | [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 0.10.21 和 [ONNX Runtime](https://github.com/microsoft/onnxruntime/blob/v1.24.3/LICENSE) 1.24.3。交付须核对 Gradle 解析的传递依赖声明。 |
| iOS | 姿态能力来自系统 Apple Vision。ONNX Runtime 1.24.3 使用微软发行包与同版本 ObjC 接口。[准备脚本](app/scripts/prepare_ios_runtime.py) 提取 MIT 许可和 ThirdPartyNotices.txt，最终交付须核实 Pods 及相关声明。 |
| JS 与本地模块 | [锁文件](app/package-lock.json) 固定 Expo、React Native、Skia、VisionCamera 等版本。[本地 Expo 模块](app/modules/frameline-vision/LICENSE) 保留 MIT 声明。下方脚本列出非开发 npm 依赖，并从已安装目录收集许可文本。 |

更换场景模型时同步更新[清单](app/scripts/android-models.json)、原生摘要与试跑、输入输出约定、索引版本和桌面对照。以可用授权素材重建内置向量，旧私人向量隔离，用户可手动补算。保留手动选图与规则构图。

## 模板

[28 张参考小图的作者、原页面和下载来源](app/assets/templates/attribution.json) 与模板 ID 一一对应。依据 [Pexels License](https://www.pexels.com/license/) 和 [使用条款第 5、6 节](https://www.pexels.com/terms-of-service/)，需逐项复核实际展示方式、可识别人物及第三方权利，避免暗示代言或提供独立图库下载。未记录可证明全部场景均获许可的凭据。私人参考不进入本清单，也不作为训练数据。

## 复核命令

在仓库根目录运行。安装依赖后生成的清单位于忽略的输出目录，不包含用户文件。缺少本地运行库缓存时，应在实际构建机收集对应声明。

```powershell
python -B app/scripts/release_audit.py --output dist/notices
python -B app/scripts/release_audit.py --distribution
```

第一条检查 28 个来源与实际文件，生成 inventory.json 和 notices.txt。第二条遇到未通过复核的资源或未声明许可的 npm 依赖会返回非零。仅在取得可复核依据后登记 `distributionReview` 和 `evidenceRef`，保留凭据原件于授权档案。此脚本只检查记录，正式放行还需核对原生依赖、实际附带的许可文本、真机记录与签名。
