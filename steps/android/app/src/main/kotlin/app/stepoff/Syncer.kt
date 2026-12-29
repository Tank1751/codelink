package app.stepoff

import android.content.Context
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** Reads the step totals and sends them to the group's server. */
class Syncer(context: Context) {
    private val context = context.applicationContext
    private val settings = Settings(this.context)
    private val reader = StepReader(this.context)

    enum class Outcome { DONE, RETRY }

    /** Safe to call from anywhere at any time; it does nothing when there is nothing to do. */
    suspend fun sync(inBackground: Boolean): Outcome = oneAtATime.withLock {
        withContext(Dispatchers.IO) { run(inBackground) }
    }

    private suspend fun run(inBackground: Boolean): Outcome {
        val origin = settings.origin ?: return Outcome.DONE
        val code = settings.pushCode ?: return Outcome.DONE
        val source = settings.source

        val days = try {
            val access = reader.access()
            if (inBackground && !access.canBackground) return Outcome.DONE
            when {
                access.health != Health.OK -> return failed(code, Messages.HEALTH_MISSING, Outcome.DONE)
                !access.canRead -> return failed(code, Messages.NOT_ALLOWED, Outcome.DONE)
            }
            reader.daily(source)
        } catch (e: CancellationException) {
            throw e
        } catch (e: SecurityException) {
            // Reading was allowed a moment ago: someone left the app during a foreground-only read.
            return Outcome.DONE
        } catch (e: Exception) {
            return failed(code, Messages.READ_FAILED, Outcome.RETRY)
        }
        if (days.isEmpty()) return failed(code, Messages.NO_STEPS, Outcome.DONE)

        val result = Uploader.push(origin, code, Json.push(reader.name(source), days))
        // They disconnected or switched group meanwhile, so this answer is about something old.
        if (!isCurrent(code)) return Outcome.DONE
        return when (result) {
            is PushResult.Saved -> {
                settings.recordSuccess(System.currentTimeMillis())
                Outcome.DONE
            }
            is PushResult.CodeInvalid -> {
                settings.recordCodeInvalid()
                SyncWorker.cancel(context)
                Outcome.DONE
            }
            is PushResult.TryLater -> failed(code, result.message, Outcome.RETRY)
            is PushResult.Refused -> failed(code, result.message, Outcome.DONE)
        }
    }

    private fun failed(code: String, message: String, outcome: Outcome): Outcome {
        if (isCurrent(code)) settings.recordError(message)
        return outcome
    }

    private fun isCurrent(code: String) = settings.pushCode == code

    private companion object {
        val oneAtATime = Mutex()
    }
}
