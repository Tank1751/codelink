package app.stepoff

import android.app.Activity
import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** First launch: paste an invite link or personal link. */
class SetupScreen(private val activity: Activity, onLink: (String) -> Unit) {
    private val field = EditText(activity).apply {
        setHint(R.string.setup_hint)
        setTextColor(activity.getColor(R.color.text))
        setHintTextColor(activity.getColor(R.color.text_muted))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        background = activity.rounded(R.color.field)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        imeOptions = EditorInfo.IME_ACTION_GO or EditorInfo.IME_FLAG_NO_FULLSCREEN
        // A chat message with the link in it should fit, but not take over the screen.
        setHorizontallyScrolling(false)
        maxLines = 4
        activity.dp(16).let { setPadding(it, it, it, it) }
        // The link can hold a personal code, so keep it out of saved state and autofill.
        isSaveEnabled = false
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_GO) submit(onLink)
            action == EditorInfo.IME_ACTION_GO
        }
    }
    private val problem = activity.label("", 14f, R.color.error).apply {
        visibility = View.GONE
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }

    val view: View = activity.page(
        activity.title(R.string.setup_title),
        activity.label(activity.getString(R.string.setup_text), 16f, R.color.text_muted),
        field,
        problem,
        activity.primaryButton(R.string.setup_button) { submit(onLink) },
    )

    fun showProblem(text: Int) {
        problem.setText(text)
        problem.visibility = View.VISIBLE
    }

    fun clear() {
        field.text.clear()
        problem.visibility = View.GONE
    }

    private fun submit(onLink: (String) -> Unit) {
        problem.visibility = View.GONE
        activity.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(field.windowToken, 0)
        onLink(field.text.toString())
    }
}

/** Shown when the group's page can't be loaded. */
class OfflineScreen(activity: Activity, onRetry: () -> Unit, onOtherLink: () -> Unit) {
    private val text = activity.label(activity.getString(R.string.offline_text), 16f, R.color.text_muted)

    val view: View = activity.page(
        activity.title(R.string.offline_title),
        text,
        activity.primaryButton(R.string.offline_retry, onRetry),
        activity.quietButton(R.string.offline_other_link, onOtherLink),
    )

    fun explain(message: Int) = text.setText(message)
}

/** Keeps content clear of the system bars, camera cut-outs and the keyboard. */
fun View.keepClearOfSystemBars() {
    ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
        val covered = insets.getInsets(
            WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or
                WindowInsetsCompat.Type.ime(),
        )
        view.setPadding(covered.left, covered.top, covered.right, covered.bottom)
        WindowInsetsCompat.CONSUMED
    }
}

/** Stops growing at [maxWidth], so lines stay readable on wide screens. */
private class Column(context: Context, private val maxWidth: Int) : LinearLayout(context) {
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = minOf(MeasureSpec.getSize(widthMeasureSpec), maxWidth)
        super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), heightMeasureSpec)
    }
}

/** A scrollable column, centred when it fits. */
fun Activity.page(vararg items: View): View {
    val column = Column(this, maxWidth = dp(480)).apply {
        orientation = LinearLayout.VERTICAL
        dp(24).let { setPadding(it, it, it, it) }
        items.forEach {
            addView(it, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(16) })
        }
    }
    return ScrollView(this).apply {
        isFillViewport = true
        setBackgroundColor(getColor(R.color.background))
        val centred = FrameLayout(context).apply {
            addView(column, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.CENTER))
        }
        addView(centred, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    }
}

fun Activity.title(text: Int): TextView = label(getString(text), 28f, R.color.text).apply {
    typeface = Typeface.DEFAULT_BOLD
    ViewCompat.setAccessibilityHeading(this, true)
}

fun Activity.label(text: String, sp: Float, color: Int): TextView = TextView(this).apply {
    this.text = text
    setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
    setTextColor(getColor(color))
    setLineSpacing(0f, 1.25f)
}

fun Activity.primaryButton(text: Int, onClick: () -> Unit): Button = Button(this).apply {
    setText(text)
    isAllCaps = false
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
    typeface = Typeface.DEFAULT_BOLD
    setTextColor(getColor(R.color.on_accent))
    background = rounded(R.color.accent)
    minimumHeight = dp(52)
    setOnClickListener { onClick() }
}

fun Activity.quietButton(text: Int, onClick: () -> Unit): Button = Button(this).apply {
    setText(text)
    isAllCaps = false
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
    setTextColor(getColor(R.color.text_muted))
    background = null
    minimumHeight = dp(48)
    setOnClickListener { onClick() }
}

fun Activity.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

private fun Activity.rounded(color: Int) = GradientDrawable().apply {
    cornerRadius = dp(12).toFloat()
    setColor(getColor(color))
}
