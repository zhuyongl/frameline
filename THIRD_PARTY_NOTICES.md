# 定格线 v1.0 第三方资源与发布检查

本仓库的 [Apache-2.0](LICENSE) 适用于项目自身按此许可提供的代码。随包依赖、模型、模板和商标分别适用其来源条款。当前分发检查未通过。使用或交付前须确认具体用途有授权，测试包、免费应用与未签名包都不能免除此要求。

## 模型与运行库

| 资源 | 依据与处理 |
| --- | --- |
| TinyCLIP-8M/16 INT8 | [作者权重卡](https://huggingface.co/wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M)标注 MIT。[微软上游许可](https://github.com/microsoft/Cream/blob/main/TinyCLIP/LICENSE)及相关声明已保留在 [TinyCLIP-LICENSE.txt](app/modules/frameline-vision/ios/Resources/TinyCLIP-LICENSE.txt)。Android、iOS 验包检查该文本。采用[固定视觉文件](https://huggingface.co/rub-1/TinyCLIP-ViT-8M-16-image-encoder-ONNX/tree/2cf4bbbf7a1e30e05f54b2cf1d5e4340bd1bb73d/onnx)，从[同源量化图](https://huggingface.co/onnx-community/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M-ONNX/tree/9463a9c508a344c837ffefe9d724f3827bf2dc79/onnx)提取的视觉子图与该文件逐字节一致。详见[校验信息](app/scripts/android-models.json)。 |
| MediaPipe Pose Landmarker Full float16/1 | [MediaPipe LICENSE](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE) 与上游 [#6355](https://github.com/google-ai-edge/mediapipe/issues/6355)、[#6438](https://github.com/google-ai-edge/mediapipe/issues/6438) 给出 Apache-2.0 及模型分发依据。后者所列 SHA-256 与项目 Full 完全一致。保留 Apache-2.0、版权及适用 NOTICE。Lite 仅用于诊断，不随普通包交付。 |
| Android 原生依赖 | [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 0.10.21 和 [ONNX Runtime](https://github.com/microsoft/onnxruntime/blob/v1.24.3/LICENSE) 1.24.3。交付须核对 Gradle 解析的传递依赖声明。 |
| iOS | 姿态能力来自系统 Apple Vision。ONNX Runtime 1.24.3 使用微软发行包与同版本 ObjC 接口。[准备脚本](app/scripts/prepare_ios_runtime.py) 提取 MIT 许可和 ThirdPartyNotices.txt，最终交付须核实 Pods 及相关声明。 |
| JS 与本地模块 | [锁文件](app/package-lock.json) 固定 Expo、React Native、Skia、VisionCamera 等版本。[本地 Expo 模块](app/modules/frameline-vision/LICENSE) 保留 MIT 声明。下方脚本列出非开发 npm 依赖，并从已安装目录收集许可文本。 |

Build 5 移除 MobileCLIP-S0 运行依赖，不使用旧权重或检索索引作为回退。旧版权重仍适用 [Apple 原许可](https://huggingface.co/apple/MobileCLIP-S0/blob/main/LICENSE)。若编码器不可用，保留规则构图、手动选图与叠影。

## 模板

[28 张参考小图的作者、原页面和下载来源](app/assets/templates/attribution.json) 与模板 ID 一一对应。依据 [Pexels License](https://www.pexels.com/license/) 和 [使用条款第 5、6 节](https://www.pexels.com/terms-of-service/)，需逐项复核实际展示方式、可识别人物及第三方权利，避免暗示代言或提供独立图库下载。未记录可证明全部场景均获许可的凭据。私人参考不进入本清单，也不作为训练数据。

## 复核命令

在仓库根目录运行。安装依赖后生成的清单位于忽略的输出目录，不包含用户文件。缺少本地运行库缓存时，应在实际构建机收集对应声明。

```powershell
python -B app/scripts/release_audit.py --output dist/notices
python -B app/scripts/release_audit.py --distribution
```

第一条检查 28 个来源与实际文件，生成 inventory.json 和 notices.txt。第二条遇到未通过复核的资源或未声明许可的 npm 依赖会返回非零。仅在取得可复核依据后登记 `distributionReview` 和 `evidenceRef`，保留凭据原件于授权档案。此脚本只检查记录，正式放行还需核对原生依赖、实际附带的许可文本、真机记录与签名。
