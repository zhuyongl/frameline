const { withDangerousMod, withPodfile } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const MODEL_FILES = require('../scripts/android-models.json').map(({ name }) => name);
const DEBUG_MODELS = [
  'composition_head.onnx',
  'pose_tower.onnx',
  'scene_proj.onnx',
];

function copyIfPresent(srcDir, destDir, names) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of names) {
    const from = path.join(srcDir, name);
    if (fs.existsSync(from)) {
      fs.copyFileSync(from, path.join(destDir, name));
    } else {
      // 增量 prebuild 时同步移除已从源目录撤下的实验模型。
      fs.rmSync(path.join(destDir, name), { force: true });
    }
  }
}

/** 若本地已下载模型，则在 prebuild 时打进 Android assets 与 iOS 资源目录，便于离线使用。 */
function withFramelineModels(config) {
  const withAndroid = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const srcDir = path.join(cfg.modRequest.projectRoot, 'assets', 'models');
      const destDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'assets',
        'frameline-models',
      );
      copyIfPresent(srcDir, destDir, MODEL_FILES);
      fs.rmSync(path.join(destDir, 'mobileclip_s0_vision.onnx'), { force: true });
      const notice = 'TinyCLIP-LICENSE.txt';
      fs.copyFileSync(path.join(cfg.modRequest.projectRoot, 'modules/frameline-vision/ios/Resources', notice),
        path.join(destDir, '..', notice));
      // 旧工程可能在 main 下保留实验模型。迁到 Debug 专用资源，避免被 Release 合并。
      const debugDir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'debug', 'assets', 'frameline-models');
      copyIfPresent(srcDir, debugDir, DEBUG_MODELS);
      for (const name of DEBUG_MODELS) fs.rmSync(path.join(destDir, name), { force: true });
      for (const { name } of require('../scripts/android-diagnostics.json')) {
        const target = path.join(destDir, name);
        if (process.env.FRAMELINE_DIAGNOSTICS === '1') {
          const from = path.join(srcDir, name);
          if (!fs.existsSync(from)) {
            throw new Error(`缺少诊断模型 ${name}，请先在 FRAMELINE_DIAGNOSTICS=1 下运行 npm run fetch-models`);
          }
          fs.mkdirSync(destDir, { recursive: true });
          fs.copyFileSync(from, target);
        } else {
          fs.rmSync(target, { force: true });
        }
      }
      return cfg;
    },
  ]);

  // Swift 静态库需要 Objective-C 依赖的 module map。模型由本地 Pod 复制到主包。
  return withPodfile(withAndroid, (cfg) => {
    const podfile = cfg.modResults.contents;
    if (!podfile.includes("pod 'onnxruntime-objc'")) {
      const anchor = /^([ \t]*)use_expo_modules!.*$/m;
      if (!anchor.test(podfile)) throw new Error('未找到 iOS Expo 模块配置');
      const pods = [
        "pod 'onnxruntime-c', :path => '../.cache/ios-ort/onnxruntime-c'",
        "pod 'onnxruntime-objc', :path => '../.cache/ios-ort/onnxruntime-objc', :modular_headers => true",
      ];
      cfg.modResults.contents = podfile.replace(anchor,
        (line, indent) => [line, ...pods.map(pod => indent + pod)].join("\n"));
    }
    return cfg;
  });
}

module.exports = withFramelineModels;
