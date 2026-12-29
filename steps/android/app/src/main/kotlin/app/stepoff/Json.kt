package app.stepoff

import org.json.JSONArray
import org.json.JSONObject

enum class Health(val id: String) { OK("ok"), INSTALL("install"), UPDATE("update"), UNAVAILABLE("unavailable") }

/** What Health Connect lets us do right now. */
data class Access(
    val health: Health,
    val canRead: Boolean = false,
    val backgroundSupported: Boolean = false,
    val canBackground: Boolean = false,
)

data class Status(
    val version: String,
    val access: Access,
    val connected: Boolean,
    val source: String,
    val lastSync: Long,
    val lastError: String,
)

/** An app (or the phone itself) that puts steps into Health Connect. */
data class StepSource(val id: String, val name: String, val today: Long, val week: Long)

/** Everything that crosses to the web page or the server as JSON. */
object Json {
    fun status(status: Status): String = JSONObject()
        .put("version", status.version)
        .put("health", status.access.health.id)
        .put("canRead", status.access.canRead)
        .put("backgroundSupported", status.access.backgroundSupported)
        .put("canBackground", status.access.canBackground)
        .put("connected", status.connected)
        .put("source", status.source)
        .put("lastSync", status.lastSync)
        .put("lastError", status.lastError)
        .toString()

    fun sources(sources: List<StepSource>): String = JSONArray().apply {
        sources.forEach {
            put(JSONObject().put("id", it.id).put("name", it.name).put("today", it.today).put("week", it.week))
        }
    }.toString()

    fun push(sourceName: String, days: List<DaySteps>): String = JSONObject()
        .put("from", "android")
        .put("source", sourceName)
        .put("days", JSONArray().apply {
            days.forEach { put(JSONObject().put("day", it.day.toString()).put("steps", it.steps)) }
        })
        .toString()

    /** Script that fires a CustomEvent on the page, with [json] as its detail. */
    fun event(name: String, json: String): String =
        "window.dispatchEvent(new CustomEvent(${string(name)},{detail:JSON.parse(${string(json)})}))"

    /** Script that loads [url] afresh, even when only its hash differs from the current address. */
    fun restartAt(url: String): String = "location.replace(${string(url)});location.reload()"

    /** A JavaScript string literal. Older engines treat U+2028 and U+2029 as line ends inside one. */
    private fun string(text: String): String =
        JSONObject.quote(text).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
}
