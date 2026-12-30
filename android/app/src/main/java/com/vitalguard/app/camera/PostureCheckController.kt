package com.vitalguard.app.camera

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.PointF
import android.graphics.Rect
import android.graphics.YuvImage
import android.media.FaceDetector
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.vitalguard.app.core.PostureEstimator
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors

/**
 * Tap-to-run ONLY on-device CameraX posture & eye-distance check.
 *
 * STRICT ZERO-STORAGE GUARANTEE:
 *  - Uses ImageAnalysis (STRATEGY_KEEP_ONLY_LATEST) ONLY — NO ImageCapture, NO VideoCapture,
 *    NO MediaStore, NO disk cache, NO network upload.
 *  - Converts each frame strictly in RAM to RGB_565, runs android.media.FaceDetector, extracts
 *    eye midpoint/distance floats, and recycles/closes buffers inside finally{}.
 *  - Unbinds immediately when user taps Stop or leaves PostureCheckScreen.
 */
class PostureCheckController(
    private val context: Context,
    private val estimator: PostureEstimator.Estimator = PostureEstimator.EyeDistanceHeuristicEstimator()
) {
    private val analysisExecutor = Executors.newSingleThreadExecutor()
    private var cameraProvider: ProcessCameraProvider? = null
    private var lastAnalyzedAtMs: Long = 0L

    @Volatile
    private var lastSample: PostureEstimator.EyeSample? = null

    fun start(
        lifecycleOwner: LifecycleOwner,
        calibrationProvider: () -> PostureEstimator.PostureCalibration,
        onResult: (PostureEstimator.PostureCheckResult, PostureEstimator.EyeSample?) -> Unit,
        onError: (String) -> Unit
    ) {
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener({
            try {
                val provider = future.get()
                cameraProvider = provider
                val analysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()

                analysis.setAnalyzer(analysisExecutor) { imageProxy ->
                    val nowMs = System.currentTimeMillis()
                    if (nowMs - lastAnalyzedAtMs < 650L) {
                        imageProxy.close()
                        return@setAnalyzer
                    }
                    lastAnalyzedAtMs = nowMs
                    var rawBitmap: Bitmap? = null
                    var uprightBitmap: Bitmap? = null
                    try {
                        rawBitmap = imageProxyToRgb565Bitmap(imageProxy)
                        if (rawBitmap == null) {
                            imageProxy.close()
                            return@setAnalyzer
                        }
                        val rot = imageProxy.imageInfo.rotationDegrees
                        uprightBitmap = ensureEvenWidth(
                            if (rot != 0) rotateBitmap(rawBitmap, rot.toFloat()) else rawBitmap
                        )
                        val sample = detectPrimaryFaceSample(uprightBitmap)
                        lastSample = sample
                        val result = estimator.estimate(sample, calibrationProvider())
                        ContextCompat.getMainExecutor(context).execute {
                            onResult(result, sample)
                        }
                    } catch (_: Exception) {
                        ContextCompat.getMainExecutor(context).execute {
                            onResult(
                                estimator.estimate(null, calibrationProvider()),
                                null
                            )
                        }
                    } finally {
                        if (uprightBitmap != null && uprightBitmap !== rawBitmap && !uprightBitmap.isRecycled) {
                            uprightBitmap.recycle()
                        }
                        if (rawBitmap != null && !rawBitmap.isRecycled) {
                            rawBitmap.recycle()
                        }
                        imageProxy.close()
                    }
                }

                provider.unbindAll()
                provider.bindToLifecycle(
                    lifecycleOwner,
                    CameraSelector.DEFAULT_FRONT_CAMERA,
                    analysis
                )
            } catch (e: Exception) {
                onError("Unable to open front camera: ${e.message ?: "unavailable"}")
            }
        }, ContextCompat.getMainExecutor(context))
    }

    fun latestSample(): PostureEstimator.EyeSample? = lastSample

    fun stop() {
        try {
            cameraProvider?.unbindAll()
        } catch (_: Exception) {
            // Safe shutdown
        }
        cameraProvider = null
        lastSample = null
    }

    fun release() {
        stop()
        analysisExecutor.shutdownNow()
    }

    private fun detectPrimaryFaceSample(bitmap: Bitmap): PostureEstimator.EyeSample? {
        val detector = FaceDetector(bitmap.width, bitmap.height, 1)
        val faces = arrayOfNulls<FaceDetector.Face>(1)
        val count = detector.findFaces(bitmap, faces)
        val face = (if (count > 0) faces[0] else null) ?: return null
        val mid = PointF()
        face.getMidPoint(mid)
        return PostureEstimator.EyeSample(
            eyeDistancePx = face.eyesDistance(),
            midXNormalized = (mid.x / bitmap.width.toFloat()).coerceIn(0f, 1f),
            midYNormalized = (mid.y / bitmap.height.toFloat()).coerceIn(0f, 1f),
            confidence = face.confidence()
        )
    }

    private fun imageProxyToRgb565Bitmap(imageProxy: ImageProxy): Bitmap? {
        if (imageProxy.format != ImageFormat.YUV_420_888 || imageProxy.planes.size < 3) return null
        val width = imageProxy.width
        val height = imageProxy.height
        val yPlane = imageProxy.planes[0]
        val uPlane = imageProxy.planes[1]
        val vPlane = imageProxy.planes[2]

        val nv21 = ByteArray(width * height + (width * height) / 2)

        // Copy Y plane respecting rowStride and pixelStride
        val yBuf = yPlane.buffer
        val yRowStride = yPlane.rowStride
        val yPixelStride = yPlane.pixelStride
        var outPos = 0
        for (row in 0 until height) {
            val rowStart = row * yRowStride
            if (yPixelStride == 1) {
                yBuf.position(rowStart)
                yBuf.get(nv21, outPos, width)
                outPos += width
            } else {
                for (col in 0 until width) {
                    nv21[outPos++] = yBuf.get(rowStart + col * yPixelStride)
                }
            }
        }

        // Interleave VU for NV21 respecting chroma rowStride and pixelStride
        val uBuf = uPlane.buffer
        val vBuf = vPlane.buffer
        val uvRowStride = uPlane.rowStride
        val uvPixelStride = uPlane.pixelStride
        val vRowStride = vPlane.rowStride
        val vPixelStride = vPlane.pixelStride
        val chromaHeight = height / 2
        val chromaWidth = width / 2
        for (row in 0 until chromaHeight) {
            for (col in 0 until chromaWidth) {
                val vIdx = row * vRowStride + col * vPixelStride
                val uIdx = row * uvRowStride + col * uvPixelStride
                if (outPos + 1 < nv21.size && vIdx < vBuf.limit() && uIdx < uBuf.limit()) {
                    nv21[outPos++] = vBuf.get(vIdx)
                    nv21[outPos++] = uBuf.get(uIdx)
                }
            }
        }

        val out = ByteArrayOutputStream()
        val yuv = YuvImage(nv21, ImageFormat.NV21, width, height, null)
        yuv.compressToJpeg(Rect(0, 0, width, height), 72, out)
        val jpegBytes = out.toByteArray()
        val opts = BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.RGB_565
            inSampleSize = 2
        }
        return BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.size, opts)
    }

    private fun rotateBitmap(src: Bitmap, degrees: Float): Bitmap {
        val m = Matrix().apply { postRotate(degrees) }
        return Bitmap.createBitmap(src, 0, 0, src.width, src.height, m, true)
    }

    private fun ensureEvenWidth(src: Bitmap): Bitmap {
        return if (src.width % 2 == 0) {
            src
        } else {
            Bitmap.createBitmap(src, 0, 0, src.width - 1, src.height)
        }
    }
}
