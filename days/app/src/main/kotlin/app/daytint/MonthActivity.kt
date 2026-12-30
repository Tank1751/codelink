package app.daytint

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import java.time.DayOfWeek
import java.time.YearMonth
import java.time.temporal.WeekFields
import java.util.Locale
import kotlin.math.abs

/** One month: how it was on the whole, its calendar, and what the notes say. */
class MonthActivity : Activity() {
    private lateinit var page: Page
    private lateinit var month: YearMonth

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        month = YearMonth.parse(state?.getString(MONTH) ?: intent.getStringExtra(MONTH))
        page = Page(this)
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        state.putString(MONTH, month.toString())
    }

    override fun onResume() {
        super.onResume()
        show()
    }

    private fun go(to: YearMonth) {
        month = to
        show()
        page.scrollToTop()
    }

    private fun show() {
        val today = Days.today()
        val current = YearMonth.from(today)
        val diary = Diary.of(this)
        val days = diary.between(month.atDay(1), month.atEndOfMonth())
        val stats = Stats(days.values)
        val before = Stats(diary.between(month.minusMonths(1).atDay(1), month.minusMonths(1).atEndOfMonth()).values)
        if (month < current && Memory(this).markSeen(month.toString())) DayWidget.refresh(this)

        val content = page.content
        content.removeAllViews()
        content.add(
            pager(
                "${Days.month(month)} ${month.year}",
                "Previous month" to { go(month.minusMonths(1)) },
                "Next month" to if (month < current) ({ go(month.plusMonths(1)) }) else null,
            ),
        )
        content.add(summary(stats, before, month == current))
        content.add(
            card(null, MonthView(this, month, today, days) { startActivity(DayActivity.intent(this, it)) }.apply {
                contentDescription = "Calendar of ${Days.month(month)}. The days are also listed below."
            }),
        )
        if (stats.rated.isNotEmpty()) {
            val best = stats.best(3)
            val hardest = stats.hardest(3)
            if (best.isNotEmpty()) content.add(card("Best days", *best.map(::dayLine).toTypedArray()))
            if (hardest.isNotEmpty()) content.add(card("Hardest days", *hardest.map(::dayLine).toTypedArray()))
            content.add(card("How often each number", countBars(stats).below(10)))
            if (stats.rated.size >= 10) content.add(card("By weekday", weekdayBars(stats).below(10)))
        }
        if (stats.notes.isNotEmpty()) {
            content.add(card("All notes", *stats.notes.map(::dayLine).toTypedArray()))
        }
    }

    private fun summary(stats: Stats, before: Stats, running: Boolean) = card(null).apply {
        val average = stats.average
        if (average == null) {
            add(text("No days rated", 17f, strong = true))
            add(text("Tap a day in the calendar to add one.", 15f, soft).below(4))
            return@apply
        }
        val square = chip(Stats.nearest(average), 76).apply {
            text = Stats.format(average)
            textSize = 28f
        }
        val lines = column(
            text(if (running) "Average so far" else "Average", 17f, strong = true),
            text(compare(average, before.average), 15f, soft),
            text("${stats.rated.size} of ${month.lengthOfMonth()} days rated", 15f, soft),
        ).apply { setPadding(dp(16), 0, 0, 0) }.wide()
        add(row(square, lines).apply { gravity = Gravity.CENTER_VERTICAL })
        val run = stats.longestRun(7)
        if (run >= 3) add(text("Longest good stretch: $run days in a row at 7 or more.", 15f).below(12))
    }

    private fun compare(average: Double, before: Double?): String {
        val name = Days.month(month.minusMonths(1))
        // Compare what is shown, so that 6.4 after 6.4 never reads as a change.
        val change = before?.let { Stats.format(average).toDouble() - Stats.format(it).toDouble() }
        return when {
            change == null -> "out of 10"
            abs(change) < 0.05 -> "The same as $name"
            else -> "${Stats.format(abs(change))} ${if (change > 0) "higher" else "lower"} than $name"
        }
    }

    companion object {
        private const val MONTH = "month"

        fun intent(context: Context, month: YearMonth): Intent =
            Intent(context, MonthActivity::class.java).putExtra(MONTH, month.toString())
    }
}

/** The average of each weekday, in the order of the phone's calendar. */
fun Context.weekdayBars(stats: Stats): BarsView {
    val first: DayOfWeek = WeekFields.of(Locale.getDefault()).firstDayOfWeek
    val bars = (0L..6L).map { first.plus(it) }.map { day ->
        averageBar(day.name.take(3).lowercase().replaceFirstChar(Char::uppercase), stats.weekdays[day])
    }
    return BarsView(this, bars, most = 10.0)
}
