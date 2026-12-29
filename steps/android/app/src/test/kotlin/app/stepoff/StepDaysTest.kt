package app.stepoff

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Test

class StepDaysTest {
    private val today = LocalDate.of(2026, 3, 3)
    private fun day(ago: Long, steps: Long) = DaySteps(today.minusDays(ago), steps)

    @Test
    fun keepsTodayAndTheSevenDaysBefore() {
        val days = (-1L..9L).map { day(it, 100 + it) }.shuffled()
        assertEquals((7L downTo 0L).map { day(it, 100 + it) }, StepDays.tidy(days, today))
        assertEquals(LocalDate.of(2026, 2, 24), StepDays.first(today))
    }

    @Test
    fun leavesOutEmptyDaysAndMergesDoubles() {
        val days = listOf(day(0, 0), day(1, 40), day(1, 2), day(2, -5))
        assertEquals(listOf(day(1, 42)), StepDays.tidy(days, today))
    }

    @Test
    fun addsUpTodayAndTheWeek() {
        val days = (0L..7L).map { day(it, 10) }
        assertEquals(10, StepDays.stepsToday(days, today))
        assertEquals(70, StepDays.stepsThisWeek(days, today))
        assertEquals(0, StepDays.stepsToday(emptyList(), today))
    }
}
