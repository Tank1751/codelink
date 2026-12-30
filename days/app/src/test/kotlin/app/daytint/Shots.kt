package app.daytint

import android.app.Activity
import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.SizeF
import android.view.View
import android.view.View.MeasureSpec.EXACTLY
import android.view.View.MeasureSpec.UNSPECIFIED
import android.view.View.MeasureSpec.makeMeasureSpec
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ScrollView
import java.io.File
import java.time.LocalDate
import java.time.YearMonth
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Draws the widget and the screens into PNG files: DAYTINT_SHOTS=/some/folder ./gradlew testDebugUnitTest --tests '*Shots' */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w384dp-h832dp-420dpi")
class Shots {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val folder = System.getenv("DAYTINT_SHOTS")
    private val today = LocalDate.of(2026, 12, 30)
    private val data = System.getenv("DAYTINT_SHOTS_DATA")

    @Test fun light() = all("light")

    @Test @Config(qualifiers = "w384dp-h832dp-night-420dpi") fun dark() = all("dark")

    @Test fun large() {
        RuntimeEnvironment.setFontScale(1.3f)
        all("large")
    }

    private fun all(name: String) {
        assumeTrue(folder != null)
        val diary = Diary.of(app)
        diary.writableDatabase.delete("day", null, null)
        Memory(app).endCatchUp()
        diary.saveAll(Backup.read(File(data!!).readText())!!.days)
        val sizes = mapOf("flat" to SizeF(352f, 84f), "two" to SizeF(352f, 190f), "three" to SizeF(352f, 300f), "tall" to SizeF(352f, 520f), "page" to SizeF(352f, 640f), "small" to SizeF(165f, 190f))
        for ((size, dp) in sizes) save(widget(dp), "$name-widget-$size", dp)
        val states = listOf("flat", "two", "small")
        Memory(app).startCatchUp(today)
        for (size in states) save(widget(sizes.getValue(size)), "$name-widget-$size-late", sizes.getValue(size))
        Memory(app).endCatchUp()
        val recapDay = LocalDate.of(2026, 12, 1)
        for (size in states) save(DayWidget.views(app, recapDay).build(sizes.getValue(size)).apply(app, FrameLayout(app)), "$name-widget-$size-recap", sizes.getValue(size))
        diary.rate(today, 8)
        for (size in listOf("flat", "two", "three", "small")) save(widget(sizes.getValue(size)), "$name-widget-$size-rated", sizes.getValue(size))
        screen(Robolectric.buildActivity(YearActivity::class.java, YearActivity.intent(app, 2026)).setup().get(), "$name-year")
        screen(Robolectric.buildActivity(MonthActivity::class.java, MonthActivity.intent(app, YearMonth.of(2026, 12))).setup().get(), "$name-month")
        screen(Robolectric.buildActivity(DayActivity::class.java, DayActivity.intent(app, LocalDate.of(2026, 12, 24))).setup().get(), "$name-day", long = false)
    }

    private fun widget(size: SizeF) = DayWidget.views(app, today).build(size).apply(app, FrameLayout(app))

    private fun save(view: View, name: String, size: SizeF) {
        val width = app.dp(size.width)
        val height = app.dp(size.height)
        view.measure(makeMeasureSpec(width, EXACTLY), makeMeasureSpec(height, EXACTLY))
        view.layout(0, 0, width, height)
        write(view, name, width, height)
    }

    /** The whole length of a screen, scrolled parts included. */
    private fun screen(activity: Activity, name: String, long: Boolean = true) {
        val root = (activity.findViewById<ViewGroup>(android.R.id.content)).getChildAt(0)
        val width = app.dp(384)
        var height = app.dp(832)
        if (long) {
            val group = root as ViewGroup
            val inner = (group.getChildAt(0) as ScrollView).getChildAt(0)
            inner.measure(makeMeasureSpec(width, EXACTLY), makeMeasureSpec(0, UNSPECIFIED))
            group.getChildAt(1).measure(makeMeasureSpec(width, EXACTLY), makeMeasureSpec(0, UNSPECIFIED))
            height = inner.measuredHeight + group.getChildAt(1).measuredHeight
        }
        root.measure(makeMeasureSpec(width, EXACTLY), makeMeasureSpec(height, EXACTLY))
        root.layout(0, 0, width, height)
        write(root, name, width, height)
    }

    private fun write(view: View, name: String, width: Int, height: Int) {
        val picture = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(picture)
        canvas.drawColor(view.context.getColor(R.color.page))
        view.draw(canvas)
        File(folder, "$name.png").outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
