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

  async trainedModels() {
    return { compositionReady: false, poseTowerReady: false, message: '网页预览不支持自训练模型' };
  }

  async scoreComposition(_embedding: number[]) {
    return { ok: false, score: 0, message: '构图打分头未加载' };
  }

  async encodePoseTower(_features: number[]) {
    return { ok: false, embedding: [], message: '姿势塔未加载' };
  }

  async projectScene(embedding: number[]) {
    return { ok: embedding.length > 0, embedding, message: '' };
  }

  async release() {
    return true;
  }

  async cleanupSnapshot(_imagePath: string) {
    return true;
  }
}

export default registerWebModule(FramelineVisionModule, 'FramelineVision');
