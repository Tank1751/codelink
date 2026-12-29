package app.stepoff

/** The short sentences the web page shows as "lastError". */
object Messages {
    const val HEALTH_MISSING = "Health Connect isn't ready on this phone."
    const val NOT_ALLOWED = "Stepoff isn't allowed to read your steps yet."
    const val READ_FAILED = "Health Connect didn't answer. Trying again later."
    const val NO_STEPS = "No steps found in Health Connect yet."
    const val NO_CONNECTION = "Couldn't reach the server. Trying again later."
    const val SERVER_TROUBLE = "The server has a problem right now. Trying again later."
    const val ODD_ANSWER = "The server gave an unexpected answer. Trying again later."
    const val CODE_INVALID = "This phone is no longer connected. Connect your steps again."

    fun refused(status: Int) = "The server didn't accept the steps (error $status)."
}
