package app.stepoff

import android.content.Context
import android.health.connect.HealthConnectManager
import android.health.connect.datatypes.DataOrigin
import android.os.Build
import android.os.OutcomeReceiver
import android.os.ext.SdkExtensions
import androidx.annotation.RequiresApi
import java.util.concurrent.Executor
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Steps counted by the phone itself (Android 14 and later).
 *
 * Health Connect files these under "android" for data from before June 2026, and since then under a
 * made-up package name that differs per phone and per app, so that name has to be looked up.
 */
class PhoneSteps(private val context: Context, private val settings: Settings) {

    /** Every package name this phone's own steps may be filed under. */
    suspend fun packages(): Set<String> {
        lookUp()?.let { if (it != settings.phonePackage) settings.phonePackage = it }
        return setOfNotNull(ID, settings.phonePackage)
    }

    private suspend fun lookUp(): String? {
        val available = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            SdkExtensions.getExtensionVersion(Build.VERSION_CODES.UPSIDE_DOWN_CAKE) >= 22
        if (!available) return null
        return try {
            withTimeoutOrNull(5_000) { askHealthConnect() }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null
        }
    }

    /**
     * Calls HealthConnectManager.getCurrentDeviceDataSource(). It is a public method, but SDK 36
     * doesn't list it yet, hence the reflection. With compileSdk 37 this can be a normal call.
     */
    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private suspend fun askHealthConnect(): String? = suspendCancellableCoroutine { waiting ->
        val answer = object : OutcomeReceiver<Any, Throwable> {
            override fun onResult(result: Any) = waiting.resume(
                runCatching {
                    val origin = result.javaClass.getMethod("getDeviceDataOrigin").invoke(result)
                    (origin as? DataOrigin)?.packageName
                }.getOrNull(),
            )

            override fun onError(error: Throwable) = waiting.resume(null)
        }
        val manager = context.getSystemService(HealthConnectManager::class.java)
        HealthConnectManager::class.java
            .getMethod("getCurrentDeviceDataSource", Executor::class.java, OutcomeReceiver::class.java)
            .invoke(manager, context.mainExecutor, answer)
    }

    companion object {
        /** The old package name, which we also use as the id of "This phone". */
        const val ID = "android"

        private const val MADE_UP_PREFIX = "com.android.healthconnect.phone."

        fun looksLikePhone(packageName: String) = packageName == ID || packageName.startsWith(MADE_UP_PREFIX)
    }
}
