const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const MODEL_FILES = [
  'pose_landmarker_full.task',
  'mobileclip_s0_vision.onnx',
  'mobileclip_s0_vision.mlmodel',
  'composition_head.onnx',
  'pose_tower.onnx',
  'scene_proj.onnx',
];

function copyIfPresent(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) {
    return;
  }
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of MODEL_FILES) {
    const from = path.join(srcDir, name);
    if (fs.existsSync(from)) {
      fs.copyFileSync(from, path.join(destDir, name));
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
      copyIfPresent(srcDir, destDir);
      return cfg;
    },
  ]);

  return withDangerousMod(withAndroid, [
    'ios',
    async (cfg) => {
      const srcDir = path.join(cfg.modRequest.projectRoot, 'assets', 'models');
      const destDir = path.join(cfg.modRequest.platformProjectRoot, 'frameline-models');
      copyIfPresent(srcDir, destDir);
      return cfg;
    },
  ]);
}

module.exports = withFramelineModels;
