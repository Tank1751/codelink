package app.daytint

import java.time.DayOfWeek
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StatsTest {
    private val monday = LocalDate.of(2026, 6, 1)

    private fun days(vararg scores: Int) = scores.mapIndexed { i, s -> Day(monday.plusDays(i.toLong()), s) }

    @Test fun `days without a number do not count`() {
        val stats = Stats(days(4, 0, 8) + Day(monday.plusDays(9), 0, "only a note"))
        assertEquals(6.0, stats.average!!, 1e-9)
        assertEquals(2, stats.rated.size)
        assertEquals(1, stats.notes.size)
        assertEquals(1, stats.counts[3])
        assertEquals(2, stats.counts.sum())
        assertEquals(8.0, stats.weekdays[DayOfWeek.WEDNESDAY]!!, 1e-9)
    }

    @Test fun `nothing rated`() {
        val stats = Stats(emptyList())
        assertNull(stats.average)
        assertEquals(0, stats.longestRun(7))
        assertTrue(stats.best(3).isEmpty() && stats.hardest(3).isEmpty())
    }

    @Test fun `no day is both among the best and the hardest`() {
        for (list in listOf(days(5, 6), days(1, 10), days(9, 10, 9, 10), days(1, 2, 3, 4, 5, 6, 7, 8, 9, 10))) {
            val stats = Stats(list)
            assertTrue(stats.best(5).isNotEmpty() && stats.hardest(5).isNotEmpty())
            assertTrue(stats.best(5).none { it in stats.hardest(5) })
        }
        assertTrue("all the same", Stats(days(7, 7, 7)).best(3).isEmpty())
    }

    @Test fun `equal days with a note come first`() {
        val noted = Day(monday, 9, "why")
        assertEquals(noted, Stats(days(0, 9, 3, 9).drop(1) + noted).best(1).single())
    }

    @Test fun `a gap or a low day ends a run`() {
        assertEquals(3, Stats(days(7, 8, 6, 7, 9, 10)).longestRun(7))
        assertEquals(2, Stats(days(7, 8, 0, 7)).longestRun(7))
    }
}
