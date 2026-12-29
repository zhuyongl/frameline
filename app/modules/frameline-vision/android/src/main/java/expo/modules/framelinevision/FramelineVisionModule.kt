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
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker

class FramelineVisionModule : Module() {
  private var poseLandmarker: PoseLandmarker? = null
  private var ortEnv: OrtEnvironment? = null
  private var ortSession: OrtSession? = null
  private var poseReady = false
  private var sceneReady = false
  private var lastMessage = "尚未准备姿势识别"

  override fun definition() = ModuleDefinition {
    Name("FramelineVision")

    AsyncFunction("prepare") {
      prepareInternal()
    }

    AsyncFunction("detectPose") { imagePath: String ->
      detectPoseInternal(imagePath)
    }

    AsyncFunction("encodeScene") { imagePath: String ->
      encodeSceneInternal(imagePath)
    }

    AsyncFunction("release") {
      releaseInternal()
      true
    }

    OnDestroy {
      releaseInternal()
    }
  }

  @Synchronized
  private fun prepareInternal(): Map<String, Any?> {
    val context = appContext.reactContext ?: return statusMap("相机还没准备好，稍后再试姿势识别")
    val modelsDir = File(context.filesDir, "frameline-models")
    if (!modelsDir.exists()) {
      modelsDir.mkdirs()
    }

    copyAssetIfPresent(context, "frameline-models/pose_landmarker_full.task", File(modelsDir, POSE_FILENAME))
    copyAssetIfPresent(context, "frameline-models/mobileclip_s0_vision.onnx", File(modelsDir, CLIP_FILENAME))

    val poseFile = File(modelsDir, POSE_FILENAME)
    val clipFile = File(modelsDir, CLIP_FILENAME)

    if (!poseFile.exists() || poseFile.length() < 1_000_000L) {
      lastMessage = "正在准备姿势识别…"
      downloadFirst(POSE_URLS, poseFile)
    }
    if (!clipFile.exists() || clipFile.length() < 1_000_000L) {
      lastMessage = "正在准备场景匹配…"
      downloadFirst(CLIP_URLS, clipFile)
    }

    poseReady = loadPose(poseFile)
    sceneReady = loadClip(clipFile)
    lastMessage = when {
      poseReady && sceneReady -> "姿势识别已就绪"
      poseReady -> "场景匹配暂不可用，可手动选模板"
      sceneReady -> "姿势识别暂不可用，仍可手动选模板"
      else -> "姿势识别暂不可用，仍可手动选模板拍照"
    }
    return statusMap(lastMessage)
  }

  @Synchronized
  private fun detectPoseInternal(imagePath: String): Map<String, Any?> {
    if (!poseReady || poseLandmarker == null) {
      return mapOf(
        "ok" to false,
        "keypoints" to emptyList<Map<String, Double>>(),
        "message" to "姿势识别暂不可用",
      )
    }
    return try {
      val bitmap = decodeUprightBitmap(imagePath) ?: return mapOf(
        "ok" to false,
        "keypoints" to emptyList<Map<String, Double>>(),
        "message" to "这一帧看不清，请再对准一些",
      )
      val mpImage = BitmapImageBuilder(bitmap).build()
      val result = poseLandmarker!!.detect(mpImage)
      bitmap.recycle()
      val pose = result.landmarks().firstOrNull()
      if (pose == null || pose.size < 33) {
        mapOf(
          "ok" to true,
          "keypoints" to emptyList<Map<String, Double>>(),
          "message" to "请让对方站进取景框",
        )
      } else {
        val keypoints = pose.take(33).map { landmark ->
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
        mapOf(
          "ok" to true,
          "keypoints" to keypoints,
          "message" to "",
        )
      }
    } catch (_: Throwable) {
      mapOf(
        "ok" to false,
        "keypoints" to emptyList<Map<String, Double>>(),
        "message" to "姿势识别暂时失败，请再试一次",
      )
    }
  }

  @Synchronized
  private fun encodeSceneInternal(imagePath: String): Map<String, Any?> {
    if (!sceneReady || ortSession == null || ortEnv == null) {
      return mapOf(
        "ok" to false,
        "embedding" to emptyList<Double>(),
        "message" to "场景匹配暂不可用，可手动选模板",
      )
    }
    return try {
      val bitmap = decodeUprightBitmap(imagePath) ?: return mapOf(
        "ok" to false,
        "embedding" to emptyList<Double>(),
        "message" to "这一帧看不清，请再对准一些",
      )
      val tensorData = clipTensor(bitmap)
      bitmap.recycle()
      val inputName = ortSession!!.inputNames.iterator().next()
      OnnxTensor.createTensor(ortEnv, tensorData, longArrayOf(1, 3, 256, 256)).use { tensor ->
        ortSession!!.run(mapOf(inputName to tensor)).use { outputs ->
          val raw = outputs[0].value
          val vector = flattenFloats(raw)
          if (vector.size != 512) {
            mapOf(
              "ok" to false,
              "embedding" to emptyList<Double>(),
              "message" to "场景匹配暂不可用，可手动选模板",
            )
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
      mapOf(
        "ok" to false,
        "embedding" to emptyList<Double>(),
        "message" to "场景匹配暂时失败，可手动选模板",
      )
    }
  }

  @Synchronized
  private fun releaseInternal() {
    try {
      poseLandmarker?.close()
    } catch (_: Throwable) {
    }
    poseLandmarker = null
    try {
      ortSession?.close()
    } catch (_: Throwable) {
    }
    ortSession = null
    poseReady = false
    sceneReady = false
  }

  private fun loadPose(modelFile: File): Boolean {
    if (!modelFile.exists()) {
      return false
    }
    return try {
      poseLandmarker?.close()
      val context = appContext.reactContext ?: return false
      val buffer = mapFile(modelFile)
      val baseOptions = BaseOptions.builder().setModelAssetBuffer(buffer).build()
      val options = PoseLandmarker.PoseLandmarkerOptions.builder()
        .setBaseOptions(baseOptions)
        .setRunningMode(RunningMode.IMAGE)
        .setNumPoses(1)
        .setMinPoseDetectionConfidence(0.35f)
        .setMinPosePresenceConfidence(0.35f)
        .setMinTrackingConfidence(0.35f)
        .build()
      poseLandmarker = PoseLandmarker.createFromOptions(context, options)
      true
    } catch (_: Throwable) {
      poseLandmarker = null
      false
    }
  }

  private fun loadClip(modelFile: File): Boolean {
    if (!modelFile.exists()) {
      return false
    }
    return try {
      ortSession?.close()
      val env = OrtEnvironment.getEnvironment()
      ortEnv = env
      val options = OrtSession.SessionOptions()
      options.setIntraOpNumThreads(2)
      ortSession = env.createSession(modelFile.absolutePath, options)
      true
    } catch (_: Throwable) {
      ortSession = null
      false
    }
  }

  private fun statusMap(message: String): Map<String, Any?> {
    return mapOf(
      "poseReady" to poseReady,
      "sceneReady" to sceneReady,
      "message" to message,
    )
  }

  companion object {
    private const val POSE_FILENAME = "pose_landmarker_full.task"
    private const val CLIP_FILENAME = "mobileclip_s0_vision.onnx"
    private val POSE_URLS = listOf(
      "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
      "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
    )
    private val CLIP_URLS = listOf(
      "https://huggingface.co/Xenova/mobileclip_s0/resolve/main/onnx/vision_model.onnx",
    )
  }
}

private fun copyAssetIfPresent(context: android.content.Context, assetPath: String, dest: File) {
  if (dest.exists() && dest.length() > 1_000_000L) {
    return
  }
  try {
    context.assets.open(assetPath).use { input ->
      FileOutputStream(dest).use { output -> input.copyTo(output) }
    }
  } catch (_: Throwable) {
    // 安装包里没有预置模型时，后续走下载缓存。
  }
}

private fun downloadFirst(urls: List<String>, dest: File) {
  val tmp = File(dest.absolutePath + ".part")
  for (url in urls) {
    try {
      downloadToFile(url, tmp)
      if (tmp.exists() && tmp.length() > 1_000_000L) {
        if (dest.exists()) {
          dest.delete()
        }
        tmp.renameTo(dest)
        return
      }
    } catch (_: Throwable) {
      tmp.delete()
    }
  }
}

private fun downloadToFile(url: String, dest: File) {
  var current = url
  repeat(5) {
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
  val bitmap = BitmapFactory.decodeFile(clean) ?: return null
  return try {
    val exif = ExifInterface(clean)
    val orientation = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      else -> return bitmap
    }
    val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    if (rotated != bitmap) {
      bitmap.recycle()
    }
    rotated
  } catch (_: Throwable) {
    bitmap
  }
}

private fun clipTensor(bitmap: Bitmap): ByteBuffer {
  val size = 256
  val width = bitmap.width
  val height = bitmap.height
  val scale = size / min(width, height).toFloat()
  val resizedW = max(size, Math.round(width * scale))
  val resizedH = max(size, Math.round(height * scale))
  val scaled = Bitmap.createScaledBitmap(bitmap, resizedW, resizedH, true)
  val left = max(0, (resizedW - size) / 2)
  val top = max(0, (resizedH - size) / 2)
  val cropped = Bitmap.createBitmap(scaled, left, top, size, size)
  if (scaled != bitmap && scaled != cropped) {
    scaled.recycle()
  }
  val pixels = IntArray(size * size)
  cropped.getPixels(pixels, 0, size, 0, 0, size, size)
  if (cropped != bitmap) {
    cropped.recycle()
  }
  val buffer = ByteBuffer.allocateDirect(1 * 3 * size * size * 4).order(ByteOrder.nativeOrder())
  val floats = buffer.asFloatBuffer()
  val plane = size * size
  val r = FloatArray(plane)
  val g = FloatArray(plane)
  val b = FloatArray(plane)
  for (i in pixels.indices) {
    val color = pixels[i]
    r[i] = ((color shr 16) and 0xFF) / 255f
    g[i] = ((color shr 8) and 0xFF) / 255f
    b[i] = (color and 0xFF) / 255f
  }
  floats.put(r)
  floats.put(g)
  floats.put(b)
  buffer.rewind()
  return buffer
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
