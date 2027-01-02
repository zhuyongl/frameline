import CryptoKit
import onnxruntime_objc
import ExpoModulesCore
import Foundation
import ImageIO
import UIKit
import Vision

public class FramelineVisionModule: Module {
  private let lock = NSLock()
  private let sceneLoadLock = NSLock()
  private var generation: UInt64 = 0
  private var poseReady = false
  private var sceneReady = false
  private var lastMessage = "尚未准备姿势识别"
  private var sceneModel: SceneEncoder?
  private var inferenceBusy = false
  private let sceneQueue = DispatchQueue(label: "frameline.scene", qos: .utility)

  public func definition() -> ModuleDefinition {
    Name("FramelineVision")
    Function("sceneVersion") { "tinyclip-8m-int8:bbf8426b0e548881:rgb224-v1" }

    AsyncFunction("resourcePressure") { () -> String in
      switch ProcessInfo.processInfo.thermalState {
      case .nominal: return "normal"
      case .fair: return "warm"
      case .serious, .critical: return "hot"
      @unknown default: return "unknown"
      }
    }

    AsyncFunction("clearModelCache") { () -> Bool in
      self.releaseInternal()
      guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return false }
      let cached = base.appendingPathComponent("frameline-models/mobileclip_s0_vision.mlmodel")
      guard FileManager.default.fileExists(atPath: cached.path) else { return true }
      do { try FileManager.default.removeItem(at: cached); return true }
      catch { return false }
    }

    AsyncFunction("prepare") { () -> [String: Any] in
      return self.prepareInternal()
    }

    AsyncFunction("prepareRealtime") { (pose: Bool, scene: Bool) -> [String: Any] in
      return self.prepareInternal(pose: pose, scene: scene)
    }

    AsyncFunction("prepareScene") { () -> Bool in
      return self.prepareInternal(pose: false, scene: true)["sceneReady"] as? Bool ?? false
    }.runOnQueue(self.sceneQueue)

    AsyncFunction("detectPose") { (imagePath: String) -> [String: Any] in
      return self.detectPoseInternal(imagePath)
    }

    AsyncFunction("encodeScene") { (imagePath: String) -> [String: Any] in
      return self.encodeSceneInternal(imagePath)
    }.runOnQueue(self.sceneQueue)

    AsyncFunction("trainedModels") { () -> [String: Any] in
      return [
        "compositionReady": false,
        "poseTowerReady": false,
        "message": "未找到自训练模型，继续使用现成模型",
      ]
    }

    AsyncFunction("scoreComposition") { (_ embedding: [Double]) -> [String: Any] in
      return ["ok": false, "score": 0.0, "message": "构图打分头未加载"]
    }

    AsyncFunction("encodePoseTower") { (_ features: [Double]) -> [String: Any] in
      return ["ok": false, "embedding": [], "message": "姿势塔未加载"]
    }

    AsyncFunction("projectScene") { (embedding: [Double]) -> [String: Any] in
      return ["ok": !embedding.isEmpty, "embedding": embedding, "message": ""]
    }

    AsyncFunction("cleanupSnapshot") { (imagePath: String) -> Bool in
      return self.cleanupSnapshotInternal(imagePath)
    }

    AsyncFunction("release") { () -> Bool in
      self.releaseInternal()
      return true
    }

    OnDestroy {
      self.releaseInternal()
    }
  }

  private func prepareInternal(pose: Bool = true, scene: Bool = true) -> [String: Any] {
    lock.lock()
    if pose { poseReady = true }
    let requestedGeneration = generation
    if scene && !sceneReady {
      // 计算摘要和创建 ORT 会话时不占用姿态锁。并发准备复用同一实例。
      lock.unlock()
      sceneLoadLock.lock()
      lock.lock()
      if requestedGeneration == generation && !sceneReady {
        lock.unlock()
        let candidate = try? SceneEncoder()
        lock.lock()
        if requestedGeneration == generation {
          sceneModel = candidate
          sceneReady = candidate != nil
        }
      }
      sceneLoadLock.unlock()
    }
    defer { lock.unlock() }
    lastMessage = {
      if poseReady && sceneReady {
        return "姿势识别已就绪"
      }
      if poseReady {
        return "场景匹配暂不可用，可手动选模板"
      }
      return "姿势识别暂不可用，仍可手动选模板拍照"
    }()

    return [
      "compositionReady": false,
      "poseTowerReady": false,
      "poseReady": poseReady,
      "sceneReady": sceneReady,
      "message": lastMessage,
    ]
  }

  private func detectPoseInternal(_ imagePath: String) -> [String: Any] {
    lock.lock()
    let ready = poseReady
    if inferenceBusy {
      lock.unlock()
      return poseFailure("识别正忙，已跳过这一帧")
    }
    inferenceBusy = ready
    lock.unlock()

    defer {
      lock.lock()
      if ready { inferenceBusy = false }
      lock.unlock()
    }

    if !ready {
      return poseFailure("姿势识别暂不可用")
    }

    guard let image = loadUprightImage(imagePath), let cgImage = image.cgImage else {
      return poseFailure("这一帧看不清，请再对准一些")
    }

    let request = VNDetectHumanBodyPoseRequest()
    let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
    do {
      try handler.perform([request])
    } catch {
      return poseFailure("姿势识别暂时失败，请再试一次")
    }

    let poses = (request.results ?? []).compactMap { observation -> [[String: Double]]? in
      let mapped = mapVisionPoseToMediaPipe(observation)
      return mapped.count >= 33 ? mapped : nil
    }
    guard let keypoints = poses.first else {
      return [
        "ok": true,
        "keypoints": [],
        "poses": [],
        "message": "请让对方站进取景框",
      ]
    }
    return [
      "ok": true,
      "keypoints": keypoints,
      "poses": poses,
      "message": "",
    ]
  }

  private func encodeSceneInternal(_ imagePath: String) -> [String: Any] {
    lock.lock()
    let ready = sceneReady
    let model = sceneModel
    lock.unlock()
    guard ready, let model else {
      return sceneFailure("场景匹配暂不可用，可手动选模板")
    }
    guard let image = loadUprightImage(imagePath) else {
      return sceneFailure("这一帧看不清，请再对准一些")
    }
    do {
      let normalized = try model.encode(image)
      return [
        "ok": true,
        "embedding": normalized.map { Double($0) },
        "message": "",
      ]
    } catch {
      return sceneFailure("场景匹配暂时失败，可手动选模板")
    }
  }

  private func cleanupSnapshotInternal(_ imagePath: String) -> Bool {
    let file = imagePath.hasPrefix("file://") ? URL(string: imagePath) : URL(fileURLWithPath: imagePath)
    guard let url = file, url.isFileURL else { return false }
    if !FileManager.default.fileExists(atPath: url.path) {
      return true
    }
    do {
      try FileManager.default.removeItem(at: url)
      return true
    } catch {
      return false
    }
  }

  private func releaseInternal() {
    lock.lock()
    generation &+= 1
    sceneModel = nil
    poseReady = false
    sceneReady = false
    // 在途调用持有自己的模型引用，只有它能解除忙碌标志。
    lock.unlock()
  }
}

private func poseFailure(_ message: String) -> [String: Any] {
  return [
    "ok": false,
    "keypoints": [],
    "poses": [],
    "message": message,
  ]
}

private func sceneFailure(_ message: String) -> [String: Any] {
  return [
    "ok": false,
    "embedding": [],
    "message": message,
  ]
}

private func loadUprightImage(_ path: String) -> UIImage? {
  let url = path.hasPrefix("file://") ? URL(string: path) : URL(fileURLWithPath: path)
  guard let url, url.isFileURL,
        let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary)
  else { return nil }
  // 解码时缩小并按 EXIF 旋正，避免先分配一张全分辨率的私人照片。
  let options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: 720,
    kCGImageSourceShouldCacheImmediately: true
  ]
  guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
  return UIImage(cgImage: cg)
}

private func mapVisionPoseToMediaPipe(_ observation: VNHumanBodyPoseObservation) -> [[String: Double]] {
  func point(_ name: VNHumanBodyPoseObservation.JointName) -> (x: Double, y: Double, v: Double)? {
    guard let recognized = try? observation.recognizedPoint(name), recognized.confidence > 0 else {
      return nil
    }
    // Vision 原点在左下，MediaPipe / 模板坐标原点在左上。
    return (Double(recognized.location.x), Double(1 - recognized.location.y), Double(recognized.confidence))
  }

  let nose = point(.nose)
  let leftEye = point(.leftEye)
  let rightEye = point(.rightEye)
  let leftEar = point(.leftEar)
  let rightEar = point(.rightEar)
  let leftShoulder = point(.leftShoulder)
  let rightShoulder = point(.rightShoulder)
  let leftElbow = point(.leftElbow)
  let rightElbow = point(.rightElbow)
  let leftWrist = point(.leftWrist)
  let rightWrist = point(.rightWrist)
  let leftHip = point(.leftHip)
  let rightHip = point(.rightHip)
  let leftKnee = point(.leftKnee)
  let rightKnee = point(.rightKnee)
  let leftAnkle = point(.leftAnkle)
  let rightAnkle = point(.rightAnkle)

  func copy(_ source: (x: Double, y: Double, v: Double)?, visibilityScale: Double = 0.7) -> [String: Double] {
    guard let source else {
      return ["x": 0, "y": 0, "z": 0, "visibility": 0]
    }
    return [
      "x": source.x,
      "y": source.y,
      "z": 0,
      "visibility": min(1, source.v * visibilityScale),
    ]
  }

  func exact(_ source: (x: Double, y: Double, v: Double)?) -> [String: Double] {
    guard let source else {
      return ["x": 0, "y": 0, "z": 0, "visibility": 0]
    }
    return [
      "x": source.x,
      "y": source.y,
      "z": 0,
      "visibility": source.v,
    ]
  }

  // 与 MediaPipe Pose Landmarker 33 点顺序对齐；Vision 没有的点用邻近关节近似。
  return [
    exact(nose),
    copy(leftEye, visibilityScale: 0.6),
    exact(leftEye),
    copy(leftEye, visibilityScale: 0.6),
    copy(rightEye, visibilityScale: 0.6),
    exact(rightEye),
    copy(rightEye, visibilityScale: 0.6),
    exact(leftEar),
    exact(rightEar),
    copy(nose, visibilityScale: 0.45),
    copy(nose, visibilityScale: 0.45),
    exact(leftShoulder),
    exact(rightShoulder),
    exact(leftElbow),
    exact(rightElbow),
    exact(leftWrist),
    exact(rightWrist),
    copy(leftWrist, visibilityScale: 0.4),
    copy(rightWrist, visibilityScale: 0.4),
    copy(leftWrist, visibilityScale: 0.4),
    copy(rightWrist, visibilityScale: 0.4),
    copy(leftWrist, visibilityScale: 0.4),
    copy(rightWrist, visibilityScale: 0.4),
    exact(leftHip),
    exact(rightHip),
    exact(leftKnee),
    exact(rightKnee),
    exact(leftAnkle),
    exact(rightAnkle),
    copy(leftAnkle, visibilityScale: 0.5),
    copy(rightAnkle, visibilityScale: 0.5),
    copy(leftAnkle, visibilityScale: 0.5),
    copy(rightAnkle, visibilityScale: 0.5),
  ]
}

private enum SceneError: Error { case invalidModel, invalidImage, invalidVector }

private final class SceneEncoder {
  private let environment: ORTEnv
  private let session: ORTSession

  init() throws {
    guard let url = Bundle.main.url(forResource: "tinyclip_8m_vision_int8", withExtension: "onnx")
    else { throw SceneError.invalidModel }
    let file = try FileHandle(forReadingFrom: url)
    defer { try? file.close() }
    var digest = SHA256()
    while let block = try file.read(upToCount: 262144), !block.isEmpty { digest.update(data: block) }
    guard digest.finalize().map({ String(format: "%02x", $0) }).joined() ==
      "bbf8426b0e548881dcfd9257030dd6139fceeeb4808994968b882ecc3ada291f"
    else { throw SceneError.invalidModel }

    let env = try ORTEnv(loggingLevel: .warning)
    let options = try ORTSessionOptions()
    try options.setIntraOpNumThreads(2)
    environment = env
    session = try ORTSession(env: env, modelPath: url.path, sessionOptions: options)
    guard try session.inputNames() == ["pixel_values"],
          try session.outputNames() == ["image_embeds"],
          let blank = NSMutableData(length: 3 * 224 * 224 * MemoryLayout<Float>.size)
    else { throw SceneError.invalidModel }
    let probe = try infer(blank)
    guard abs(probe[230] + 0.482103) < 0.035,
          abs(probe[502] - 0.307636) < 0.035,
          abs(probe[160] - 0.125843) < 0.035 else { throw SceneError.invalidModel }
  }

  func encode(_ image: UIImage) throws -> [Float] {
    let size = 224, plane = size * size
    guard let cg = image.cgImage,
          cg.width > 0, cg.height > 0,
          let space = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
            bytesPerRow: size * 4, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue |
              CGBitmapInfo.byteOrder32Big.rawValue),
          let bytes = context.data,
          let input = NSMutableData(length: 3 * plane * MemoryLayout<Float>.size)
    else { throw SceneError.invalidImage }
    // 与 Android 同步短边缩放、整像素居中裁剪及 RGB CHW / 255。
    let shortEdge = min(cg.width, cg.height)
    let w = cg.width * size / shortEdge
    let h = cg.height * size / shortEdge
    let left = max(0, (w - size) / 2), top = max(0, (h - size) / 2)
    context.interpolationQuality = .low
    context.draw(cg, in: CGRect(x: -left, y: size - h + top, width: w, height: h))
    let pixels = bytes.assumingMemoryBound(to: UInt8.self)
    let floats = input.mutableBytes.bindMemory(to: Float.self, capacity: 3 * plane)
    let mean: [Float] = [0.48145466, 0.4578275, 0.40821073]
    let std: [Float] = [0.26862954, 0.26130258, 0.27577711]
    for i in 0..<plane {
      for channel in 0..<3 {
        let value = Float(pixels[i * 4 + channel]) / 255
        floats[channel * plane + i] = (value - mean[channel]) / std[channel]
      }
    }
    return try infer(input)
  }

  private func infer(_ input: NSMutableData) throws -> [Float] {
    let tensor = try ORTValue(tensorData: input, elementType: .float, shape: [1, 3, 224, 224])
    let outputs = try session.run(withInputs: ["pixel_values": tensor],
                                  outputNames: ["image_embeds"], runOptions: nil)
    guard let output = outputs["image_embeds"] else { throw SceneError.invalidVector }
    let data = try output.tensorData()
    guard data.length == 512 * MemoryLayout<Float>.size else { throw SceneError.invalidVector }
    var vector = [Float](repeating: 0, count: 512)
    vector.withUnsafeMutableBytes { data.getBytes($0.baseAddress!, length: $0.count) }
    let norm = sqrt(vector.reduce(Float(0)) { $0 + $1 * $1 })
    guard norm.isFinite, norm > 1e-12 else { throw SceneError.invalidVector }
    return vector.map { $0 / norm }
  }
}
