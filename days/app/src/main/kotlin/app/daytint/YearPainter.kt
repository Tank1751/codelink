package app.daytint

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import java.time.LocalDate
import java.time.YearMonth

/**
 * Draws a year as tinted cells: months next to each other as in a wall calendar, or, where
 * there is more width than height, months below each other.
 */
class YearPainter(
    private val year: Int,
    private val today: LocalDate,
    private val upright: Boolean,
    private val density: Float,
    private val colors: Colors,
) {
    class Colors(val letter: Int, val empty: Int, val future: Int, val mark: Int)

    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val letters = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        color = colors.letter
    }
    private val across = if (upright) 12 else 31
    private val down = if (upright) 31 else 12
    private val box = RectF()

    /** Room for the month letters: above the cells, or left of them. */
    val margin = (if (upright) 18 else 14) * density

    fun draw(canvas: Canvas, width: Float, height: Float, days: Map<LocalDate, Day>, notes: Boolean, selected: LocalDate? = null) {
        val pitchX = pitchX(width)
        val pitchY = pitchY(height)
        val gap = (minOf(pitchX, pitchY) * 0.18f).coerceIn(1f * density, 3f * density)
        val radius = minOf(pitchX - gap, pitchY - gap) * 0.32f
        letters.textSize = if (upright) 12 * density else (pitchY * 0.85f).coerceAtMost(11 * density)

        for (month in 1..12) {
            val name = LETTERS[month - 1]
            if (upright) {
                canvas.drawText(name, (month - 0.5f) * pitchX, margin - 6 * density, letters)
            } else {
                val middle = (month - 0.5f) * pitchY - (letters.ascent() + letters.descent()) / 2
                canvas.drawText(name, margin / 2 - 2 * density, middle, letters)
            }
            for (number in 1..YearMonth.of(year, month).lengthOfMonth()) {
                val date = LocalDate.of(year, month, number)
                val day = days[date]
                val column = if (upright) month - 1 else number - 1
                val row = if (upright) number - 1 else month - 1
                val left = (if (upright) 0f else margin) + column * pitchX + gap / 2
                val top = (if (upright) margin else 0f) + row * pitchY + gap / 2
                box.set(left, top, left + pitchX - gap, top + pitchY - gap)

                fill.color = when {
                    day != null && day.rated -> Palette.of(day.score)
                    date > today -> colors.future
                    else -> colors.empty
                }
                canvas.drawRoundRect(box, radius, radius, fill)
                if (notes && day != null && day.note.isNotBlank()) {
                    fill.color = if (day.rated) Palette.on(day.score) else colors.letter
                    canvas.drawCircle(box.right - 4.5f * density, box.top + 4.5f * density, 1.5f * density, fill)
                }
                if (date == (selected ?: today)) {
                    line.color = colors.mark
                    line.strokeWidth = (if (selected != null) 2f else 1.2f) * density
                    canvas.drawRoundRect(box, radius, radius, line)
                }
            }
        }
    }

    /** The day drawn at a point, or null next to the cells and for days a month does not have. */
    fun dateAt(x: Float, y: Float, width: Float, height: Float): LocalDate? {
        val alongX = if (upright) x else x - margin
        val alongY = if (upright) y - margin else y
        if (alongX < 0 || alongY < 0) return null
        val column = (alongX / pitchX(width)).toInt()
        val row = (alongY / pitchY(height)).toInt()
        if (column >= across || row >= down) return null
        val month = YearMonth.of(year, 1 + if (upright) column else row)
        val number = 1 + if (upright) row else column
        return if (month.isValidDay(number)) month.atDay(number) else null
    }

    private fun pitchX(width: Float) = (width - if (upright) 0f else margin) / across

    private fun pitchY(height: Float) = (height - if (upright) margin else 0f) / down

    companion object {
        val LETTERS = listOf("J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D")
    }
}
