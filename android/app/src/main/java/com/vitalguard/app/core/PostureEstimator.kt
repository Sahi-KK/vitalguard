package com.vitalguard.app.core

import kotlin.math.abs

/**
 * Pure-Kotlin Posture & Viewing Distance Estimator.
 * Consumes ONLY ephemeral eye midpoint/distance floats computed in RAM — zero image bytes.
 * Abstracted behind [PostureEstimator] so ML Kit or another detector can be plugged in later.
 */
object PostureEstimator {

    enum class PostureStatus {
        NO_FACE,
        GOOD,
        TOO_CLOSE,
        TILT_CHECK,
        SLOUCH_LOW
    }

    data class EyeSample(
        val eyeDistancePx: Float,
        val midXNormalized: Float,
        val midYNormalized: Float,
        val confidence: Float = 1.0f
    )

    data class PostureCalibration(
        val baselineEyeDistancePx: Float,
        val baselineMidYNormalized: Float
    )

    data class PostureCheckResult(
        val status: PostureStatus,
        val distanceRatio: Float,
        val verticalOffset: Float,
        val headline: String,
        val guidance: String
    )

    interface Estimator {
        fun estimate(sample: EyeSample?, calibration: PostureCalibration): PostureCheckResult
    }

    /**
     * Heuristic estimator comparing current inter-ocular distance and vertical eye midpoint
     * against a user's calibrated arm's-length upright posture baseline.
     */
    class EyeDistanceHeuristicEstimator(
        private val tooCloseRatioThreshold: Float = 1.28f,
        private val verticalDropThreshold: Float = 0.14f,
        private val horizontalDriftThreshold: Float = 0.24f,
        private val minConfidence: Float = 0.4f
    ) : Estimator {

        override fun estimate(sample: EyeSample?, calibration: PostureCalibration): PostureCheckResult {
            if (sample == null || sample.confidence < minConfidence || sample.eyeDistancePx <= 1f) {
                return PostureCheckResult(
                    status = PostureStatus.NO_FACE,
                    distanceRatio = 0f,
                    verticalOffset = 0f,
                    headline = "Face Not Centered",
                    guidance = "Improve front lighting and hold phone at arm's length facing you."
                )
            }

            val baseDist = calibration.baselineEyeDistancePx.coerceAtLeast(10f)
            val ratio = sample.eyeDistancePx / baseDist
            // Positive verticalOffset means eyes dropped lower in the frame (slouch / chin drop).
            val verticalOffset = sample.midYNormalized - calibration.baselineMidYNormalized
            val horizontalDrift = abs(sample.midXNormalized - 0.5f)

            return when {
                ratio >= tooCloseRatioThreshold -> PostureCheckResult(
                    status = PostureStatus.TOO_CLOSE,
                    distanceRatio = ratio,
                    verticalOffset = verticalOffset,
                    headline = "Screen Too Close",
                    guidance = "Push the screen back to arm's length and look 20 ft away for 20 seconds."
                )
                verticalOffset >= verticalDropThreshold -> PostureCheckResult(
                    status = PostureStatus.SLOUCH_LOW,
                    distanceRatio = ratio,
                    verticalOffset = verticalOffset,
                    headline = "Tech-Neck / Slouch Check",
                    guidance = "Lift chest slightly, tuck chin gently back, and raise phone to eye level."
                )
                horizontalDrift >= horizontalDriftThreshold -> PostureCheckResult(
                    status = PostureStatus.TILT_CHECK,
                    distanceRatio = ratio,
                    verticalOffset = verticalOffset,
                    headline = "Head Drift / Side Tilt",
                    guidance = "Square your shoulders directly behind the screen to avoid neck strain."
                )
                else -> PostureCheckResult(
                    status = PostureStatus.GOOD,
                    distanceRatio = ratio,
                    verticalOffset = verticalOffset,
                    headline = "Good Distance & Alignment",
                    guidance = "Keep shoulders relaxed and blink slowly 10 times."
                )
            }
        }
    }
}
