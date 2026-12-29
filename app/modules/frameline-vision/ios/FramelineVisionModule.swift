import ExpoModulesCore

public class FramelineVisionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FramelineVision")

    AsyncFunction("prepare") { () -> [String: Any] in
      return [
        "poseReady": false,
        "sceneReady": false,
        "message": "当前设备暂未接入姿势识别，仍可手动选模板拍照",
      ]
    }

    AsyncFunction("detectPose") { (_ imagePath: String) -> [String: Any] in
      return [
        "ok": false,
        "keypoints": [],
        "message": "姿势识别暂不可用",
      ]
    }

    AsyncFunction("encodeScene") { (_ imagePath: String) -> [String: Any] in
      return [
        "ok": false,
        "embedding": [],
        "message": "场景匹配暂不可用，可手动选模板",
      ]
    }

    AsyncFunction("release") { () -> Bool in
      return true
    }
  }
}
