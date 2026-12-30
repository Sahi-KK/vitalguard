package com.vitalguard.app.core

import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/**
 * VitalGuard IST (Asia/Kolkata) Date, Window & Daily Anchor Helpers.
 * Pure Kotlin/JVM using java.time (available on Android API 26+ and JVM 8+).
 */
object IstTime {
    const val DEFAULT_TIMEZONE: String = "Asia/Kolkata"

    private val DATE_KEY_RE = Regex("^([0-9]{4})_([0-9]{2})_([0-9]{2})$")
    private val ISO_DATE_RE = Regex("^([0-9]{4})-([0-9]{2})-([0-9]{2})$")
    private val HHMM_RE = Regex("^([01][0-9]|2[0-3]):([0-5][0-9])$")

    data class AnchorPhase(
        val phase: String,
        val label: String,
        val isCurfew: Boolean,
        val isEatingWindow: Boolean,
        val isLateNightEatingLock: Boolean,
        val isFirstPickupGuard: Boolean,
        val isSpfReapplyWindow: Boolean,
        val isBreakfastOverdueWindow: Boolean
    )

    data class GlowUpProgress(
        val glowUpDay: Int,
        val phaseId: String,
        val phaseLabel: String
    )

    private fun resolveZone(timezone: String): ZoneId {
        return try {
            ZoneId.of(timezone)
        } catch (_: Exception) {
            ZoneId.of(DEFAULT_TIMEZONE)
        }
    }

    /**
     * Returns YYYY_MM_DD in IST (or supplied IANA timezone) for Firestore log_YYYY_MM_DD IDs.
     */
    fun getIstDateKey(ms: Long = System.currentTimeMillis(), timezone: String = DEFAULT_TIMEZONE): String {
        val zdt = Instant.ofEpochMilli(ms).atZone(resolveZone(timezone))
        return "%04d_%02d_%02d".format(zdt.year, zdt.monthValue, zdt.dayOfMonth)
    }

    /**
     * Returns YYYY-MM-DD in IST (or supplied IANA timezone).
     */
    fun getIstIsoDate(ms: Long = System.currentTimeMillis(), timezone: String = DEFAULT_TIMEZONE): String {
        val zdt = Instant.ofEpochMilli(ms).atZone(resolveZone(timezone))
        return "%04d-%02d-%02d".format(zdt.year, zdt.monthValue, zdt.dayOfMonth)
    }

    fun getIstLogDocId(ms: Long = System.currentTimeMillis(), timezone: String = DEFAULT_TIMEZONE): String =
        "log_${getIstDateKey(ms, timezone)}"

    /**
     * Returns minutes since local midnight (0..1439) in IST (or supplied timezone).
     */
    fun getIstMinutesOfDay(ms: Long = System.currentTimeMillis(), timezone: String = DEFAULT_TIMEZONE): Int {
        val zdt = Instant.ofEpochMilli(ms).atZone(resolveZone(timezone))
        return zdt.hour * 60 + zdt.minute
    }

    /**
     * Returns 0 (Sun) .. 6 (Sat) matching shared/lib/istTime.mjs.
     */
    fun getIstDayOfWeek(ms: Long = System.currentTimeMillis(), timezone: String = DEFAULT_TIMEZONE): Int {
        val zdt = Instant.ofEpochMilli(ms).atZone(resolveZone(timezone))
        return zdt.dayOfWeek.value % 7
    }

    /**
     * Formats timestamp as "8:00 AM IST" / "11:15 PM IST".
     */
    fun formatIstTime12h(
        ms: Long = System.currentTimeMillis(),
        timezone: String = DEFAULT_TIMEZONE,
        includeTzLabel: Boolean = true
    ): String {
        val zdt = Instant.ofEpochMilli(ms).atZone(resolveZone(timezone))
        val period = if (zdt.hour >= 12) "PM" else "AM"
        val hour12 = if (zdt.hour % 12 == 0) 12 else zdt.hour % 12
        val suffix = if (includeTzLabel && timezone == DEFAULT_TIMEZONE) " IST" else ""
        return "%d:%02d %s%s".format(hour12, zdt.minute, period, suffix)
    }

    fun parseHHMM(hhmm: String): Int {
        val m = HHMM_RE.matchEntire(hhmm.trim())
            ?: throw IllegalArgumentException("Invalid HH:MM time string: \"$hhmm\".")
        val h = m.groupValues[1].toInt()
        val min = m.groupValues[2].toInt()
        return h * 60 + min
    }

    fun formatHHMM(minutesOfDay: Int): String {
        val wrapped = ((minutesOfDay % 1440) + 1440) % 1440
        return "%02d:%02d".format(wrapped / 60, wrapped % 60)
    }

    fun formatHHMM12h(hhmm: String): String {
        val mins = parseHHMM(hhmm)
        val h = mins / 60
        val m = mins % 60
        val period = if (h >= 12) "PM" else "AM"
        val h12 = if (h % 12 == 0) 12 else h % 12
        return "%d:%02d %s".format(h12, m, period)
    }

    private fun isRealDate(year: Int, month: Int, day: Int): Boolean {
        if (year < 1970 || year > 2999 || month < 1 || month > 12 || day < 1 || day > 31) {
            return false
        }
        return try {
            LocalDate.of(year, month, day)
            true
        } catch (_: DateTimeException) {
            false
        }
    }

    /**
     * Validates YYYY_MM_DD represents a real Gregorian calendar date (rejects Feb 31, non-leap Feb 29).
     */
    fun isValidCalendarDateKey(dateKey: String): Boolean {
        val m = DATE_KEY_RE.matchEntire(dateKey) ?: return false
        return isRealDate(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt())
    }

    fun isValidIsoDate(isoDate: String): Boolean {
        val m = ISO_DATE_RE.matchEntire(isoDate) ?: return false
        return isRealDate(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt())
    }

    fun dateKeyToIso(dateKey: String): String {
        if (!isValidCalendarDateKey(dateKey)) {
            throw IllegalArgumentException("Invalid calendar dateKey: $dateKey")
        }
        return dateKey.replace('_', '-')
    }

    fun isoToDateKey(isoDate: String): String {
        if (!isValidIsoDate(isoDate)) {
            throw IllegalArgumentException("Invalid calendar ISO date: $isoDate")
        }
        return isoDate.replace('-', '_')
    }

    fun diffCalendarDays(fromIso: String, toIso: String): Int {
        if (!isValidIsoDate(fromIso) || !isValidIsoDate(toIso)) {
            throw IllegalArgumentException("diffCalendarDays requires valid YYYY-MM-DD dates.")
        }
        val from = LocalDate.parse(fromIso)
        val to = LocalDate.parse(toIso)
        return ChronoUnit.DAYS.between(from, to).toInt()
    }

    /**
     * Checks if [nowMin] (0..1439) falls in [startHHMM, endHHMM), supporting midnight wraparound
     * (e.g. "23:15" to "07:30"). Equal start/end represents a full 24-hour window.
     */
    fun isTimeInWindow(nowMin: Int, startHHMM: String, endHHMM: String): Boolean {
        require(nowMin in 0..1439) { "nowMin must be in 0..1439 (got $nowMin)." }
        val start = parseHHMM(startHHMM)
        val end = parseHHMM(endHHMM)
        if (start == end) return true
        return if (start < end) {
            nowMin in start until end
        } else {
            // Midnight wraparound (e.g. 23:15 -> 07:30)
            nowMin >= start || nowMin < end
        }
    }

    /**
     * Computes current daily anchor phase matching shared/lib/istTime.mjs.
     */
    fun getAnchorPhase(
        nowMin: Int,
        wake: String = "08:00",
        eatStart: String = "09:00",
        eatEnd: String = "21:00",
        windDown: String = "23:15",
        sleep: String = "00:00"
    ): AnchorPhase {
        val wakeMin = parseHHMM(wake)
        val firstPickupStart = formatHHMM(wakeMin - 30)
        val firstPickupEnd = formatHHMM(wakeMin + 30)

        val isCurfew = isTimeInWindow(nowMin, windDown, "07:30")
        val isEatingWindow = isTimeInWindow(nowMin, eatStart, eatEnd)
        val isLateNightEatingLock = !isEatingWindow

        val phase: String
        val label: String
        when {
            isTimeInWindow(nowMin, windDown, sleep) ||
                (sleep == "00:00" && isTimeInWindow(nowMin, windDown, "23:59")) -> {
                phase = "wind_down"
                label = "Wind-Down & Digital Curfew"
            }
            isTimeInWindow(nowMin, sleep, firstPickupStart) -> {
                phase = "sleep_curfew"
                label = "Sleep Curfew"
            }
            isTimeInWindow(nowMin, firstPickupStart, eatStart) -> {
                phase = "wake_morning"
                label = "Morning Wake Mission"
            }
            isTimeInWindow(nowMin, eatEnd, windDown) -> {
                phase = "evening_lock"
                label = "Kitchen Closed · Evening Unwind"
            }
            isTimeInWindow(nowMin, eatStart, "11:00") -> {
                phase = "morning_fuel"
                label = "Breakfast & Morning Routine"
            }
            isTimeInWindow(nowMin, "13:30", "14:30") -> {
                phase = "midday_spf"
                label = "Midday Reset & SPF Reapply"
            }
            else -> {
                phase = "daytime_focus"
                label = "Daytime Focus & Eating Window"
            }
        }

        return AnchorPhase(
            phase = phase,
            label = label,
            isCurfew = isCurfew,
            isEatingWindow = isEatingWindow,
            isLateNightEatingLock = isLateNightEatingLock,
            isFirstPickupGuard = isTimeInWindow(nowMin, firstPickupStart, firstPickupEnd),
            isSpfReapplyWindow = isTimeInWindow(nowMin, "13:30", "14:30"),
            isBreakfastOverdueWindow = isTimeInWindow(nowMin, "10:00", "12:00")
        )
    }

    fun getGlowUpDayAndPhase(startDateIso: String, todayIso: String): GlowUpProgress {
        val delta = diffCalendarDays(startDateIso, todayIso)
        val glowUpDay = maxOf(1, delta + 1)
        return when {
            glowUpDay <= 30 -> GlowUpProgress(
                glowUpDay = glowUpDay,
                phaseId = "phase_rhythm",
                phaseLabel = "Days 1–30: Lock the Rhythm"
            )
            glowUpDay <= 60 -> GlowUpProgress(
                glowUpDay = glowUpDay,
                phaseId = "phase_consistency",
                phaseLabel = "Days 31–60: Consistency Over Intensity"
            )
            else -> GlowUpProgress(
                glowUpDay = glowUpDay,
                phaseId = "phase_glow_up",
                phaseLabel = "Days 61–90: Compound Glow-Up"
            )
        }
    }
}
