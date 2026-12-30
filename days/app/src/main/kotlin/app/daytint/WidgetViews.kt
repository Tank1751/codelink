package app.daytint

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import java.time.LocalDate
import kotlin.math.roundToInt

/** Builds the widget for one size. */
class WidgetViews(private val context: Context, private val face: Face, private val days: Map<LocalDate, Day>, private val today: LocalDate) {

    /** What fits into a widget of a given size, in dp. */
    data class Plan(val oneRow: Boolean, val header: Boolean, val padding: Int, val gridHeight: Int, val upright: Boolean) {
        companion object {
            fun of(size: SizeF, fontScale: Float): Plan {
                val header = size.height >= 58 + 20 * fontScale
                val oneRow = size.height < 140 && size.width >= 230
                val padding = if (size.height < 110) 8 else 14
                val inside = size.height - 2 * padding
                // Two rows of numbers with comfortable room for a thumb come first, the year gets the rest.
                val rest = inside - 46 * fontScale - 100 - 10
                val upright = rest >= 270
                val grid = if (size.width >= 230 && rest >= 84) rest.toInt() else 0
                return Plan(oneRow, header, padding, grid, upright)
            }
        }
    }

    fun build(size: SizeF): RemoteViews {
        val plan = Plan.of(size, context.resources.configuration.fontScale)
        val views = RemoteViews(context.packageName, if (plan.oneRow) R.layout.widget_flat else R.layout.widget)
        val padding = px(plan.padding.toFloat())
        views.setViewPadding(android.R.id.background, padding, padding, padding, padding)
        header(views, plan.header, narrow = size.width < 230)
        numbers(views)
        if (!plan.oneRow) year(views, plan, size.width - 2 * plan.padding - 4)
        return views
    }

    private fun header(views: RemoteViews, show: Boolean, narrow: Boolean) {
        views.setViewVisibility(R.id.header, if (show) View.VISIBLE else View.GONE)
        val recap = face.recap
        val pill = face.pill
        // Too narrow for a button next to the date: the line below the date does its job.
        val merged = narrow && recap == null && pill != null
        views.setTextViewText(R.id.title, if (narrow) Days.short(face.day.date) else face.title)
        views.setTextViewText(R.id.subtitle, if (merged) "${pill!!.text} ›" else face.subtitle)
        views.setColor(R.id.subtitle, "setTextColor", if (recap != null || merged) R.color.accent else R.color.ink_soft)
        views.setOnClickPendingIntent(
            R.id.header_text,
            if (recap != null) openRecap(recap) else if (merged) pillTap(pill!!) else openYear(),
        )
        views.setViewVisibility(R.id.pill, if (pill != null && !narrow) View.VISIBLE else View.GONE)
        if (pill != null) {
            views.setTextViewText(R.id.pill, pill.text)
            views.setOnClickPendingIntent(R.id.pill, pillTap(pill))
        }
    }

    private fun pillTap(pill: Face.Pill): PendingIntent = when (pill.action) {
        Face.Action.NOTE -> openNote(pill.date)
        Face.Action.CATCH_UP -> tap(TapReceiver.catchUp(context, true))
        Face.Action.BACK -> tap(TapReceiver.catchUp(context, false))
    }

    private fun numbers(views: RemoteViews) {
        val chosen = face.day.score
        for (score in 1..10) {
            val id = CELLS[score - 1]
            val full = !face.day.rated || score == chosen
            val color = if (full) Palette.of(score) else Palette.pale(score)
            views.setColorStateList(id, "setBackgroundTintList", ColorStateList.valueOf(color))
            if (full) views.setTextColor(id, Palette.on(score)) else views.setColor(id, "setTextColor", R.color.ink_soft)
            views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_DIP, if (score == chosen) 23f else 17f)
            if (score == chosen) {
                // Tapping the chosen number again opens the note, also where the widget is too flat for the pill.
                views.setContentDescription(id, "$score, chosen. Tap for the note")
                views.setOnClickPendingIntent(id, openNote(face.day.date))
            } else {
                views.setContentDescription(id, "$score, ${Days.word(score)}")
                views.setOnClickPendingIntent(id, tap(TapReceiver.rate(context, face.day.date, score, face.catchingUp)))
            }
        }
    }

    private fun year(views: RemoteViews, plan: Plan, width: Float) {
        val show = plan.gridHeight > 0
        views.setViewVisibility(R.id.year, if (show) View.VISIBLE else View.GONE)
        if (!show) return
        val density = context.resources.displayMetrics.density
        val bitmap = Bitmap.createBitmap(px(width), px(plan.gridHeight.toFloat()), Bitmap.Config.ARGB_8888)
        // Half see-through greys, because the same picture is shown on the light and the dark card.
        val colors = YearPainter.Colors(0xFF808E86.toInt(), 0x38808E86, 0x18808E86, 0xFF808E86.toInt())
        YearPainter(face.day.date.year, today, plan.upright, density, colors)
            .draw(Canvas(bitmap), bitmap.width.toFloat(), bitmap.height.toFloat(), days, notes = false)
        views.setViewLayoutHeight(R.id.year, plan.gridHeight.toFloat(), TypedValue.COMPLEX_UNIT_DIP)
        views.setImageViewBitmap(R.id.year, bitmap)
        views.setOnClickPendingIntent(R.id.year, openYear())
    }

    private fun openNote(date: LocalDate) = open(DayActivity.intent(context, date, type = true), "note/$date")

    private fun openYear() = open(Intent(context, YearActivity::class.java), "year")

    /** A month gets its year behind it, so that Back leads there. */
    private fun openRecap(recap: Face.Recap): PendingIntent {
        val year = YearActivity.intent(context, recap.year)
        val month = recap.month?.let { MonthActivity.intent(context, it) }
        return open(listOfNotNull(year, month), "recap/${recap.key}")
    }

    private fun open(intent: Intent, name: String) = open(listOf(intent), name)

    private fun open(intents: List<Intent>, name: String): PendingIntent {
        intents.forEach { it.data = Uri.parse("daytint:$name") }
        intents.first().addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        return PendingIntent.getActivities(
            context, 0, intents.toTypedArray(), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun tap(intent: Intent): PendingIntent = PendingIntent.getBroadcast(
        context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun px(dp: Float) = (dp * context.resources.displayMetrics.density).roundToInt().coerceAtLeast(1)

    companion object {
        val CELLS = intArrayOf(
            R.id.cell1, R.id.cell2, R.id.cell3, R.id.cell4, R.id.cell5,
            R.id.cell6, R.id.cell7, R.id.cell8, R.id.cell9, R.id.cell10,
        )
    }
}
