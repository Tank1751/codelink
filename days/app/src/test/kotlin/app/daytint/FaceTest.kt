package app.daytint

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FaceTest {
    private val today = LocalDate.of(2026, 6, 17)
    private val yesterday = today.minusDays(1)

    private fun face(
        vararg days: Day, on: LocalDate = today, catchingUp: Boolean = false, caughtUp: Boolean = false,
        started: Boolean = true, seen: Set<String> = emptySet(),
    ) = Face.of(on, days.associateBy { it.date }, catchingUp, caughtUp, started, seen)

    @Test fun `a day lasts until four in the morning`() {
        assertEquals(yesterday, Days.at(LocalDateTime.of(2026, 6, 17, 3, 59)))
        assertEquals(today, Days.at(LocalDateTime.of(2026, 6, 17, 4, 0)))
        assertEquals(today, Days.at(LocalDateTime.of(2026, 6, 17, 23, 59)))
        assertEquals(LocalDate.of(2026, 12, 31), Days.at(LocalDateTime.of(2027, 1, 1, 1, 0)))
    }

    @Test fun `the day turns at four local time also when the clocks change`() {
        val berlin = ZoneId.of("Europe/Berlin")
        for (date in listOf(LocalDate.of(2026, 3, 28), LocalDate.of(2026, 10, 24))) {
            val turn = Days.nextTurn(date, berlin)
            assertEquals(4, turn.hour)
            assertEquals(date.plusDays(1), Days.at(turn.toLocalDateTime()))
        }
    }

    @Test fun `an empty first day asks only about today`() {
        val face = face(started = false)
        assertEquals("Wed 17 Jun", face.title)
        assertEquals("How was your day?", face.subtitle)
        assertNull(face.pill)
    }

    @Test fun `a missed yesterday is offered until today is rated`() {
        assertEquals(Face.Pill("Rate yesterday", Face.Action.CATCH_UP, yesterday), face().pill)
        assertNull(face(Day(yesterday, 5)).pill)
        assertEquals("Add a note", face(Day(today, 5)).pill?.text)
    }

    @Test fun `the invitation to write fits the number`() {
        assertEquals("What went wrong?", face(Day(today, 2)).pill?.text)
        assertEquals("What was good?", face(Day(today, 9)).pill?.text)
        val noted = face(Day(today, 9, "Lake with Mia"))
        assertEquals("Edit note", noted.pill?.text)
        assertEquals("9, amazing · note saved", noted.subtitle) // never the note itself, others see the home screen
    }

    @Test fun `catching up shows yesterday and a way back`() {
        val face = face(Day(today, 8), catchingUp = true)
        assertEquals(yesterday, face.day.date)
        assertEquals("Yesterday", face.title)
        assertEquals("Tue 16 Jun. How was it?", face.subtitle)
        assertEquals(Face.Action.BACK, face.pill?.action)
    }

    @Test fun `after catching up a note for yesterday is offered`() {
        assertEquals(Face.Pill("Note for yesterday", Face.Action.NOTE, yesterday), face(Day(yesterday, 3), caughtUp = true).pill)
        assertNull(face(Day(yesterday, 3, "Rain"), caughtUp = true).pill)
    }

    @Test fun `a tap lands on the right day`() {
        assertEquals(today, Face.target(today, false, today))
        assertEquals("a widget that has not turned over", today, Face.target(yesterday, false, today))
        assertEquals(yesterday, Face.target(yesterday, true, today))
        assertNull(Face.target(yesterday.minusDays(1), true, today))
    }

    @Test fun `a finished month is announced for a week or until it was seen`() {
        val day = Day(LocalDate.of(2026, 5, 20), 6)
        val june = YearMonth.of(2026, 6)
        assertEquals("Your May is ready ›", face(day, on = june.atDay(1)).subtitle)
        assertEquals(YearMonth.of(2026, 5), face(day, on = june.atDay(7)).recap?.month)
        assertNull(face(day, on = june.atDay(8)).recap)
        assertNull(face(day, on = june.atDay(1), seen = setOf("2026-05")).recap)
        assertNull("nothing rated last month", face(on = june.atDay(1)).recap)
    }

    @Test fun `january announces the year and then december`() {
        val day = Day(LocalDate.of(2026, 12, 20), 6)
        val january = LocalDate.of(2027, 1, 2)
        assertEquals("Your 2026 is ready ›", face(day, on = january).subtitle)
        assertEquals("Your December is ready ›", face(day, on = january, seen = setOf("2026")).subtitle)
        assertNull(face(day, on = january, seen = setOf("2026", "2026-12")).recap)
        assertNull("only the year has ratings", face(Day(LocalDate.of(2026, 3, 1), 6), on = january, seen = setOf("2026")).recap)
    }
}
