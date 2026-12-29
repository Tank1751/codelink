package app.stepoff

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.metadata.Metadata
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** Debug builds only: puts pretend steps into Health Connect for check/check.mjs. */
class Seed : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                val zone = ZoneId.systemDefault()
                val day = LocalDate.now().minusDays(intent.getIntExtra("ago", 0).toLong())
                val start = day.atStartOfDay(zone).plusSeconds(1)
                val end = start.plusSeconds(60)
                val steps = StepsRecord(
                    start.toInstant(), start.offset, end.toInstant(), end.offset,
                    intent.getIntExtra("steps", 0).toLong(), Metadata.manualEntry(),
                )
                HealthConnectClient.getOrCreate(context).insertRecords(listOf(steps))
                Log.i("Seed", "ok")
            } catch (e: Exception) {
                Log.e("Seed", "failed", e)
            } finally {
                pending.finish()
            }
        }
    }
}
