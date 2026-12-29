package app.stepoff

import android.content.Context
import android.content.SharedPreferences

/** What the app remembers between launches. */
class Settings(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences("stepoff", Context.MODE_PRIVATE)

    /** The group's server, for example https://stepoff.example.workers.dev */
    val origin: String? get() = prefs.getString(ORIGIN, null)

    /** Lets this phone send steps for one person. Null when not connected. */
    val pushCode: String? get() = prefs.getString(PUSH_CODE, null)

    /** Where steps come from: a package name, [PhoneSteps.ID], or empty for everything merged. */
    val source: String get() = prefs.getString(SOURCE, null).orEmpty()

    val lastSync: Long get() = prefs.getLong(LAST_SYNC, 0)
    val lastError: String get() = prefs.getString(LAST_ERROR, null).orEmpty()

    /** The last name Health Connect used for this phone's own step counter. */
    var phonePackage: String?
        get() = prefs.getString(PHONE_PACKAGE, null)
        set(value) = edit { putString(PHONE_PACKAGE, value) }

    /** Moves to another group's server; the old push code means nothing there. */
    fun switchGroup(origin: String) = edit {
        putString(ORIGIN, origin)
        remove(PUSH_CODE)
        remove(LAST_SYNC)
        remove(LAST_ERROR)
    }

    fun connect(pushCode: String) = edit {
        if (pushCode != this@Settings.pushCode) remove(LAST_SYNC)
        putString(PUSH_CODE, pushCode)
        remove(LAST_ERROR)
    }

    fun disconnect() = edit {
        remove(PUSH_CODE)
        remove(LAST_SYNC)
        remove(LAST_ERROR)
    }

    fun setSource(id: String) = edit { putString(SOURCE, id) }

    fun recordSuccess(now: Long) = edit {
        putLong(LAST_SYNC, now)
        remove(LAST_ERROR)
    }

    fun recordError(message: String) = edit { putString(LAST_ERROR, message) }

    fun recordCodeInvalid() = edit {
        remove(PUSH_CODE)
        putString(LAST_ERROR, Messages.CODE_INVALID)
    }

    /** SharedPreferences only holds listeners weakly, so the caller must keep a reference. */
    fun listen(listener: SharedPreferences.OnSharedPreferenceChangeListener) =
        prefs.registerOnSharedPreferenceChangeListener(listener)

    fun stopListening(listener: SharedPreferences.OnSharedPreferenceChangeListener) =
        prefs.unregisterOnSharedPreferenceChangeListener(listener)

    private fun edit(change: SharedPreferences.Editor.() -> Unit) = prefs.edit().apply(change).apply()

    private companion object {
        const val ORIGIN = "origin"
        const val PUSH_CODE = "pushCode"
        const val SOURCE = "source"
        const val LAST_SYNC = "lastSync"
        const val LAST_ERROR = "lastError"
        const val PHONE_PACKAGE = "phonePackage"
    }
}
