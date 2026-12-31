import CoreML
import ExpoModulesCore
import Foundation
import ImageIO
import UIKit
import Vision

public class FramelineVisionModule: Module {
  private let lock = NSLock()
  private var poseReady = false
  private var sceneReady = false
  private var lastMessage = "尚未准备姿势识别"
  private var sceneModel: MLModel?
  private var inferenceBusy = false

  public func definition() -> ModuleDefinition {
    Name("FramelineVision")

    AsyncFunction("prepare") { () -> [String: Any] in
      return self.prepareInternal()
    }

    AsyncFunction("detectPose") { (imagePath: String) -> [String: Any] in
      return self.detectPoseInternal(imagePath)
    }

    AsyncFunction("encodeScene") { (imagePath: String) -> [String: Any] in
      return self.encodeSceneInternal(imagePath)
    }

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

  private func prepareInternal() -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }

    let modelsDir = modelsDirectory()
    try? FileManager.default.createDirectory(at: modelsDir, withIntermediateDirectories: true)

    copyBundleModelIfPresent(POSE_FILENAME, to: modelsDir.appendingPathComponent(POSE_FILENAME))
    copyBundleModelIfPresent(CLIP_COREML_FILENAME, to: modelsDir.appendingPathComponent(CLIP_COREML_FILENAME))
    copyBundleModelIfPresent(CLIP_FILENAME, to: modelsDir.appendingPathComponent(CLIP_FILENAME))

    let poseFile = modelsDir.appendingPathComponent(POSE_FILENAME)
    let clipCoreML = modelsDir.appendingPathComponent(CLIP_COREML_FILENAME)
    let clipOnnx = modelsDir.appendingPathComponent(CLIP_FILENAME)

    if !fileReady(poseFile) {
      lastMessage = "正在准备姿势识别…"
      downloadFirst(POSE_URLS, to: poseFile)
    }
    if !fileReady(clipCoreML) {
      lastMessage = "正在准备场景匹配…"
      downloadFirst(CLIP_COREML_URLS, to: clipCoreML)
    }
    if !fileReady(clipOnnx) {
      downloadFirst(CLIP_URLS, to: clipOnnx)
    }

    // Apple Vision 自带人体姿态，不依赖 MediaPipe 权重；权重仅作离线缓存兼容。
    poseReady = true
    sceneReady = loadSceneModel(clipCoreML)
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
    if ready {
      inferenceBusy = true
    }
    lock.unlock()

    defer {
      lock.lock()
      inferenceBusy = false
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
    if inferenceBusy {
      lock.unlock()
      return sceneFailure("识别正忙，已跳过这一帧")
    }
    if ready {
      inferenceBusy = true
    }
    lock.unlock()

    defer {
      lock.lock()
      inferenceBusy = false
      lock.unlock()
    }

    guard ready, let model else {
      return sceneFailure("场景匹配暂不可用，可手动选模板")
    }
    guard let image = loadUprightImage(imagePath) else {
      return sceneFailure("这一帧看不清，请再对准一些")
    }
    guard let tensor = clipTensor(image) else {
      return sceneFailure("这一帧看不清，请再对准一些")
    }

    do {
      let inputName = model.modelDescription.inputDescriptionsByName.keys.first ?? "pixel_values"
      let provider = try MLDictionaryFeatureProvider(dictionary: [inputName: tensor])
      let output = try model.prediction(from: provider)
      guard let outputName = output.featureNames.first,
            let array = output.featureValue(for: outputName)?.multiArrayValue else {
        return sceneFailure("场景匹配暂不可用，可手动选模板")
      }
      var vector = [Float](repeating: 0, count: array.count)
      for index in 0..<array.count {
        vector[index] = array[index].floatValue
      }
      if vector.count != 512 {
        return sceneFailure("场景匹配暂不可用，可手动选模板")
      }
      let normalized = l2Normalize(vector)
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
    let clean = imagePath.replacingOccurrences(of: "file://", with: "")
    let url = URL(fileURLWithPath: clean)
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
    sceneModel = nil
    poseReady = false
    sceneReady = false
    inferenceBusy = false
    lock.unlock()
  }

  private func loadSceneModel(_ modelFile: URL) -> Bool {
    sceneModel = nil
    guard fileReady(modelFile) else {
      return false
    }
    do {
      let compiled: URL
      if modelFile.pathExtension == "mlmodelc" {
        compiled = modelFile
      } else {
        compiled = try MLModel.compileModel(at: modelFile)
      }
      sceneModel = try MLModel(contentsOf: compiled)
      return sceneModel != nil
    } catch {
      sceneModel = nil
      return false
    }
  }
}

private let POSE_FILENAME = "pose_landmarker_full.task"
private let CLIP_FILENAME = "mobileclip_s0_vision.onnx"
private let CLIP_COREML_FILENAME = "mobileclip_s0_vision.mlmodel"
private let POSE_URLS = [
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
]
private let CLIP_URLS = [
  "https://huggingface.co/Xenova/mobileclip_s0/resolve/main/onnx/vision_model.onnx",
]
private let CLIP_COREML_URLS: [String] = []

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

private func modelsDirectory() -> URL {
  let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    ?? FileManager.default.temporaryDirectory
  return base.appendingPathComponent("frameline-models", isDirectory: true)
}

private func fileReady(_ url: URL) -> Bool {
  guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
        let size = attrs[.size] as? NSNumber else {
    return false
  }
  return size.int64Value > 1_000_000
}

private func copyBundleModelIfPresent(_ name: String, to dest: URL) {
  if fileReady(dest) {
    return
  }
  let candidates = [
    Bundle.main.url(forResource: name, withExtension: nil),
    Bundle.main.url(forResource: (name as NSString).deletingPathExtension, withExtension: (name as NSString).pathExtension),
    Bundle.main.bundleURL.appendingPathComponent("frameline-models").appendingPathComponent(name),
  ]
  for candidate in candidates {
    guard let source = candidate, FileManager.default.fileExists(atPath: source.path) else {
      continue
    }
    try? FileManager.default.copyItem(at: source, to: dest)
    if fileReady(dest) {
      return
    }
  }
}

private func downloadFirst(_ urls: [String], to dest: URL) {
  if urls.isEmpty {
    return
  }
  let tmp = dest.appendingPathExtension("part")
  for urlString in urls {
    guard let url = URL(string: urlString) else {
      continue
    }
    do {
      let data = try Data(contentsOf: url)
      if data.count > 1_000_000 {
        try data.write(to: tmp, options: .atomic)
        if FileManager.default.fileExists(atPath: dest.path) {
          try FileManager.default.removeItem(at: dest)
        }
        try FileManager.default.moveItem(at: tmp, to: dest)
        return
      }
    } catch {
      try? FileManager.default.removeItem(at: tmp)
    }
  }
}

private func loadUprightImage(_ path: String) -> UIImage? {
  let clean = path.replacingOccurrences(of: "file://", with: "")
  guard let image = UIImage(contentsOfFile: clean) else {
    return nil
  }
  let upright = image.normalizedUp()
  return upright.downscaled(maxSide: 720)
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

private func clipTensor(_ image: UIImage) -> MLMultiArray? {
  let size = 256
  guard let scaled = image.clipCenterCrop(size: size),
        let cgImage = scaled.cgImage else {
    return nil
  }
  guard let array = try? MLMultiArray(shape: [1, 3, NSNumber(value: size), NSNumber(value: size)], dataType: .float32) else {
    return nil
  }

  let width = cgImage.width
  let height = cgImage.height
  let bytesPerPixel = 4
  let bytesPerRow = bytesPerPixel * width
  var pixels = [UInt8](repeating: 0, count: height * bytesPerRow)
  guard let context = CGContext(
    data: &pixels,
    width: width,
    height: height,
    bitsPerComponent: 8,
    bytesPerRow: bytesPerRow,
    space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else {
    return nil
  }
  context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))

  let plane = size * size
  for y in 0..<size {
    for x in 0..<size {
      let offset = y * bytesPerRow + x * bytesPerPixel
      let index = y * size + x
      array[index] = NSNumber(value: Float(pixels[offset]) / 255)
      array[plane + index] = NSNumber(value: Float(pixels[offset + 1]) / 255)
      array[plane * 2 + index] = NSNumber(value: Float(pixels[offset + 2]) / 255)
    }
  }
  return array
}

private func l2Normalize(_ vector: [Float]) -> [Float] {
  var sum: Float = 0
  for value in vector {
    sum += value * value
  }
  let norm = sqrt(sum)
  if norm <= 1e-12 {
    return vector
  }
  return vector.map { $0 / norm }
}

private extension UIImage {
  func normalizedUp() -> UIImage {
    if imageOrientation == .up {
      return self
    }
    let format = UIGraphicsImageRendererFormat.default()
    format.scale = 1
    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    return renderer.image { _ in
      draw(in: CGRect(origin: .zero, size: size))
    }
  }

  func downscaled(maxSide: CGFloat) -> UIImage {
    let longest = max(size.width, size.height)
    if longest <= maxSide {
      return self
    }
    let scale = maxSide / longest
    let nextSize = CGSize(width: max(1, size.width * scale), height: max(1, size.height * scale))
    let format = UIGraphicsImageRendererFormat.default()
    format.scale = 1
    let renderer = UIGraphicsImageRenderer(size: nextSize, format: format)
    return renderer.image { _ in
      draw(in: CGRect(origin: .zero, size: nextSize))
    }
  }

  func clipCenterCrop(size: Int) -> UIImage? {
    let shortSide = min(self.size.width, self.size.height)
    if shortSide <= 0 {
      return nil
    }
    let scale = CGFloat(size) / shortSide
    let resized = CGSize(width: max(CGFloat(size), self.size.width * scale), height: max(CGFloat(size), self.size.height * scale))
    let format = UIGraphicsImageRendererFormat.default()
    format.scale = 1
    let renderer = UIGraphicsImageRenderer(size: resized, format: format)
    let scaled = renderer.image { _ in
      draw(in: CGRect(origin: .zero, size: resized))
    }
    let origin = CGPoint(
      x: max(0, (resized.width - CGFloat(size)) / 2),
      y: max(0, (resized.height - CGFloat(size)) / 2)
    )
    let crop = CGRect(origin: origin, size: CGSize(width: size, height: size))
    guard let cgImage = scaled.cgImage?.cropping(to: crop) else {
      return nil
    }
    return UIImage(cgImage: cgImage)
  }
}
