package app.stepoff

import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONException
import org.json.JSONObject

sealed interface PushResult {
    data class Saved(val days: Int) : PushResult

    /** The server no longer knows this push code. */
    data object CodeInvalid : PushResult

    /** Worth trying again later. */
    data class TryLater(val message: String) : PushResult

    /** Trying again won't help. */
    data class Refused(val message: String) : PushResult
}

/** Sends step totals to the group's server. */
object Uploader {
    private const val TIMEOUT_MS = 20_000
    private const val MAX_ANSWER_BYTES = 64 * 1024

    /** Blocks; call it off the main thread. */
    fun push(origin: String, code: String, body: String): PushResult {
        val connection = URL("$origin/api/push").openConnection() as HttpURLConnection
        return try {
            connection.requestMethod = "POST"
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            connection.useCaches = false
            // A redirect must never carry the code to another server.
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Authorization", "Bearer $code")
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.setRequestProperty("Accept", "application/json")
            connection.doOutput = true
            connection.outputStream.use { it.write(body.toByteArray()) }
            val status = connection.responseCode
            interpret(status, if (status in 200..299) connection.inputStream.use(::readSome) else "")
        } catch (e: IOException) {
            PushResult.TryLater(Messages.NO_CONNECTION)
        } finally {
            connection.disconnect()
        }
    }

    fun interpret(status: Int, answer: String): PushResult = when {
        status in 200..299 -> savedDays(answer)?.let { PushResult.Saved(it) }
            ?: PushResult.TryLater(Messages.ODD_ANSWER)
        status == 401 -> PushResult.CodeInvalid
        status == 408 || status == 429 || status >= 500 -> PushResult.TryLater(Messages.SERVER_TROUBLE)
        else -> PushResult.Refused(Messages.refused(status))
    }

    private fun savedDays(answer: String): Int? = try {
        JSONObject(answer).takeIf { it.optBoolean("ok") }?.optInt("saved")
    } catch (e: JSONException) {
        null
    }

    private fun readSome(stream: InputStream): String {
        val buffer = ByteArray(MAX_ANSWER_BYTES)
        var length = 0
        while (length < buffer.size) {
            val read = stream.read(buffer, length, buffer.size - length)
            if (read < 0) break
            length += read
        }
        return String(buffer, 0, length)
    }
}
