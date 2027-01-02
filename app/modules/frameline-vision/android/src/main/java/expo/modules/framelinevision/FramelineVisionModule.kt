package expo.modules.framelinevision

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import java.io.FileInputStream
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker

class FramelineVisionModule : Module() {
  private var poseLandmarker: PoseLandmarker? = null
  private val sceneQueue = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val sceneLock = Any()
  @Volatile private var ortEnv: OrtEnvironment? = null
  private var ortSession: OrtSession? = null
  private var compositionSession: OrtSession? = null
  private var poseTowerSession: OrtSession? = null
  private var sceneProjSession: OrtSession? = null
  private var poseReady = false
  @Volatile private var sceneReady = false
  private var compositionReady = false
  private var poseTowerReady = false
  private var poseProfile = "full"
  private var lastVideoMs = -1L
  private var trainedChecked = false
  private var lastMessage = "尚未准备姿势识别"
  private val inferenceBusy = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("FramelineVision")
    Function("sceneVersion") { "tinyclip-8m-int8:bbf8426b0e548881:rgb224-v1" }

    // 只读取本应用上一次退出的系统分类和资源计数，不读取堆栈、路径或画面。
    OnCreate {
      if (android.os.Build.VERSION.SDK_INT >= 30) runCatching {
        val manager = appContext.reactContext?.getSystemService(android.app.ActivityManager::class.java)
        manager?.getHistoricalProcessExitReasons(null, 0, 1)?.firstOrNull()?.let { exit ->
          android.util.Log.i("FrameLineVision", "previousExit time=${exit.timestamp} reason=${exit.reason} status=${exit.status} pssKb=${exit.pss} rssKb=${exit.rss}")
        }
      }
    }

    AsyncFunction("resourcePressure") {
      val context = appContext.reactContext
      val info = android.app.ActivityManager.MemoryInfo()
      context?.getSystemService(android.app.ActivityManager::class.java)?.getMemoryInfo(info)
      val thermal = if (android.os.Build.VERSION.SDK_INT >= 29)
        context?.getSystemService(android.os.PowerManager::class.java)?.currentThermalStatus ?: -1
      else -1
      when {
        info.lowMemory -> "memory"
        thermal >= 3 -> "hot"
        thermal == 2 -> "warm"
        thermal < 0 -> "unknown"
        else -> "normal"
      }
    }

    AsyncFunction("clearModelCache") {
      clearModelCache()
    }

    AsyncFunction("prepare") {
      prepareInternal()
    }

    AsyncFunction("hasLite") {
      appContext.reactContext?.assets?.list("frameline-models")?.contains(LITE_FILENAME) == true
    }

    AsyncFunction("prepareProfile") { pose: Boolean, scene: Boolean, profile: String ->
      require(profile in listOf("full", "lite", "full-video", "lite-video"))
      prepareInternal(pose, scene, allowDownload = false, profile = profile)
    }

    AsyncFunction("prepareRealtime") { pose: Boolean, scene: Boolean ->
      // 预览只用本地资源。启动与场景检索分别准备，不在相机启动时等待网络。
      prepareInternal(pose, scene, allowDownload = false)
    }

    AsyncFunction("prepareScene") {
      synchronized(sceneLock) {
        val context = appContext.reactContext
        if (context != null && !sceneReady) {
          val dir = File(context.filesDir, "frameline-models").apply { mkdirs() }
          val file = File(dir, CLIP_FILENAME)
          sceneReady = verifiedAsset(context, file, CLIP_SHA, emptyList()) && loadClip(file)
        }
        sceneReady
      }
    }.runOnQueue(sceneQueue)

    AsyncFunction("analyzeSceneRgba") { pixels: ByteArray, width: Int, height: Int ->
      analyzeRgba(pixels, width, height, false, true)
    }.runOnQueue(sceneQueue)

    AsyncFunction("analyzeRgba") { pixels: ByteArray, width: Int, height: Int, pose: Boolean, scene: Boolean ->
      analyzeRgba(pixels, width, height, pose, scene)
    }

    AsyncFunction("detectPose") { imagePath: String ->
      detectPoseInternal(imagePath)
    }

    AsyncFunction("encodeScene") { imagePath: String ->
      encodeSceneInternal(imagePath)
    }

    AsyncFunction("trainedModels") {
      trainedModelsInternal()
    }

    AsyncFunction("scoreComposition") { embedding: List<Double> ->
      scoreCompositionInternal(embedding)
    }

    AsyncFunction("encodePoseTower") { features: List<Double> ->
      encodePoseTowerInternal(features)
    }

    AsyncFunction("projectScene") { embedding: List<Double> ->
      projectSceneInternal(embedding)
    }

    AsyncFunction("cleanupSnapshot") { imagePath: String ->
      cleanupSnapshotInternal(imagePath)
    }

    AsyncFunction("release") {
      releaseInternal()
      true
    }

    OnDestroy {
      sceneQueue.cancel()
      releaseInternal()
    }
  }

  @Synchronized
  private fun clearModelCache(): Boolean {
    val context = appContext.reactContext ?: return false
    releaseInternal()
    val dir = File(context.filesDir, "frameline-models")
    return listOf(POSE_FILENAME, CLIP_FILENAME, LITE_FILENAME, "mobileclip_s0_vision.onnx").flatMap { listOf(it, "$it.part") }
      .map { File(dir, it) }.map { !it.exists() || it.delete() }.all { it }
  }

  @Synchronized
  private fun prepareInternal(
    wantPose: Boolean = true,
    wantScene: Boolean = true,
    allowDownload: Boolean = true,
    profile: String = "full",
  ): Map<String, Any?> {
    val context = appContext.reactContext ?: return statusMap("相机还没准备好，稍后再试姿势识别")
    val modelsDir = File(context.filesDir, "frameline-models")
    if (!modelsDir.exists()) {
      modelsDir.mkdirs()
    }

    if (wantPose && (!poseReady || poseProfile != profile)) {
      val lite = profile.startsWith("lite")
      val file = File(modelsDir, if (lite) LITE_FILENAME else POSE_FILENAME)
      val switched = verifiedAsset(context, file, if (lite) LITE_SHA else POSE_SHA,
        if (allowDownload && !lite) POSE_URLS else emptyList()) && loadPose(file, profile)
      if (switched) poseReady = true
      android.util.Log.i("FrameLineVision", "pose ready=$poseReady profile=$poseProfile")
    }
    if (!trainedChecked) {
      loadTrainedModels(modelsDir)
      trainedChecked = true
    }
    if (wantScene && !sceneReady) synchronized(sceneLock) {
      if (sceneReady) return@synchronized
      val file = File(modelsDir, CLIP_FILENAME)
      sceneReady = verifiedAsset(context, file, CLIP_SHA, if (allowDownload) CLIP_URLS else emptyList()) && loadClip(file)
      android.util.Log.i("FrameLineVision", "scene ready=$sceneReady")
    }
    lastMessage = when {
      poseReady && sceneReady -> "姿势识别已就绪"
      poseReady -> "场景匹配暂不可用，可手动选模板"
      sceneReady -> "姿势识别暂不可用，仍可手动选模板"
      else -> "姿势识别暂不可用，仍可手动选模板拍照"
    }
    if (wantPose && poseReady && poseProfile != profile) {
      return statusMap("姿态模型切换失败，已保留 $poseProfile") + mapOf("retainedProfile" to poseProfile)
    }
    return statusMap(lastMessage)
  }

  private fun analyzeRgba(
    pixels: ByteArray, width: Int, height: Int, pose: Boolean, scene: Boolean,
  ): Map<String, Any?> {
    require(width in 1..640 && height in 1..640 && pixels.size == width * height * 4)
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    return try {
      bitmap.copyPixelsFromBuffer(ByteBuffer.wrap(pixels))
      // MPImage 关闭时可能回收底层位图，因此最后才将它交给姿态检测。
      val start = android.os.SystemClock.elapsedRealtime()
      val sceneResult = if (scene) encodeSceneInternal(null, bitmap) else null
      val poseStart = android.os.SystemClock.elapsedRealtime()
      val poseResult = if (pose) detectPoseInternal(null, bitmap) else null
      mapOf(
        "pose" to poseResult,
        "scene" to sceneResult,
        "sceneMs" to (poseStart - start).toDouble(),
        "poseMs" to (android.os.SystemClock.elapsedRealtime() - poseStart).toDouble(),
      )
    } finally {
      recycleQuietly(bitmap)
    }
  }

  @Synchronized
  private fun detectPoseInternal(imagePath: String?, frame: Bitmap? = null): Map<String, Any?> {
    if (!poseReady || poseLandmarker == null) {
      return poseFailure("姿势识别暂不可用")
    }
    if (!inferenceBusy.compareAndSet(false, true)) {
      return poseFailure("识别正忙，已跳过这一帧")
    }
    var bitmap: Bitmap? = null
    var mpImage: MPImage? = null
    return try {
      bitmap = frame ?: imagePath?.let(::decodeUprightBitmap) ?: return poseFailure("这一帧看不清，请再对准一些")
      mpImage = BitmapImageBuilder(bitmap).build()
      val result = if (poseProfile.endsWith("-video")) {
        lastVideoMs = maxOf(lastVideoMs + 1L, android.os.SystemClock.elapsedRealtime())
        poseLandmarker!!.detectForVideo(mpImage, lastVideoMs)
      } else poseLandmarker!!.detect(mpImage)
      val poses = result.landmarks().mapNotNull { pose ->
        if (pose.size < 33) {
          null
        } else {
          pose.take(33).map { landmark ->
            val visibility = try {
              landmark.visibility().orElse(1.0f).toDouble()
            } catch (_: Throwable) {
              1.0
            }
            mapOf(
              "x" to landmark.x().toDouble(),
              "y" to landmark.y().toDouble(),
              "z" to landmark.z().toDouble(),
              "visibility" to visibility,
            )
          }
        }
      }
      val keypoints = poses.firstOrNull()
      if (keypoints == null) {
        mapOf(
          "ok" to true,
          "keypoints" to emptyList<Map<String, Double>>(),
          "poses" to emptyList<List<Map<String, Double>>>(),
          "message" to "请让对方站进取景框",
        )
      } else {
        mapOf(
          "ok" to true,
          "keypoints" to keypoints,
          "poses" to poses,
          "message" to "",
        )
      }
    } catch (_: Throwable) {
      poseFailure("姿势识别暂时失败，请再试一次")
    } finally {
      closeQuietly(mpImage)
      if (frame == null) recycleQuietly(bitmap)
      inferenceBusy.set(false)
    }
  }

  private fun encodeSceneInternal(imagePath: String?, frame: Bitmap? = null): Map<String, Any?> = synchronized(sceneLock) {
    if (!sceneReady || ortSession == null || ortEnv == null) {
      return sceneFailure("场景匹配暂不可用，可手动选模板")
    }
    var bitmap: Bitmap? = null
    try {
      bitmap = frame ?: imagePath?.let(::decodeUprightBitmap) ?: return sceneFailure("这一帧看不清，请再对准一些")
      val tensorData = clipTensor(bitmap)
      if (frame == null) recycleQuietly(bitmap)
      bitmap = null
      // ByteBuffer 重载默认为 INT8，必须使用 FloatBuffer 匹配 pixel_values。
      OnnxTensor.createTensor(ortEnv, tensorData.asFloatBuffer(), longArrayOf(1, 3, 224, 224)).use { tensor ->
        ortSession!!.run(mapOf("pixel_values" to tensor), setOf("image_embeds")).use { outputs ->
          val raw = outputs[0].value
          val vector = flattenFloats(raw)
          if (vector.size != 512 || vector.any { !it.isFinite() } || vector.all { kotlin.math.abs(it) < 1e-8f }) {
            sceneFailure("场景匹配暂不可用，可手动选模板")
          } else {
            val normalized = l2Normalize(vector)
            mapOf(
              "ok" to true,
              "embedding" to normalized.map { it.toDouble() },
              "message" to "",
            )
          }
        }
      }
    } catch (_: Throwable) {
      sceneFailure("场景匹配暂时失败，可手动选模板")
    } finally {
      if (frame == null) recycleQuietly(bitmap)
    }
  }

  private fun cleanupSnapshotInternal(imagePath: String): Boolean {
    return try {
      val clean = imagePath.removePrefix("file://")
      val file = File(clean)
      if (!file.exists()) {
        true
      } else {
        file.delete()
      }
    } catch (_: Throwable) {
      false
    }
  }

  @Synchronized
  private fun releaseInternal() {
    trainedChecked = false
    inferenceBusy.set(false)
    try {
      poseLandmarker?.close()
    } catch (_: Throwable) {
    }
    poseLandmarker = null
    synchronized(sceneLock) {
      sceneReady = false
      closeSession(ortSession)
      ortSession = null
    }
    closeSession(compositionSession)
    compositionSession = null
    closeSession(poseTowerSession)
    poseTowerSession = null
    closeSession(sceneProjSession)
    sceneProjSession = null
    poseReady = false
    compositionReady = false
    poseTowerReady = false
  }

  private fun loadPose(modelFile: File, profile: String): Boolean {
    if (!modelFile.exists()) {
      return false
    }
    return try {
      val context = appContext.reactContext ?: return false
      val buffer = mapFile(modelFile)
      val baseOptions = BaseOptions.builder().setModelAssetBuffer(buffer).build()
      val options = PoseLandmarker.PoseLandmarkerOptions.builder()
        .setBaseOptions(baseOptions)
        .setRunningMode(if (profile.endsWith("-video")) RunningMode.VIDEO else RunningMode.IMAGE)
        .setNumPoses(4)
        .setMinPoseDetectionConfidence(0.35f)
        .setMinPosePresenceConfidence(0.35f)
        .setMinTrackingConfidence(0.35f)
        .build()
      val previous = poseLandmarker
      val candidate = PoseLandmarker.createFromOptions(context, options)
      try {
        val blank = Bitmap.createBitmap(128, 128, Bitmap.Config.ARGB_8888)
        try {
          val probe = BitmapImageBuilder(blank).build()
          try {
            val response = if (profile.endsWith("-video")) candidate.detectForVideo(probe, 0L)
              else candidate.detect(probe)
            require(response.landmarks().all { it.size == 33 })
          } finally { probe.close() }
        } finally { recycleQuietly(blank) }
      } catch (error: Throwable) {
        runCatching { candidate.close() }
        throw error
      }
      poseLandmarker = candidate
      poseProfile = profile
      lastVideoMs = -1L
      runCatching { previous?.close() }
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun loadClip(modelFile: File): Boolean {
    if (!modelFile.exists()) {
      return false
    }
    var candidate: OrtSession? = null
    return try {
      val env = OrtEnvironment.getEnvironment()
      OrtSession.SessionOptions().use { options ->
        options.setIntraOpNumThreads(2)
        val next = env.createSession(modelFile.absolutePath, options)
        candidate = next
        require(next.inputNames == setOf("pixel_values") && next.outputNames == setOf("image_embeds"))
        val blank = java.nio.FloatBuffer.allocate(3 * 224 * 224)
        OnnxTensor.createTensor(env, blank, longArrayOf(1, 3, 224, 224)).use { tensor ->
          next.run(mapOf("pixel_values" to tensor)).use { result ->
            val raw = result[0].value
            require(raw is Array<*> && raw.size == 1 && raw[0] is FloatArray)
            val vector = l2Normalize(raw[0] as FloatArray)
            require(vector.size == 512 && vector.all { it.isFinite() } &&
              kotlin.math.abs(vector[230] + 0.482103f) < 0.035f &&
              kotlin.math.abs(vector[502] - 0.307636f) < 0.035f &&
              kotlin.math.abs(vector[160] - 0.125843f) < 0.035f)
          }
        }
      }
      val previous = ortSession
      ortEnv = env
      ortSession = candidate
      candidate = null
      closeSession(previous)
      // 仅删除已退役的缓存副本，不接触用户图片或私人索引。
      runCatching { File(modelFile.parentFile, "mobileclip_s0_vision.onnx").delete() }
      true
    } catch (_: Throwable) {
      false
    } finally {
      closeSession(candidate)
    }
  }

  private fun statusMap(message: String): Map<String, Any?> {
    return mapOf(
      "poseReady" to poseReady,
      "sceneReady" to sceneReady,
      "compositionReady" to compositionReady,
      "poseTowerReady" to poseTowerReady,
      "message" to message,
    )
  }

  @Synchronized
  private fun trainedModelsInternal(): Map<String, Any?> {
    return mapOf(
      "compositionReady" to compositionReady,
      "poseTowerReady" to poseTowerReady,
      "message" to when {
        compositionReady || poseTowerReady -> "已加载自训练模型"
        else -> "未找到自训练模型，继续使用现成模型"
      },
    )
  }

  @Synchronized
  private fun scoreCompositionInternal(embedding: List<Double>): Map<String, Any?> {
    val session = compositionSession
    if (!compositionReady || session == null) {
      return mapOf("ok" to false, "score" to 0.0, "message" to "构图打分头未加载")
    }
    val vector = runVectorSession(session, embedding.toFloatVector()) ?: return mapOf(
      "ok" to false,
      "score" to 0.0,
      "message" to "构图打分失败",
    )
    val raw = vector.firstOrNull() ?: 0f
    val score = if (raw < 0f || raw > 1f) (1.0 / (1.0 + Math.exp(-raw.toDouble()))) else raw.toDouble()
    return mapOf("ok" to true, "score" to score.coerceIn(0.0, 1.0), "message" to "")
  }

  @Synchronized
  private fun encodePoseTowerInternal(features: List<Double>): Map<String, Any?> {
    val session = poseTowerSession
    if (!poseTowerReady || session == null) {
      return mapOf("ok" to false, "embedding" to emptyList<Double>(), "message" to "姿势塔未加载")
    }
    val vector = runVectorSession(session, features.toFloatVector()) ?: return mapOf(
      "ok" to false,
      "embedding" to emptyList<Double>(),
      "message" to "姿势编码失败",
    )
    return mapOf(
      "ok" to true,
      "embedding" to l2Normalize(vector).map { it.toDouble() },
      "message" to "",
    )
  }

  @Synchronized
  private fun projectSceneInternal(embedding: List<Double>): Map<String, Any?> {
    val session = sceneProjSession
    if (session == null) {
      return mapOf(
        "ok" to embedding.isNotEmpty(),
        "embedding" to embedding,
        "message" to "",
      )
    }
    val vector = runVectorSession(session, embedding.toFloatVector()) ?: return mapOf(
      "ok" to false,
      "embedding" to emptyList<Double>(),
      "message" to "场景投影失败",
    )
    return mapOf(
      "ok" to true,
      "embedding" to l2Normalize(vector).map { it.toDouble() },
      "message" to "",
    )
  }

  private fun loadTrainedModels(modelsDir: File) {
    closeSession(compositionSession)
    compositionSession = null
    closeSession(poseTowerSession)
    poseTowerSession = null
    closeSession(sceneProjSession)
    sceneProjSession = null
    compositionReady = false
    poseTowerReady = false

    // 正式测试包不启用开发机遗留的自训练头，避免旧编码器与内置向量混用。
    val flags = appContext.reactContext?.applicationInfo?.flags ?: 0
    if ((flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) == 0) return
    // frameline-models 只是工作副本。每次准备都按当前来源重同步：
    // 手机 frameline-trained/ 优先，其次是安装包 assets；来源都没有时删掉旧副本，回到 v1。
    syncTrainedModel(COMPOSITION_FILENAME, modelsDir)
    syncTrainedModel(POSE_TOWER_FILENAME, modelsDir)
    syncTrainedModel(SCENE_PROJ_FILENAME, modelsDir)
    compositionSession = openSession(File(modelsDir, COMPOSITION_FILENAME))
    poseTowerSession = openSession(File(modelsDir, POSE_TOWER_FILENAME))
    sceneProjSession = openSession(File(modelsDir, SCENE_PROJ_FILENAME))
    compositionReady = compositionSession != null
    poseTowerReady = poseTowerSession != null
  }

  private fun syncTrainedModel(filename: String, modelsDir: File) {
    val dest = File(modelsDir, filename)
    val userFile = findUserTrainedFile(filename)
    if (userFile != null && copyFileTo(userFile, dest)) {
      return
    }
    val context = appContext.reactContext
    if (context != null && copyTrainedAssetIfPresent(context, filename, dest)) {
      return
    }
    if (dest.exists()) {
      dest.delete()
    }
  }

  private fun findUserTrainedFile(filename: String): File? {
    val context = appContext.reactContext ?: return null
    val candidates = mutableListOf(File(File(context.filesDir, "frameline-trained"), filename))
    val externalDir = context.getExternalFilesDir(null)
    if (externalDir != null) {
      candidates.add(File(File(externalDir, "frameline-trained"), filename))
    }
    return candidates.firstOrNull { it.exists() && it.length() >= TRAINED_MIN_BYTES }
  }

  private fun copyTrainedAssetIfPresent(
    context: android.content.Context,
    filename: String,
    dest: File,
  ): Boolean {
    return try {
      dest.parentFile?.mkdirs()
      context.assets.open("frameline-models/$filename").use { input ->
        FileOutputStream(dest).use { output -> input.copyTo(output) }
      }
      dest.exists() && dest.length() >= TRAINED_MIN_BYTES
    } catch (_: Throwable) {
      false
    }
  }

  private fun copyFileTo(source: File, dest: File): Boolean {
    return try {
      dest.parentFile?.mkdirs()
      source.copyTo(dest, overwrite = true)
      dest.exists() && dest.length() >= TRAINED_MIN_BYTES
    } catch (_: Throwable) {
      false
    }
  }

  private fun openSession(modelFile: File): OrtSession? {
    if (!modelFile.exists() || modelFile.length() < 1000L) {
      return null
    }
    var options: OrtSession.SessionOptions? = null
    return try {
      val env = ortEnv ?: OrtEnvironment.getEnvironment().also { ortEnv = it }
      options = OrtSession.SessionOptions()
      options.setIntraOpNumThreads(2)
      env.createSession(modelFile.absolutePath, options)
    } catch (_: Throwable) {
      null
    } finally {
      try {
        options?.close()
      } catch (_: Throwable) {
      }
    }
  }

  private fun closeSession(session: OrtSession?) {
    try {
      session?.close()
    } catch (_: Throwable) {
    }
  }

  private fun runVectorSession(session: OrtSession, values: FloatArray): FloatArray? {
    if (values.isEmpty()) {
      return null
    }
    return try {
      val env = ortEnv ?: OrtEnvironment.getEnvironment().also { ortEnv = it }
      val inputName = session.inputNames.iterator().next()
      val buffer = ByteBuffer.allocateDirect(values.size * 4).order(ByteOrder.nativeOrder())
      buffer.asFloatBuffer().put(values)
      buffer.rewind()
      OnnxTensor.createTensor(env, buffer.asFloatBuffer(), longArrayOf(1, values.size.toLong())).use { tensor ->
        session.run(mapOf(inputName to tensor)).use { outputs ->
          flattenFloats(outputs[0].value).takeIf { it.isNotEmpty() }
        }
      }
    } catch (_: Throwable) {
      null
    }
  }

  companion object {
    private const val LITE_FILENAME = "pose_landmarker_lite.task"
    private const val LITE_SHA = "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a"
    private const val POSE_SHA = "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1"
    private const val CLIP_SHA = "bbf8426b0e548881dcfd9257030dd6139fceeeb4808994968b882ecc3ada291f"
    private const val POSE_FILENAME = "pose_landmarker_full.task"
    private const val CLIP_FILENAME = "tinyclip_8m_vision_int8.onnx"
    private const val COMPOSITION_FILENAME = "composition_head.onnx"
    private const val POSE_TOWER_FILENAME = "pose_tower.onnx"
    private const val SCENE_PROJ_FILENAME = "scene_proj.onnx"
    private const val TRAINED_MIN_BYTES = 1000L
    private const val MAX_DECODE_SIDE = 720
    private val POSE_URLS = listOf(
      "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
      "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
    )
    private val CLIP_URLS = listOf(
      "https://huggingface.co/rub-1/TinyCLIP-ViT-8M-16-image-encoder-ONNX/resolve/2cf4bbbf7a1e30e05f54b2cf1d5e4340bd1bb73d/onnx/vision_model_quantized.onnx",
    )
  }
}

private fun poseFailure(message: String): Map<String, Any?> {
  return mapOf(
    "ok" to false,
    "keypoints" to emptyList<Map<String, Double>>(),
    "poses" to emptyList<List<Map<String, Double>>>(),
    "message" to message,
  )
}

private fun sceneFailure(message: String): Map<String, Any?> {
  return mapOf(
    "ok" to false,
    "embedding" to emptyList<Double>(),
    "message" to message,
  )
}

private fun recycleQuietly(bitmap: Bitmap?) {
  if (bitmap != null && !bitmap.isRecycled) {
    try {
      bitmap.recycle()
    } catch (_: Throwable) {
    }
  }
}

private fun closeQuietly(image: MPImage?) {
  if (image == null) {
    return
  }
  try {
    image.close()
  } catch (_: Throwable) {
  }
}

// 仅接受清单中的模型；完整写入并校验后才在同一目录原子替换，异常时保留原件。
private fun verifiedAsset(context: android.content.Context, dest: File, sha: String, urls: List<String>): Boolean {
  fun valid(file: File): Boolean = runCatching {
    if (!file.isFile || file.length() < 1_000_000L) return false
    val digest = java.security.MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered().use { input ->
      val block = ByteArray(64 * 1024)
      while (true) {
        val count = input.read(block)
        if (count < 0) break
        digest.update(block, 0, count)
      }
    }
    digest.digest().joinToString("") { "%02x".format(it) } == sha
  }.getOrDefault(false)
  if (valid(dest)) return true
  val tmp = File(dest.absolutePath + ".part")
  for (source in listOf("") + urls) {
    try {
      if (source.isEmpty()) {
        context.assets.open("frameline-models/${dest.name}").use { input ->
          FileOutputStream(tmp).use { output -> input.copyTo(output) }
        }
      } else downloadToFile(source, tmp)
      if (valid(tmp)) {
        android.system.Os.rename(tmp.absolutePath, dest.absolutePath)
        return true
      }
    } catch (_: Exception) {
      // 尝试下一来源；实时分析仅允许包内来源。
    } finally {
      tmp.delete()
    }
  }
  return false
}

private fun downloadToFile(url: String, dest: File) {
  var current = url
  repeat(5) {
    require(URL(current).protocol == "https")
    val connection = (URL(current).openConnection() as HttpURLConnection).apply {
      instanceFollowRedirects = false
      connectTimeout = 20000
      readTimeout = 60000
      setRequestProperty("User-Agent", "FrameLine/0.1")
    }
    val code = connection.responseCode
    if (code in 300..399) {
      val next = connection.getHeaderField("Location") ?: throw IllegalStateException("redirect")
      connection.disconnect()
      current = if (next.startsWith("http")) next else URL(URL(current), next).toString()
      return@repeat
    }
    if (code !in 200..299) {
      connection.disconnect()
      throw IllegalStateException("http $code")
    }
    connection.inputStream.use { input ->
      FileOutputStream(dest).use { output -> input.copyTo(output) }
    }
    connection.disconnect()
    return
  }
  throw IllegalStateException("too many redirects")
}

private fun mapFile(file: File): ByteBuffer {
  FileInputStream(file).channel.use { channel ->
    return channel.map(FileChannel.MapMode.READ_ONLY, 0, channel.size())
  }
}

private fun decodeUprightBitmap(path: String): Bitmap? {
  val clean = path.removePrefix("file://")
  val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
  BitmapFactory.decodeFile(clean, bounds)
  val decode = BitmapFactory.Options().apply {
    inPreferredConfig = Bitmap.Config.ARGB_8888
    inSampleSize = sampleSizeFor(bounds.outWidth, bounds.outHeight, 720)
  }
  val bitmap = BitmapFactory.decodeFile(clean, decode) ?: return null
  var oriented = bitmap
  try {
    val exif = ExifInterface(clean)
    val orientation = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      else -> {
        return downscaleIfNeeded(bitmap, 720)
      }
    }
    val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    if (rotated != bitmap) {
      recycleQuietly(bitmap)
    }
    oriented = rotated
    return downscaleIfNeeded(oriented, 720)
  } catch (_: Throwable) {
    return downscaleIfNeeded(oriented, 720)
  }
}

private fun sampleSizeFor(width: Int, height: Int, maxSide: Int): Int {
  var sample = 1
  var longest = max(width, height)
  while (longest / (sample * 2) >= maxSide) {
    sample *= 2
  }
  return max(1, sample)
}

private fun downscaleIfNeeded(bitmap: Bitmap, maxSide: Int): Bitmap {
  val longest = max(bitmap.width, bitmap.height)
  if (longest <= maxSide) {
    return bitmap
  }
  val scale = maxSide / longest.toFloat()
  val width = max(1, Math.round(bitmap.width * scale))
  val height = max(1, Math.round(bitmap.height * scale))
  val scaled = Bitmap.createScaledBitmap(bitmap, width, height, true)
  if (scaled != bitmap) {
    recycleQuietly(bitmap)
  }
  return scaled
}

private fun clipTensor(bitmap: Bitmap): ByteBuffer {
  val size = 224
  val width = bitmap.width
  val height = bitmap.height
  val shortEdge = min(width, height)
  val resizedW = max(size, width * size / shortEdge)
  val resizedH = max(size, height * size / shortEdge)
  var scaled: Bitmap? = null
  var cropped: Bitmap? = null
  try {
    scaled = Bitmap.createScaledBitmap(bitmap, resizedW, resizedH, true)
    val left = max(0, (resizedW - size) / 2)
    val top = max(0, (resizedH - size) / 2)
    cropped = Bitmap.createBitmap(scaled, left, top, size, size)
    val pixels = IntArray(size * size)
    cropped.getPixels(pixels, 0, size, 0, 0, size, size)
    val buffer = ByteBuffer.allocateDirect(1 * 3 * size * size * 4).order(ByteOrder.nativeOrder())
    val floats = buffer.asFloatBuffer()
    val plane = size * size
    for (i in pixels.indices) {
      val color = pixels[i]
      floats.put(i, (((color shr 16) and 0xFF) / 255f - 0.48145466f) / 0.26862954f)
      floats.put(plane + i, (((color shr 8) and 0xFF) / 255f - 0.4578275f) / 0.26130258f)
      floats.put(2 * plane + i, ((color and 0xFF) / 255f - 0.40821073f) / 0.27577711f)
    }
    buffer.rewind()
    return buffer
  } finally {
    if (cropped != null && cropped != bitmap && cropped != scaled) {
      recycleQuietly(cropped)
    }
    if (scaled != null && scaled != bitmap) {
      recycleQuietly(scaled)
    }
  }
}

private fun flattenFloats(value: Any?): FloatArray {
  return when (value) {
    is FloatArray -> value
    is Array<*> -> {
      val first = value.firstOrNull()
      if (first is FloatArray) first else floatArrayOf()
    }
    else -> floatArrayOf()
  }
}

private fun List<Double>.toFloatVector(): FloatArray {
  return FloatArray(size) { index -> this[index].toFloat() }
}

private fun l2Normalize(vector: FloatArray): FloatArray {
  var sum = 0.0
  for (v in vector) {
    sum += (v * v).toDouble()
  }
  val norm = sqrt(sum).toFloat()
  if (norm <= 1e-12f) {
    return vector
  }
  return FloatArray(vector.size) { index -> vector[index] / norm }
}
