const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const MODEL_FILES = ['pose_landmarker_full.task', 'mobileclip_s0_vision.onnx'];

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

/** 若本地已下载模型，则在 prebuild 时打进 Android assets，便于离线使用。 */
function withFramelineModels(config) {
  return withDangerousMod(config, [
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
}

module.exports = withFramelineModels;
