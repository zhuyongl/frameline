const { IOSConfig, withDangerousMod, withXcodeProject } = require('@expo/config-plugins');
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

  // iOS 仅挂载可选 Core ML 源文件。作为普通资源复制，Swift 端按原扩展名编译。
  return withXcodeProject(withAndroid, (cfg) => {
    const { projectRoot } = cfg.modRequest;
    const name = 'mobileclip_s0_vision.mlmodel';
    const source = path.join(projectRoot, 'assets', 'models', name);
    if (!fs.existsSync(source)) return cfg;
    const groupName = IOSConfig.XcodeUtils.getProjectName(projectRoot);
    const bundledName = name + '.bin';
    fs.copyFileSync(source, path.join(IOSConfig.Paths.getSourceRoot(projectRoot), bundledName));
    const filepath = groupName + '/' + bundledName;
    if (!cfg.modResults.hasFile(filepath)) {
      cfg.modResults = IOSConfig.XcodeUtils.addResourceFileToGroup({
        filepath, groupName, project: cfg.modResults, isBuildFile: true,
      });
    }
    return cfg;
  });
}

module.exports = withFramelineModels;
