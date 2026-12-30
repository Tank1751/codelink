package app.daytint

import android.graphics.Color

/** One colour per score, from deep red over yellow to deep green. */
object Palette {
    private val scores = intArrayOf(
        0xFFA92B35.toInt(), 0xFFCB4438.toInt(), 0xFFE0683A.toInt(), 0xFFEF9A50.toInt(), 0xFFF5BE58.toInt(),
        0xFFDDDF85.toInt(), 0xFFAFD373.toInt(), 0xFF7DBE6E.toInt(), 0xFF479F62.toInt(), 0xFF1C7A4D.toInt(),
    )

    fun of(score: Int) = scores[score - 1]

    /** The same colour stepped back, for the numbers that were not chosen. */
    fun pale(score: Int) = of(score) and 0x00FFFFFF or (0x40 shl 24)

    /** Text that stays readable on the colour. */
    fun on(score: Int) = if (score in 3..9) 0xFF16211B.toInt() else Color.WHITE
}
