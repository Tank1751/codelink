package app.stepoff

import java.time.LocalDate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class JsonTest {
    @Test
    fun writesTheStatusFieldsThePageExpects() {
        val access = Access(Health.OK, canRead = true, backgroundSupported = true, canBackground = false)
        val json = JSONObject(Json.status(Status("1.0.0", access, true, "com.xiaomi.wearable", 1234567890123, "")))
        assertEquals(
            setOf(
                "version", "health", "canRead", "backgroundSupported", "canBackground",
                "connected", "source", "lastSync", "lastError",
            ),
            json.keys().asSequence().toSet(),
        )
        assertEquals("ok", json.getString("health"))
        assertTrue(json.getBoolean("canRead"))
        assertFalse(json.getBoolean("canBackground"))
        assertEquals(1234567890123, json.getLong("lastSync"))
    }

    @Test
    fun writesThePushBody() {
        val days = listOf(DaySteps(LocalDate.of(2026, 1, 9), 1234), DaySteps(LocalDate.of(2026, 1, 10), 7))
        val expected = JSONObject(
            """{"from":"android","source":"Mi Fitness","days":[
                {"day":"2026-01-09","steps":1234},{"day":"2026-01-10","steps":7}]}""",
        )
        assertEquals(plain(expected), plain(JSONObject(Json.push("Mi Fitness", days))))
    }

    /** Maps and lists, which compare by content whatever the order of the keys. */
    private fun plain(value: Any?): Any? = when (value) {
        is JSONObject -> value.keys().asSequence().associateWith { plain(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { plain(value.get(it)) }
        is Number -> value.toLong()
        else -> value
    }

    @Test
    fun writesSources() {
        val json = JSONArray(Json.sources(listOf(StepSource("android", "This phone", 5, 50))))
        assertEquals(plain(JSONArray("""[{"id":"android","name":"This phone","today":5,"week":50}]""")), plain(json))
        assertEquals("[]", Json.sources(emptyList()))
    }

    @Test
    fun awkwardNamesCannotBreakOutOfTheScript() {
        val name = "a\"b\\c'd\n\u2028\u2029</script>`\${x}"
        val script = Json.event("stepoff-sources", Json.sources(listOf(StepSource("x", name, 0, 0))))
        assertFalse(script.contains('\n'))
        assertFalse(script.contains('\u2028'))
        assertFalse(script.contains('\u2029'))

        // Undo the two layers by hand: the string literal, then the JSON inside it.
        val literal = script.substringAfter("JSON.parse(").removeSuffix(")}))")
        val json = JSONArray("[$literal]").getString(0)
        assertEquals(name, JSONArray(json).getJSONObject(0).getString("name"))
    }
}
