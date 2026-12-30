package app.daytint

import android.app.Activity
import android.app.AlertDialog
import android.appwidget.AppWidgetManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import app.daytint.Stats.Companion.average
import java.io.IOException
import java.time.LocalDate
import java.time.YearMonth

/** The year at a glance, and below it what it adds up to. */
class YearActivity : Activity() {
    private lateinit var page: Page
    private var year = 0
    private var selected: LocalDate? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        year = state?.getInt(YEAR) ?: intent.getIntExtra(YEAR, Days.today().year)
        selected = state?.getString(SELECTED)?.let(LocalDate::parse)
        page = Page(this)
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        state.putInt(YEAR, year)
        state.putString(SELECTED, selected?.toString())
    }

    override fun onResume() {
        super.onResume()
        show()
    }

    private fun go(to: Int) {
        year = to
        selected = null
        show()
        page.scrollToTop()
    }

    private fun show() {
        val today = Days.today()
        val diary = Diary.of(this)
        val days = diary.year(year)
        val stats = Stats(days.values)
        if (year < today.year && Memory(this).markSeen(year.toString())) DayWidget.refresh(this)

        val content = page.content
        content.removeAllViews()
        content.add(
            pager(
                "$year",
                "Previous year" to { go(year - 1) },
                "Next year" to if (year < today.year) ({ go(year + 1) }) else null,
            ),
        )
        if (DayWidget.ids(this).isEmpty()) content.add(invitation())

        val average = stats.average
        val sum = when {
            average == null -> "Tap a day to rate it."
            else -> "${Stats.format(average)} on average · ${count(stats.rated.size, "day")} rated · ${count(stats.notes.size, "note")}"
        }
        val grid = YearView(this, year, today, days, { pick(it, today) }, { openMonth(it, today) })
        grid.contentDescription = "$year as a grid. $sum"
        grid.selected = selected
        yearView = grid
        content.add(
            card(null, grid, legend().below(12), text(sum, 14f, soft).apply { gravity = Gravity.CENTER }.below(8)).apply {
                setPadding(dp(12), dp(14), dp(12), dp(14))
            },
        )
        if (average != null) details(content, stats, today)
        content.add(
            card(
                "Your copy",
                text("The diary stays on this phone. Save a copy now and then, for example to your Drive.", 15f, soft).below(4),
                row(button("Save a copy") { saveCopy() }, View(this), button("Restore") { openCopy() }).apply {
                    getChildAt(1).layoutParams = LinearLayout.LayoutParams(dp(10), 1)
                }.below(12),
            ),
        )
        showPeek(days, today)
    }

    private var yearView: YearView? = null

    private fun pick(date: LocalDate, today: LocalDate) {
        if (date > today) return
        selected = date
        yearView?.selected = date
        showPeek(Diary.of(this).year(year), today)
    }

    private fun openMonth(month: YearMonth, today: LocalDate) {
        if (month <= YearMonth.from(today)) startActivity(MonthActivity.intent(this, month))
    }

    /** The bar at the bottom: the day that was tapped last, or today. */
    private fun showPeek(days: Map<LocalDate, Day>, today: LocalDate) {
        page.bottom.removeAllViews()
        val date = selected ?: today.takeIf { it.year == year }
        if (date == null) {
            page.bottom.requestApplyInsets()
            return
        }
        val day = days[date] ?: Day(date)
        val words = column(
            text(if (date == today) "Today, ${Days.short(date)}" else Days.short(date), 14f, soft),
            text(
                when {
                    day.note.isNotBlank() -> day.note
                    day.rated -> Days.word(day.score).replaceFirstChar(Char::uppercase)
                    else -> "Not rated"
                },
                16f,
            ).apply {
                maxLines = 3
                ellipsize = android.text.TextUtils.TruncateAt.END
            },
        ).apply { setPadding(dp(12), 0, dp(12), 0) }.wide()
        val open = { startActivity(DayActivity.intent(this, date)) }
        val bar = row(chip(day.score, 44), words, button(if (day.blank) "Rate" else "Edit") { open() }).apply {
            background = pressable(getColor(R.color.card), 0f)
            setPadding(dp(16), dp(10), dp(16), dp(10))
            setOnClickListener { open() }
        }
        page.bottom.addView(bar)
        page.bottom.setBackgroundColor(getColor(R.color.card))
        page.bottom.elevation = dp(8).toFloat()
        page.bottom.requestApplyInsets()
    }

    private fun legend(): View = row().apply {
        gravity = Gravity.CENTER
        addView(text("rough", 12f, soft).apply { setPadding(0, 0, dp(6), 0) })
        for (score in 1..10) {
            addView(
                View(context).apply { background = round(Palette.of(score), dp(3).toFloat()) },
                LinearLayout.LayoutParams(dp(14), dp(12)).apply { setMargins(dp(1.5f), 0, dp(1.5f), 0) },
            )
        }
        addView(text("great", 12f, soft).apply { setPadding(dp(6), 0, 0, 0) })
    }

    private fun details(content: LinearLayout, stats: Stats, today: LocalDate) {
        val months = stats.rated.groupBy { it.date.monthValue }.mapValues { it.value.average()!! }
        val bars = (1..12).map { averageBar(YearPainter.LETTERS[it - 1], months[it]) }
        content.add(
            card(
                "Month by month",
                BarsView(this, bars, most = 10.0) { openMonth(YearMonth.of(year, it + 1), today) }.below(10),
                text(monthsInWords(months), 15f, soft).below(8),
                monthButtons(months.keys.sorted()).below(10),
            ),
        )
        val run = stats.longestRun(7)
        content.add(
            card("How often each number", countBars(stats).below(10)).apply {
                if (run >= 3) add(text("Longest good stretch: $run days in a row at 7 or more.", 15f, soft).below(8))
            },
        )
        if (stats.rated.size >= 14) content.add(card("By weekday", weekdayBars(stats).below(10)))
        val best = stats.best(5)
        val hardest = stats.hardest(5)
        if (best.isNotEmpty()) content.add(card("Best days", *best.map(::dayLine).toTypedArray()))
        if (hardest.isNotEmpty()) content.add(card("Hardest days", *hardest.map(::dayLine).toTypedArray()))
    }

    private fun monthsInWords(months: Map<Int, Double>): String {
        val best = months.maxBy { it.value }
        val hardest = months.minBy { it.value }
        if (Stats.format(best.value) == Stats.format(hardest.value)) return "Open a month to look back at it."
        fun name(month: Int) = Days.month(YearMonth.of(year, month))
        return "Best month: ${name(best.key)}. Hardest: ${name(hardest.key)}."
    }

    private fun monthButtons(months: List<Int>): View = column().apply {
        for (part in months.chunked(4)) {
            val line = row()
            for (index in 0..3) {
                val month = part.getOrNull(index)?.let { YearMonth.of(year, it) }
                val view = if (month == null) TextView(context) else button(Days.month(month).take(3)) {
                    startActivity(MonthActivity.intent(context, month))
                }.apply {
                    contentDescription = Days.month(month)
                    setPadding(0, 0, 0, 0)
                }
                line.addView(view.wide().apply { (layoutParams as LinearLayout.LayoutParams).setMargins(dp(3), dp(3), dp(3), dp(3)) })
            }
            add(line)
        }
    }

    private fun invitation(): View = card(
        "Put it on your home screen",
        text("That is where you rate your day with one tap. You never have to open this app for it.", 15f, soft).below(4),
        button("Add the widget", main = true) {
            val manager = AppWidgetManager.getInstance(this)
            val asked = manager.isRequestPinAppWidgetSupported &&
                manager.requestPinAppWidget(ComponentName(this, DayWidget::class.java), null, null)
            if (!asked) say("Hold an empty spot on your home screen, then choose Widgets and Daytint.")
        }.below(12),
    )

    // The system's file picker needs no permission to storage.

    private fun saveCopy() = pickFile(
        Intent(Intent.ACTION_CREATE_DOCUMENT).setType("text/csv").putExtra(Intent.EXTRA_TITLE, "daytint-${Days.today()}.csv"),
        SAVE,
    )

    private fun openCopy() = pickFile(Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*"), RESTORE)

    @Suppress("DEPRECATION")
    private fun pickFile(intent: Intent, request: Int) = try {
        startActivityForResult(intent.addCategory(Intent.CATEGORY_OPENABLE), request)
    } catch (_: ActivityNotFoundException) {
        say("This phone has no file picker.")
    }

    @Deprecated("The replacement would need a library")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        val file = data?.data
        if (result != RESULT_OK || file == null) return
        when (request) {
            SAVE -> write(file)
            RESTORE -> read(file)
        }
    }

    private fun write(file: Uri) {
        val days = Diary.of(this).all().values
        try {
            val stream = contentResolver.openOutputStream(file, "wt") ?: throw IOException()
            stream.use { it.write(Backup.write(days).toByteArray()) }
            say("Saved ${count(days.size, "day")}")
        } catch (_: Exception) { // A file picker's app may fail in any way it likes.
            say("The copy could not be saved.")
        }
    }

    private fun read(file: Uri) {
        val result = try {
            contentResolver.openInputStream(file)?.use { Backup.read(it.readBytes().toString(Charsets.UTF_8)) }
        } catch (_: Exception) {
            null
        }
        if (result == null || result.days.isEmpty()) {
            say("There is no Daytint diary in this file.")
            return
        }
        val skipped = if (result.skipped > 0) " ${count(result.skipped, "line")} could not be read and will be left out." else ""
        AlertDialog.Builder(this)
            .setTitle("Restore ${count(result.days.size, "day")}?")
            .setMessage("They replace the same days on this phone. All other days stay as they are.$skipped")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Restore") { _, _ ->
                Diary.of(this).saveAll(result.days)
                DayWidget.refresh(this)
                show()
            }
            .show()
    }

    private fun count(number: Int, what: String) = "$number $what${if (number == 1) "" else "s"}"

    private fun say(message: String) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()

    companion object {
        private const val YEAR = "year"
        private const val SELECTED = "selected"
        private const val SAVE = 1
        private const val RESTORE = 2

        fun intent(context: Context, year: Int): Intent = Intent(context, YearActivity::class.java).putExtra(YEAR, year)
    }
}
