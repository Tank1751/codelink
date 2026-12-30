package app.daytint

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.util.SizeF
import android.widget.RemoteViews
import java.time.LocalDate
import java.time.ZoneId

/** The home screen widget. Every update draws it anew from the diary. */
class DayWidget : AppWidgetProvider() {

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            ACTION_TURN, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_MY_PACKAGE_REPLACED -> refresh(context)
        }
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = refresh(context)

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = refresh(context)

    override fun onDisabled(context: Context) {
        val alarms = context.getSystemService(AlarmManager::class.java)
        alarms.cancel(alarm(context, "turn"))
        alarms.cancel(alarm(context, "back"))
    }

    companion object {
        private const val ACTION_TURN = "app.daytint.TURN"
        private val USUAL_SIZE = SizeF(340f, 200f)

        fun ids(context: Context): IntArray =
            AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, DayWidget::class.java))

        fun refresh(context: Context) {
            val ids = ids(context)
            if (ids.isEmpty()) return
            val manager = AppWidgetManager.getInstance(context)
            val today = Days.today()
            val widget = views(context, today)
            for (id in ids) {
                val sizes = sizes(context, manager.getAppWidgetOptions(id)).associateWith(widget::build)
                manager.updateAppWidget(id, sizes.values.singleOrNull() ?: RemoteViews(sizes))
            }
            schedule(context, today)
        }

        fun views(context: Context, today: LocalDate): WidgetViews {
            val diary = Diary.of(context)
            val memory = Memory(context)
            // From the start of last month's year: enough for the grid and for every recap.
            val days = diary.between(LocalDate.of(today.minusMonths(1).year, 1, 1), today)
            val face = Face.of(
                today = today,
                days = days,
                catchingUp = memory.catchingUp(today),
                caughtUp = memory.caughtUpOn == today,
                started = diary.firstDate()?.let { it < today } ?: false,
                seen = memory.seen,
            )
            return WidgetViews(context, face, days, today)
        }

        /** The sizes the home screen may show the widget in, usually one for portrait and one for landscape. */
        @Suppress("DEPRECATION")
        fun sizes(context: Context, options: Bundle): List<SizeF> {
            val exact = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES).orEmpty()
                .filter { it.width > 0 && it.height > 0 }
            if (exact.isNotEmpty()) return exact.distinct().take(4)

            val portrait = SizeF(
                options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).toFloat(),
                options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT).toFloat(),
            )
            val landscape = SizeF(
                options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH).toFloat(),
                options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT).toFloat(),
            )
            val turned = context.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
            val size = if (turned) landscape else portrait
            return listOf(size.takeIf { it.width > 0 && it.height > 0 } ?: USUAL_SIZE)
        }

        /** Neither alarm wakes the phone: they run at the latest when the screen comes on. */
        private fun schedule(context: Context, today: LocalDate) {
            val alarms = context.getSystemService(AlarmManager::class.java)
            val turn = Days.nextTurn(today, ZoneId.systemDefault()).toInstant().toEpochMilli()
            alarms.set(AlarmManager.RTC, turn, alarm(context, "turn"))
            val memory = Memory(context)
            if (memory.catchingUp(today)) alarms.set(AlarmManager.RTC, memory.catchUpEnds + 500, alarm(context, "back"))
        }

        private fun alarm(context: Context, name: String): PendingIntent = PendingIntent.getBroadcast(
            context, name.hashCode(),
            Intent(context, DayWidget::class.java).setAction(ACTION_TURN),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
