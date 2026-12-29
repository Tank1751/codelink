package app.stepoff

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.health.connect.HealthConnectManager
import android.net.Uri
import android.os.Build
import androidx.health.connect.client.HealthConnectClient

/** Opens the system screens around Health Connect. */
class HealthScreens(private val activity: Activity) {

    /** Health Connect itself, or its store page when it still has to be installed or updated. */
    fun open(health: Health) {
        when (health) {
            Health.INSTALL, Health.UPDATE -> openStore()
            Health.OK, Health.UNAVAILABLE -> openSettings()
        }
    }

    /** The page where Stepoff's own access can be switched on. */
    fun openPermissions() {
        val opened = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && tryOpen(
            Intent(HealthConnectManager.ACTION_MANAGE_HEALTH_PERMISSIONS)
                .putExtra(Intent.EXTRA_PACKAGE_NAME, activity.packageName),
        )
        if (!opened) openSettings()
    }

    private fun openSettings() {
        tryOpen(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS))
    }

    private fun openStore() {
        val id = StepReader.HEALTH_CONNECT_PACKAGE
        // The extra address makes Health Connect open its own welcome screen after installing.
        val inStore = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("market://details?id=$id&url=healthconnect%3A%2F%2Fonboarding"),
        )
            .setPackage("com.android.vending")
            .putExtra("overlay", true)
            .putExtra("callerId", activity.packageName)
        tryOpen(inStore) ||
            tryOpen(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$id")))
    }

    private fun tryOpen(intent: Intent): Boolean = try {
        activity.startActivity(intent)
        true
    } catch (e: ActivityNotFoundException) {
        false
    } catch (e: SecurityException) {
        false
    }
}
