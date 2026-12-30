package app.daytint

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.time.LocalDate

/** One day of the diary. A score of 0 means the day has no number (yet). */
data class Day(val date: LocalDate, val score: Int = 0, val note: String = "") {
    val rated get() = score in 1..10
    val blank get() = !rated && note.isBlank()
}

/** The whole diary: one small database on the phone, one row per day. */
class Diary private constructor(context: Context) : SQLiteOpenHelper(context, "diary.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE day (date TEXT PRIMARY KEY, score INTEGER NOT NULL, note TEXT NOT NULL)")
    }

    override fun onUpgrade(db: SQLiteDatabase, from: Int, to: Int) = Unit

    fun day(date: LocalDate): Day = between(date, date)[date] ?: Day(date)

    fun year(year: Int) = between(LocalDate.of(year, 1, 1), LocalDate.of(year, 12, 31))

    fun all() = between(LocalDate.of(1, 1, 1), LocalDate.of(9999, 12, 31))

    fun between(from: LocalDate, to: LocalDate): Map<LocalDate, Day> {
        val days = LinkedHashMap<LocalDate, Day>()
        readableDatabase.rawQuery(
            "SELECT date, score, note FROM day WHERE date BETWEEN ? AND ? ORDER BY date",
            arrayOf(from.toString(), to.toString()),
        ).use {
            while (it.moveToNext()) {
                val date = LocalDate.parse(it.getString(0))
                days[date] = Day(date, it.getInt(1), it.getString(2))
            }
        }
        return days
    }

    fun firstDate(): LocalDate? =
        readableDatabase.rawQuery("SELECT MIN(date) FROM day", null).use {
            if (it.moveToFirst() && !it.isNull(0)) LocalDate.parse(it.getString(0)) else null
        }

    /** Sets the number and leaves the note alone. */
    fun rate(date: LocalDate, score: Int) = save(day(date).copy(score = score))

    fun save(day: Day) = saveAll(listOf(day))

    fun saveAll(days: Collection<Day>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            for (day in days) {
                if (day.blank) {
                    db.delete("day", "date = ?", arrayOf(day.date.toString()))
                } else {
                    val row = ContentValues().apply {
                        put("date", day.date.toString())
                        put("score", day.score)
                        put("note", day.note.trim())
                    }
                    db.insertWithOnConflict("day", null, row, SQLiteDatabase.CONFLICT_REPLACE)
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    companion object {
        @Volatile private var open: Diary? = null

        fun of(context: Context): Diary =
            open ?: synchronized(this) { open ?: Diary(context.applicationContext).also { open = it } }
    }
}
