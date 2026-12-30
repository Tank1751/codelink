package app.daytint

import java.time.LocalDate
import java.time.format.DateTimeParseException

/** The diary as a table (date, score, note) that any spreadsheet can open too. */
object Backup {
    class Result(val days: List<Day>, val skipped: Int)

    fun write(days: Collection<Day>): String = buildString {
        append("\uFEFFdate,score,note\r\n") // The mark at the start makes Excel read it as UTF-8.
        for (day in days) {
            append(day.date).append(',')
            if (day.rated) append(day.score)
            append(",\"").append(day.note.replace("\"", "\"\"")).append("\"\r\n")
        }
    }

    /** Null if this is not a diary file at all. Rows that make no sense are counted and skipped. */
    fun read(text: String): Result? {
        val body = text.removePrefix("\uFEFF")
        val head = body.lineSequence().first()
        val separator = listOf(',', ';', '\t').firstOrNull { head.replace("\"", "").trim() == "date${it}score${it}note" }
            ?: return null
        val rows = rows(body, separator).drop(1).filter { row -> row.any { it.isNotBlank() } }
        val days = rows.mapNotNull(::day)
        return Result(days, rows.size - days.size)
    }

    private fun day(row: List<String>): Day? {
        val date = try {
            LocalDate.parse(row[0].trim())
        } catch (_: DateTimeParseException) {
            return null
        }
        // The diary sorts dates as text, which only works for four-digit years.
        if (date.year !in 1000..9999) return null
        val written = row.getOrElse(1) { "" }.trim()
        val score = if (written.isEmpty()) 0 else written.toIntOrNull()?.takeIf { it in 1..10 } ?: return null
        return Day(date, score, row.getOrElse(2) { "" }.trim()).takeUnless { it.blank }
    }

    private fun rows(text: String, separator: Char): List<List<String>> {
        val rows = mutableListOf<List<String>>()
        var row = mutableListOf<String>()
        val field = StringBuilder()
        var quoted = false
        var i = 0
        fun endRow() {
            row += field.toString()
            field.clear()
            rows += row
            row = mutableListOf()
        }
        while (i < text.length) {
            val c = text[i]
            when {
                quoted && c == '"' && text.getOrNull(i + 1) == '"' -> { field.append('"'); i++ }
                c == '"' -> quoted = !quoted
                quoted -> field.append(c)
                c == separator -> { row += field.toString(); field.clear() }
                c == '\n' -> endRow()
                c != '\r' -> field.append(c)
            }
            i++
        }
        if (field.isNotEmpty() || row.isNotEmpty()) endRow()
        return rows
    }
}
