package app.daytint

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.WeekFields
import java.util.Locale

/** A view that is drawn by hand and knows where it was tapped. */
abstract class TapView(context: Context) : View(context) {
    private val taps = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(event: MotionEvent) = true

        override fun onSingleTapUp(event: MotionEvent): Boolean {
            tapped(event.x, event.y)
            playSoundEffect(android.view.SoundEffectConstants.CLICK)
            return true
        }
    })

    protected fun dp(value: Number) = value.toFloat() * resources.displayMetrics.density

    protected fun sp(value: Number) = dp(value) * resources.configuration.fontScale.coerceAtMost(1.3f)

    protected fun paint(size: Float, color: Int, strong: Boolean = false) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = size
        this.color = color
        textAlign = Paint.Align.CENTER
        if (strong) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    }

    protected fun Paint.middle(y: Float) = y - (ascent() + descent()) / 2

    protected abstract fun tapped(x: Float, y: Float)

    // The same things can be reached through the lists below the drawings, which screen readers can use.
    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean = taps.onTouchEvent(event)
}

/** The whole year, like the widget but larger and with a tap on every day. */
@SuppressLint("ViewConstructor")
class YearView(
    context: Context,
    private val year: Int,
    today: LocalDate,
    private val days: Map<LocalDate, Day>,
    private val onDay: (LocalDate) -> Unit,
    private val onMonth: (YearMonth) -> Unit,
) : TapView(context) {
    private val painter = YearPainter(year, today, upright = true, resources.displayMetrics.density, context.yearColors())
    var selected: LocalDate? = null
        set(value) { field = value; invalidate() }

    override fun onMeasure(widthSpec: Int, heightSpec: Int) {
        val screen = resources.configuration.screenHeightDp
        val pitch = (screen * 0.66f / 31).coerceIn(15f, 22f)
        setMeasuredDimension(MeasureSpec.getSize(widthSpec), (dp(pitch) * 31 + painter.margin).toInt())
    }

    override fun onDraw(canvas: Canvas) =
        painter.draw(canvas, width.toFloat(), height.toFloat(), days, notes = true, selected = selected)

    override fun tapped(x: Float, y: Float) {
        if (y < painter.margin) {
            onMonth(YearMonth.of(year, (x / width * 12).toInt().coerceIn(0, 11) + 1))
        } else {
            painter.dateAt(x, y, width.toFloat(), height.toFloat())?.let(onDay)
        }
    }
}

/** A month as a calendar page with the number of every day. */
@SuppressLint("ViewConstructor")
class MonthView(
    context: Context,
    private val month: YearMonth,
    private val today: LocalDate,
    private val days: Map<LocalDate, Day>,
    private val onDay: (LocalDate) -> Unit,
) : TapView(context) {
    private val firstWeekday = WeekFields.of(Locale.getDefault()).firstDayOfWeek
    private val offset = Math.floorMod(month.atDay(1).dayOfWeek.value - firstWeekday.value, 7)
    private val weeks = (offset + month.lengthOfMonth() + 6) / 7
    private val names = paint(sp(12), context.soft, strong = true)
    private val scores = paint(sp(18), 0, strong = true)
    private val dates = paint(sp(10), 0)
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = dp(1.5f); color = context.ink }
    private val head = dp(26)
    private val rowHeight get() = dp(50)
    private val box = RectF()

    override fun onMeasure(widthSpec: Int, heightSpec: Int) =
        setMeasuredDimension(MeasureSpec.getSize(widthSpec), (head + rowHeight * weeks).toInt())

    override fun onDraw(canvas: Canvas) {
        val wide = width / 7f
        for (column in 0..6) {
            val name = firstWeekday.plus(column.toLong()).name.take(2).lowercase().replaceFirstChar(Char::uppercase)
            canvas.drawText(name, (column + 0.5f) * wide, dp(14), names)
        }
        for (number in 1..month.lengthOfMonth()) {
            val date = month.atDay(number)
            val day = days[date]
            val place = offset + number - 1
            box.set(place % 7 * wide, head + place / 7 * rowHeight, (place % 7 + 1) * wide, head + (place / 7 + 1) * rowHeight)
            box.inset(dp(2), dp(2))
            val rated = day != null && day.rated
            fill.color = when {
                rated -> Palette.of(day!!.score)
                date > today -> context.getColor(R.color.future)
                else -> context.getColor(R.color.empty)
            }
            canvas.drawRoundRect(box, dp(9), dp(9), fill)
            if (date == today) canvas.drawRoundRect(box, dp(9), dp(9), line)
            val text = if (rated) Palette.on(day!!.score) else context.soft
            if (rated) {
                scores.color = text
                canvas.drawText(day!!.score.toString(), box.centerX(), scores.middle(box.centerY() + dp(5)), scores)
            }
            dates.color = text
            canvas.drawText(number.toString(), box.left + dp(11), box.top + dp(13), dates)
            if (day != null && day.note.isNotBlank()) {
                fill.color = text
                canvas.drawCircle(box.right - dp(8), box.top + dp(9), dp(2.2f), fill)
            }
        }
    }

    override fun tapped(x: Float, y: Float) {
        if (y < head) return
        val number = ((y - head) / rowHeight).toInt() * 7 + (x / width * 7).toInt().coerceIn(0, 6) - offset + 1
        if (month.isValidDay(number) && month.atDay(number) <= today) onDay(month.atDay(number))
    }
}

/** Upright bars, each with its value above and its name below. */
@SuppressLint("ViewConstructor")
class BarsView(
    context: Context,
    private val bars: List<Bar>,
    private val most: Double,
    private val onBar: ((Int) -> Unit)? = null,
) : TapView(context) {
    class Bar(val name: String, val value: Double?, val label: String, val color: Int)

    private val names = paint(sp(12), context.soft)
    private val values = paint(sp(12), context.ink, strong = true)
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val box = RectF()

    init {
        contentDescription = bars.filter { it.value != null }.joinToString { "${it.name} ${it.label}" }
    }

    override fun onMeasure(widthSpec: Int, heightSpec: Int) =
        setMeasuredDimension(MeasureSpec.getSize(widthSpec), dp(150).toInt())

    override fun onDraw(canvas: Canvas) {
        val wide = width / bars.size.toFloat()
        val base = height - dp(22)
        val tall = base - dp(20)
        val half = minOf(wide * 0.34f, dp(14))
        bars.forEachIndexed { index, bar ->
            val middle = (index + 0.5f) * wide
            canvas.drawText(bar.name, middle, height - dp(5), names)
            val value = bar.value
            if (value == null || value <= 0) {
                fill.color = context.getColor(R.color.empty)
                canvas.drawRect(middle - half, base - dp(2), middle + half, base, fill)
                return@forEachIndexed
            }
            val top = base - (tall * (value / most)).toFloat().coerceAtLeast(dp(3))
            fill.color = bar.color
            canvas.save()
            canvas.clipRect(middle - half, top, middle + half, base)
            box.set(middle - half, top, middle + half, base + dp(8))
            canvas.drawRoundRect(box, dp(4), dp(4), fill)
            canvas.restore()
            canvas.drawText(bar.label, middle, top - dp(5), values)
        }
    }

    override fun tapped(x: Float, y: Float) {
        onBar?.invoke((x / width * bars.size).toInt().coerceIn(bars.indices))
    }
}

fun Context.averageBar(name: String, value: Double?) = BarsView.Bar(
    name, value, value?.let(Stats::format).orEmpty(), value?.let { Palette.of(Stats.nearest(it)) } ?: 0,
)

/** How often each number was given. */
fun Context.countBars(stats: Stats) = BarsView(
    this,
    stats.counts.mapIndexed { index, count -> BarsView.Bar("${index + 1}", count.toDouble(), "$count", Palette.of(index + 1)) },
    most = stats.counts.max().coerceAtLeast(1).toDouble(),
)
