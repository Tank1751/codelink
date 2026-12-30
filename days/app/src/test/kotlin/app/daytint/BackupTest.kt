package app.daytint

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BackupTest {
    private val date = LocalDate.of(2026, 3, 9)

    @Test fun `what is saved comes back`() {
        val days = listOf(
            Day(date, 1, "She said \"it's over\", then left; \n\nüß 🌧"),
            Day(date.plusDays(1), 10),
            Day(date.plusDays(2), 0, "no number, just a note"),
            Day(date.plusDays(3), 5, "\""),
        )
        val result = Backup.read(Backup.write(days))!!
        assertEquals(days, result.days)
        assertEquals(0, result.skipped)
    }

    @Test fun `a file that went through a spreadsheet`() {
        val result = Backup.read("date;score;note\n2026-03-09;4;\"a;b\"\n2026-03-10;8\n\n")!!
        assertEquals(listOf(Day(date, 4, "a;b"), Day(date.plusDays(1), 8)), result.days)
    }

    @Test fun `bad lines are skipped and counted`() {
        val result = Backup.read("date,score,note\n09.03.2026,4,x\n2026-02-30,4,x\n2026-03-09,11,x\n2026-03-09,,\n+12026-03-09,4,x\n2026-03-09,3,ok")!!
        assertEquals(listOf(Day(date, 3, "ok")), result.days)
        assertEquals(5, result.skipped)
    }

    @Test fun `other files are refused`() {
        assertNull(Backup.read(""))
        assertNull(Backup.read("\u0000\u0001PNG"))
        assertNull(Backup.read("name,age\nx,3"))
        assertEquals(0, Backup.read("date,score,note")!!.days.size)
    }
}
