package app.daytint

import android.app.Application
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Looper
import android.util.SizeF
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import java.time.LocalDate
import java.time.YearMonth
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Taps the real widget layout and follows each tap into the diary. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WidgetTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val diary get() = Diary.of(app)
    private val today = Days.today()
    private val yesterday = today.minusDays(1)
    private val tall = SizeF(350f, 400f)

    @Before fun empty() {
        diary.writableDatabase.delete("day", null, null)
        app.getSharedPreferences("widget", 0).edit().clear().commit()
    }

    private fun widget(size: SizeF = tall): View =
        DayWidget.views(app, Days.today()).build(size).apply(app, FrameLayout(app))

    private fun View.tap(id: Int) {
        assertTrue(findViewById<View>(id).performClick())
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun View.words(id: Int) = findViewById<TextView>(id).text.toString()

    @Test fun `every number saves itself with one tap`() {
        for (size in listOf(tall, SizeF(340f, 75f), SizeF(340f, 190f), SizeF(160f, 190f))) {
            for (score in 1..10) {
                if (diary.day(today).score == score) diary.rate(today, 0)
                widget(size).tap(WidgetViews.CELLS[score - 1])
                assertEquals(score, diary.day(today).score)
            }
        }
    }

    @Test fun `changing the number keeps the note`() {
        diary.save(Day(today, 4, "long day"))
        widget().tap(R.id.cell6)
        assertEquals(Day(today, 6, "long day"), diary.day(today))
    }

    @Test fun `the chosen number and the pill open the note`() {
        diary.rate(today, 8)
        for (id in listOf(R.id.cell8, R.id.pill)) {
            widget().tap(id)
            val opened = shadowOf(app).nextStartedActivity
            assertEquals(DayActivity::class.java.name, opened.component?.className)
            assertEquals(today.toString(), opened.getStringExtra("date"))
            assertTrue(opened.getBooleanExtra("type", false))
        }
        assertEquals(8, diary.day(today).score)
    }

    @Test fun `yesterday can be caught up on, then the widget is back at today`() {
        diary.rate(today.minusDays(5), 5)
        widget().tap(R.id.pill)
        assertEquals("Yesterday", widget().words(R.id.title))
        widget().tap(R.id.cell3)
        assertEquals(3, diary.day(yesterday).score)
        assertEquals(0, diary.day(today).score)
        assertEquals("Note for yesterday", widget().words(R.id.pill))
        widget().tap(R.id.cell9)
        assertEquals(9, diary.day(today).score)
        assertEquals(3, diary.day(yesterday).score)
    }

    @Test fun `the narrow widget can do the same`() {
        val narrow = SizeF(165f, 190f)
        diary.rate(today.minusDays(5), 5)
        widget(narrow).tap(R.id.header_text)
        assertEquals("Yesterday", widget().words(R.id.title))
        widget(narrow).tap(R.id.cell3)
        assertEquals(3, diary.day(yesterday).score)
        widget(narrow).tap(R.id.header_text)
        assertEquals(yesterday.toString(), shadowOf(app).nextStartedActivity.getStringExtra("date"))
    }

    @Test fun `asking about yesterday ends by itself`() {
        val memory = Memory(app)
        memory.startCatchUp(today, now = 1_000_000)
        assertTrue(memory.catchingUp(today, now = 1_060_000))
        assertTrue(!memory.catchingUp(today, now = 1_130_000))
        assertTrue("clock set back", !memory.catchingUp(today, now = 900_000))
        assertTrue("next day", !memory.catchingUp(today.plusDays(1), now = 1_060_000))
    }

    @Test fun `the year appears once there is room`() {
        assertEquals(View.GONE, widget(SizeF(340f, 200f)).findViewById<View>(R.id.year).visibility)
        assertEquals(View.VISIBLE, widget(SizeF(340f, 300f)).findViewById<View>(R.id.year).visibility)
        assertNull(widget(SizeF(340f, 75f)).findViewById<View>(R.id.year))
        widget(SizeF(340f, 300f)).tap(R.id.year)
        assertEquals(YearActivity::class.java.name, shadowOf(app).nextStartedActivity.component?.className)
    }

    @Test fun `the recap of a month has its year behind it`() {
        val may = YearMonth.of(2026, 5)
        diary.rate(may.atDay(4), 6)
        val june = DayWidget.views(app, LocalDate.of(2026, 6, 1)).build(tall).apply(app, FrameLayout(app))
        june.tap(R.id.header_text)
        val month = shadowOf(app).nextStartedActivity
        val year = shadowOf(app).nextStartedActivity
        assertEquals(setOf("YearActivity", "MonthActivity"), setOf(month, year).map { it.component?.shortClassName?.drop(1) }.toSet())
    }

    @Test fun `every size can be drawn`() {
        for (width in 40..900 step 43) for (height in 40..1000 step 48) {
            assertNotNull(widget(SizeF(width.toFloat(), height.toFloat())))
        }
    }

    @Test fun `a placed widget is redrawn when the app says so`() {
        val manager = shadowOf(AppWidgetManager.getInstance(app))
        val id = manager.createWidget(DayWidget::class.java, R.layout.widget)
        diary.rate(today, 7)
        DayWidget.refresh(app)
        assertTrue(manager.getViewFor(id).words(R.id.subtitle).startsWith("7, good"))
    }

    @Test fun `the note sheet saves however it is left`() {
        diary.rate(today, 2)
        val sheet = Robolectric.buildActivity(DayActivity::class.java, DayActivity.intent(app, today, true)).setup()
        sheet.get().findViewById<TextView>(R.id.note).text = "  Missed the train "
        sheet.pause()
        assertEquals(Day(today, 2, "Missed the train"), diary.day(today))
        sheet.stop()
        assertTrue(sheet.get().isFinishing)
    }

    @Test fun `the note sheet survives a rotation`() {
        val sheet = Robolectric.buildActivity(DayActivity::class.java, DayActivity.intent(app, today)).setup()
        sheet.get().findViewById<TextView>(R.id.note).text = "half a sen"
        sheet.recreate()
        assertEquals("half a sen", sheet.get().findViewById<TextView>(R.id.note).text.toString())
    }

    @Test fun `overviews open for full, empty, leap and current years`() {
        var date = LocalDate.of(2024, 1, 1)
        val days = mutableListOf<Day>()
        while (date <= today) {
            days += Day(date, 1 + (date.dayOfYear * 7 + date.year) % 10, if (date.dayOfMonth % 3 == 0) "note" else "")
            date = date.plusDays(1)
        }
        for (filled in listOf(false, true)) {
            if (filled) diary.saveAll(days)
            for (year in listOf(1999, 2024, today.year)) {
                Robolectric.buildActivity(YearActivity::class.java, YearActivity.intent(app, year)).setup().pause().stop().destroy()
            }
            for (month in listOf(YearMonth.of(2024, 2), YearMonth.from(today))) {
                Robolectric.buildActivity(MonthActivity::class.java, MonthActivity.intent(app, month)).setup().pause().stop().destroy()
            }
        }
        assertTrue("2024" in Memory(app).seen && "2024-02" in Memory(app).seen)
    }

    @Test fun `a broadcast without a date is ignored`() {
        TapReceiver().onReceive(app, Intent("app.daytint.RATE"))
        assertTrue(diary.all().isEmpty())
    }
}
