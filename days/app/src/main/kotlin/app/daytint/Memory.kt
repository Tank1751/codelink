package app.daytint

import android.content.Context
import java.time.LocalDate

/** The little the widget has to remember besides the diary itself. */
class Memory(context: Context) {
    private val store = context.getSharedPreferences("widget", Context.MODE_PRIVATE)

    /** The recaps already looked at, such as "2026-12" or "2026". */
    val seen: Set<String> get() = store.getStringSet("seen", null).orEmpty().toSet()

    /** The day on which yesterday was rated belatedly. */
    val caughtUpOn: LocalDate? get() = store.getString("caughtUpOn", null)?.let(LocalDate::parse)

    /** When the widget stops asking about yesterday by itself, so that tonight's tap never lands there. */
    val catchUpEnds: Long get() = store.getLong("catchUpFrom", 0) + CATCH_UP_MILLIS

    fun catchingUp(today: LocalDate, now: Long = System.currentTimeMillis()): Boolean =
        store.getString("catchUpOn", null) == today.toString() && now in store.getLong("catchUpFrom", 0)..catchUpEnds

    fun startCatchUp(today: LocalDate, now: Long = System.currentTimeMillis()) =
        store.edit().putString("catchUpOn", today.toString()).putLong("catchUpFrom", now).apply()

    fun endCatchUp() = store.edit().remove("catchUpOn").remove("catchUpFrom").apply()

    fun caughtUp(today: LocalDate) = store.edit().putString("caughtUpOn", today.toString()).apply()

    /** True if this recap was new. */
    fun markSeen(key: String): Boolean {
        val before = seen
        if (key in before) return false
        store.edit().putStringSet("seen", before + key).apply()
        return true
    }

    companion object {
        private const val CATCH_UP_MILLIS = 2 * 60 * 1000L
    }
}
