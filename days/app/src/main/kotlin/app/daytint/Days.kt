package app.daytint

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Rules about days and the words for them. */
object Days {
    /** A day ends at four in the morning, so a rating given in bed after midnight still counts for it. */
    const val TURN_HOUR = 4

    private val short = DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH)
    private val long = DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.ENGLISH)
    private val month = DateTimeFormatter.ofPattern("MMMM", Locale.ENGLISH)

    fun at(now: LocalDateTime): LocalDate = now.minusHours(TURN_HOUR.toLong()).toLocalDate()

    fun today(): LocalDate = at(LocalDateTime.now())

    fun nextTurn(today: LocalDate, zone: ZoneId): ZonedDateTime =
        today.plusDays(1).atTime(TURN_HOUR, 0).atZone(zone)

    fun short(date: LocalDate): String = short.format(date)

    fun long(date: LocalDate): String = long.format(date)

    fun month(value: YearMonth): String = month.format(value)

    fun word(score: Int) = when (score) {
        1 -> "awful"
        2 -> "bad"
        3 -> "rough"
        4 -> "meh"
        5 -> "okay"
        6 -> "fine"
        7 -> "good"
        8 -> "great"
        9 -> "amazing"
        10 -> "one of the best"
        else -> "not rated"
    }

    /** The question that invites a note, short enough for the widget. */
    fun prompt(score: Int) = when (score) {
        in 1..3 -> "What went wrong?"
        in 8..10 -> "What was good?"
        else -> "Add a note"
    }
}
