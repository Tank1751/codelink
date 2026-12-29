package app.stepoff

import java.time.LocalDate

data class DaySteps(val day: LocalDate, val steps: Long)

/** The days we care about: today and the seven before it, in the phone's own time zone. */
object StepDays {
    const val DAYS_BACK = 7L

    fun first(today: LocalDate): LocalDate = today.minusDays(DAYS_BACK)

    /** One entry per day that has steps, oldest first, nothing outside the window. */
    fun tidy(buckets: List<DaySteps>, today: LocalDate): List<DaySteps> =
        buckets
            .filter { it.steps > 0 && it.day >= first(today) && it.day <= today }
            .groupBy { it.day }
            .map { (day, parts) -> DaySteps(day, parts.sumOf { it.steps }) }
            .sortedBy { it.day }

    fun stepsToday(days: List<DaySteps>, today: LocalDate): Long =
        days.filter { it.day == today }.sumOf { it.steps }

    /** Today and the six days before it. */
    fun stepsThisWeek(days: List<DaySteps>, today: LocalDate): Long =
        days.filter { it.day > today.minusDays(7) && it.day <= today }.sumOf { it.steps }
}
