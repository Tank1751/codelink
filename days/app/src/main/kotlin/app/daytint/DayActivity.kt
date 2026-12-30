package app.daytint

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.view.WindowManager.LayoutParams
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.time.LocalDate

/**
 * One day, floating over whatever is on the screen: its number and its note.
 * However it is left (Done, back, a tap beside it, the home button), it is saved.
 */
class DayActivity : Activity() {
    private lateinit var saved: Day
    private lateinit var note: EditText
    private lateinit var word: TextView
    private val cells = mutableListOf<TextView>()
    private var score = 0

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val date = LocalDate.parse(intent.getStringExtra(DATE))
        val type = intent.getBooleanExtra(TYPE, false)
        window.setDecorFitsSystemWindows(false)
        window.setSoftInputMode(
            LayoutParams.SOFT_INPUT_ADJUST_RESIZE or
                if (type) LayoutParams.SOFT_INPUT_STATE_VISIBLE else LayoutParams.SOFT_INPUT_STATE_HIDDEN,
        )
        saved = Diary.of(this).day(date)
        score = state?.getInt(SCORE) ?: saved.score

        word = text("", 14f, soft)
        note = EditText(this).apply {
            id = R.id.note
            // A single-line field that wraps: the keyboard then shows Done instead of a new line.
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
            imeOptions = EditorInfo.IME_ACTION_DONE or EditorInfo.IME_FLAG_NO_EXTRACT_UI
            setHorizontallyScrolling(false)
            maxLines = 6
            filters = arrayOf(InputFilter.LengthFilter(2000))
            textSize = 17f
            setTextColor(ink)
            setHintTextColor(soft)
            background = round(getColor(R.color.pill), dp(14).toFloat())
            setPadding(dp(14), dp(12), dp(14), dp(12))
            setText(saved.note)
            setSelection(length())
            setOnEditorActionListener { _, action, _ ->
                (action == EditorInfo.IME_ACTION_DONE).also { if (it) finish() }
            }
        }

        val numbers = row()
        for (number in 1..10) {
            val cell = text("$number", 16f, strong = true).apply {
                gravity = Gravity.CENTER
                includeFontPadding = false
                setOnClickListener {
                    score = number
                    show()
                }
            }
            cells += cell
            numbers.addView(cell, LinearLayout.LayoutParams(0, dp(46), 1f).apply { setMargins(dp(2), 0, dp(2), 0) })
        }

        val buttons = row()
        if (!saved.blank) {
            buttons.addView(button("Clear this day") {
                score = 0
                note.setText("")
                finish()
            })
        }
        buttons.addView(TextView(this).wide())
        buttons.addView(button("Done", main = true) { finish() })

        val sheet = column(
            text(Days.long(date), 19f, strong = true).apply { isAccessibilityHeading = true },
            word,
        ).apply {
            add(numbers.below(12))
            add(note.below(12))
            add(buttons.below(12))
            background = round(getColor(R.color.card), dp(26).toFloat())
            setPadding(dp(18), dp(18), dp(18), dp(16))
            isClickable = true // so that a tap between the controls does not close it
            isFocusableInTouchMode = true
        }

        val root = FrameLayout(this)
        root.addView(
            sheet,
            FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
                setMargins(dp(10), dp(10), dp(10), dp(10))
                if (resources.configuration.screenWidthDp > 580) width = dp(560)
            },
        )
        root.setOnClickListener { finish() }
        root.setOnApplyWindowInsetsListener { view, insets ->
            val space = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
            view.setPadding(space.left, space.top, space.right, space.bottom)
            insets
        }
        setContentView(root)
        if (type) note.requestFocus() else sheet.requestFocus()
        show()
    }

    private fun show() {
        word.text = if (score == 0) "How was it?" else Days.word(score).replaceFirstChar(Char::uppercase)
        note.hint = if (score == 0) "Add a note" else Days.prompt(score)
        cells.forEachIndexed { index, cell ->
            val number = index + 1
            val full = score == 0 || score == number
            cell.background = pressable(if (full) Palette.of(number) else Palette.pale(number), dp(10).toFloat())
            cell.setTextColor(if (full) Palette.on(number) else soft)
            cell.textSize = if (score == number) 20f else 16f
            cell.isSelected = score == number
            cell.contentDescription = "$number, ${Days.word(number)}"
        }
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        state.putInt(SCORE, score)
    }

    override fun onPause() {
        super.onPause()
        val now = Day(saved.date, score, note.text.toString().trim())
        if (now != saved) {
            Diary.of(this).save(now)
            saved = now
            DayWidget.refresh(this)
        }
    }

    override fun onStop() {
        super.onStop()
        // Left behind in the background it would show an old state later on.
        if (!isChangingConfigurations) finish()
    }

    companion object {
        private const val DATE = "date"
        private const val TYPE = "type"
        private const val SCORE = "score"

        /** [type] brings up the keyboard straight away. */
        fun intent(context: Context, date: LocalDate, type: Boolean = false): Intent =
            Intent(context, DayActivity::class.java).putExtra(DATE, date.toString()).putExtra(TYPE, type)
    }
}
