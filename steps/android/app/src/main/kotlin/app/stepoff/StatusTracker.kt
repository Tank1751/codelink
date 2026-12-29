package app.stepoff

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.CancellationException

/**
 * Keeps a ready-made [Status] for the web page, which asks for it without being able to wait.
 * [onChange] runs on the main thread.
 */
class StatusTracker(context: Context, private val onChange: (Status) -> Unit) {
    private val settings = Settings(context)
    private val reader = StepReader(context)
    private var access = Access(reader.health())

    @Volatile
    var current: Status = build()
        private set

    // Also covers changes made by the background worker, which runs in the same process.
    private val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> update() }

    fun start() = settings.listen(listener)

    fun stop() = settings.stopListening(listener)

    /** Asks Health Connect again what we may do. Call from the main thread. */
    suspend fun refresh(): Access {
        try {
            access = reader.access()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // A hiccup says nothing about permissions, so keep what we knew.
        }
        update()
        return access
    }

    private fun update() {
        val fresh = build()
        if (fresh == current) return
        current = fresh
        onChange(fresh)
    }

    private fun build() = Status(
        version = BuildConfig.VERSION_NAME,
        access = access,
        connected = settings.pushCode != null,
        source = settings.source,
        lastSync = settings.lastSync,
        lastError = settings.lastError,
    )
}
