package app.daytint

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import java.time.LocalDate

/** Takes the taps on the widget and saves them, without opening anything. */
class TapReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val memory = Memory(context)
        val today = Days.today()
        when (intent.action) {
            RATE -> {
                val shown = LocalDate.parse(intent.getStringExtra(DATE) ?: return)
                val late = intent.getBooleanExtra(LATE, false)
                val date = Face.target(shown, late, today)
                if (date != null) {
                    Diary.of(context).rate(date, intent.getIntExtra(SCORE, 0))
                    if (late) memory.caughtUp(today)
                }
                memory.endCatchUp()
            }
            CATCH_UP -> memory.startCatchUp(today)
            BACK -> memory.endCatchUp()
        }
        DayWidget.refresh(context)
    }

    companion object {
        private const val RATE = "app.daytint.RATE"
        private const val CATCH_UP = "app.daytint.CATCH_UP"
        private const val BACK = "app.daytint.BACK"
        private const val DATE = "date"
        private const val SCORE = "score"
        private const val LATE = "late"

        fun rate(context: Context, shown: LocalDate, score: Int, late: Boolean): Intent =
            intent(context, RATE).setData(Uri.parse("daytint:rate/$late/$score"))
                .putExtra(DATE, shown.toString()).putExtra(SCORE, score).putExtra(LATE, late)

        fun catchUp(context: Context, start: Boolean): Intent = intent(context, if (start) CATCH_UP else BACK)

        private fun intent(context: Context, action: String) =
            Intent(context, TapReceiver::class.java).setAction(action).addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
    }
}
