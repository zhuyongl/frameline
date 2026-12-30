import { registerWebModule, NativeModule } from 'expo';

class FramelineVisionModule extends NativeModule<{}> {
  async prepare() {
    return {
      poseReady: false,
      sceneReady: false,
      message: '网页预览不支持姿势识别',
    };
  }

  async detectPose(_imagePath: string) {
    return { ok: false, keypoints: [], poses: [], message: '姿势识别暂不可用' };
  }

  async encodeScene(_imagePath: string) {
    return { ok: false, embedding: [], message: '场景匹配暂不可用，可手动选模板' };
  }

  async release() {
    return true;
  }

  async cleanupSnapshot(_imagePath: string) {
    return true;
  }
}

export default registerWebModule(FramelineVisionModule, 'FramelineVision');
