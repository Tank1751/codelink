package app.daytint

import java.time.LocalDate
import java.time.YearMonth

/** What the widget says, worked out without touching Android so that it can be tested. */
data class Face(
    val day: Day,
    val catchingUp: Boolean,
    val title: String,
    val subtitle: String,
    /** A recap that is waiting: the subtitle opens it. */
    val recap: Recap?,
    val pill: Pill?,
) {
    enum class Action { NOTE, CATCH_UP, BACK }

    data class Pill(val text: String, val action: Action, val date: LocalDate)

    /** A finished month, or a finished year if [month] is null. */
    data class Recap(val year: Int, val month: YearMonth?) {
        val key get() = month?.toString() ?: year.toString()
        val text get() = "Your ${month?.let(Days::month) ?: year.toString()} is ready ›"
    }

    companion object {
        private const val RECAP_DAYS = 7

        fun of(
            today: LocalDate,
            days: Map<LocalDate, Day>,
            catchingUp: Boolean,
            /** Yesterday got its number only today, so its note may still be wanted. */
            caughtUp: Boolean,
            /** The diary holds a day before today, so an empty yesterday was really missed. */
            started: Boolean,
            seen: Set<String>,
        ): Face {
            val yesterday = today.minusDays(1)
            val date = if (catchingUp) yesterday else today
            val day = days[date] ?: Day(date)
            val before = days[yesterday] ?: Day(yesterday)
            val recap = if (catchingUp) null else recap(today, days, seen)

            val pill = when {
                catchingUp -> Pill("Back to today", Action.BACK, date)
                day.note.isNotBlank() -> Pill("Edit note", Action.NOTE, date)
                day.rated -> Pill(Days.prompt(day.score), Action.NOTE, date)
                started && !before.rated -> Pill("Rate yesterday", Action.CATCH_UP, yesterday)
                caughtUp && before.note.isBlank() -> Pill("Note for yesterday", Action.NOTE, yesterday)
                else -> null
            }
            return Face(
                day = day,
                catchingUp = catchingUp,
                title = if (catchingUp) "Yesterday" else Days.short(date),
                subtitle = when {
                    recap != null -> recap.text
                    catchingUp -> "${Days.short(date)}. How was it?"
                    day.rated -> "${day.score}, ${Days.word(day.score)}" + if (day.note.isNotBlank()) " · note saved" else ""
                    else -> "How was your day?"
                },
                recap = recap,
                pill = pill,
            )
        }

        /** [days] must reach back to the start of last month, and of last year in January. */
        private fun recap(today: LocalDate, days: Map<LocalDate, Day>, seen: Set<String>): Recap? {
            if (today.dayOfMonth > RECAP_DAYS) return null
            val last = YearMonth.from(today).minusMonths(1)
            val waiting = buildList {
                if (last.year < today.year) add(Recap(last.year, null))
                add(Recap(last.year, last))
            }
            return waiting.firstOrNull { recap ->
                recap.key !in seen && days.values.any {
                    it.rated && if (recap.month == null) it.date.year == recap.year else YearMonth.from(it.date) == recap.month
                }
            }
        }

        /**
         * The day a tapped number belongs to. If the widget has not turned over yet, the tap still
         * means today. A tap on a "yesterday" that is no longer yesterday is dropped (null).
         */
        fun target(shown: LocalDate, catchingUp: Boolean, today: LocalDate): LocalDate? = when {
            !catchingUp -> today
            shown == today.minusDays(1) -> shown
            else -> null
        }
    }
}
