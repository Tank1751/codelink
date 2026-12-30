package app.daytint

import java.time.DayOfWeek
import java.time.LocalDate
import java.util.Locale
import kotlin.math.roundToInt

/** The numbers behind the month and year overviews. */
class Stats(days: Collection<Day>) {
    val rated = days.filter { it.rated }.sortedBy { it.date }
    val notes = days.filter { it.note.isNotBlank() }.sortedBy { it.date }
    val average: Double? = rated.average()

    /** How often each number was given; index 0 is the number 1. */
    val counts = IntArray(10).also { counts -> rated.forEach { counts[it.score - 1]++ } }

    val weekdays: Map<DayOfWeek, Double> =
        rated.groupBy { it.date.dayOfWeek }.mapValues { it.value.average()!! }

    /** Top and bottom days. Among equals, the ones with a note and then the latest come first. */
    fun best(count: Int) = pick(count, compareByDescending { it.score }) { it.score > middle }

    fun hardest(count: Int) = pick(count, compareBy { it.score }) { it.score <= middle }

    private val middle = rated.takeIf { it.isNotEmpty() }
        ?.let { list -> (list.minOf { it.score } + list.maxOf { it.score } - 1) / 2.0 } ?: 0.0

    private fun pick(count: Int, order: Comparator<Day>, wanted: (Day) -> Boolean): List<Day> {
        if (rated.distinctBy { it.score }.size < 2) return emptyList()
        return rated.filter(wanted)
            .sortedWith(order.thenByDescending { it.note.isNotBlank() }.thenByDescending { it.date })
            .take(count)
    }

    /** The longest run of days in a row with at least [least]. */
    fun longestRun(least: Int): Int {
        var longest = 0
        var run = 0
        var previous: LocalDate? = null
        for (day in rated) {
            run = if (day.score < least) 0 else if (run > 0 && previous?.plusDays(1) == day.date) run + 1 else 1
            longest = maxOf(longest, run)
            previous = day.date
        }
        return longest
    }

    companion object {
        fun List<Day>.average(): Double? = if (isEmpty()) null else sumOf { it.score } / size.toDouble()

        fun format(value: Double): String = String.format(Locale.ENGLISH, "%.1f", value)

        /** The score whose colour stands for an average. */
        fun nearest(value: Double) = value.roundToInt().coerceIn(1, 10)
    }
}
