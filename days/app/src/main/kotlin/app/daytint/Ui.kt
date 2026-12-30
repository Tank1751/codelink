package app.daytint

import android.app.Activity
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

/** Small helpers the screens are put together from. */

fun Context.dp(value: Number) = (value.toFloat() * resources.displayMetrics.density).roundToInt()

val Context.ink get() = getColor(R.color.ink)
val Context.soft get() = getColor(R.color.ink_soft)

fun Context.yearColors() = YearPainter.Colors(soft, getColor(R.color.empty), getColor(R.color.future), ink)

fun round(color: Int, radius: Float) = GradientDrawable().apply {
    setColor(color)
    cornerRadius = radius
}

fun Context.pressable(color: Int, radius: Float) =
    RippleDrawable(ColorStateList.valueOf(0x30808080), round(color, radius), round(Color.WHITE, radius))

fun Context.column(vararg children: View) = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    children.forEach { addView(it, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)) }
}

fun Context.row(vararg children: View) = LinearLayout(this).apply {
    gravity = Gravity.CENTER_VERTICAL
    children.forEach { addView(it) }
}

fun <T : View> T.wide(): T = apply { layoutParams = LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f) }

/** Space above this view inside a column. */
fun <T : View> T.below(space: Int): T = apply {
    layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = context.dp(space) }
}

fun LinearLayout.add(view: View): LinearLayout = apply {
    if (view.layoutParams == null) view.layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
    addView(view)
}

fun Context.text(value: CharSequence, size: Float = 15f, color: Int = ink, strong: Boolean = false) = TextView(this).apply {
    text = value
    textSize = size
    setTextColor(color)
    if (strong) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
}

fun Context.button(label: String, main: Boolean = false, onClick: () -> Unit) = Button(this, null, 0).apply {
    text = label
    textSize = 14f
    typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    isAllCaps = false
    gravity = Gravity.CENTER
    isClickable = true
    isFocusable = true
    setTextColor(if (main) Color.WHITE else ink)
    background = pressable(if (main) 0xFF1F7A4C.toInt() else getColor(R.color.pill), dp(22).toFloat())
    minHeight = dp(44)
    minimumHeight = dp(44)
    setPadding(dp(18), 0, dp(18), 0)
    setOnClickListener { onClick() }
}

/** A white card with an optional heading. */
fun Context.card(heading: String?, vararg children: View) = column().apply {
    background = round(getColor(R.color.card), dp(22).toFloat())
    setPadding(dp(16), dp(16), dp(16), dp(16))
    if (heading != null) {
        add(text(heading, 16f, strong = true).apply { isAccessibilityHeading = true })
    }
    children.forEach { add(it) }
    below(12)
}

/** The square with the number of a day, or an empty one. */
fun Context.chip(score: Int, size: Int = 40) = text("", size * 0.45f, strong = true).apply {
    gravity = Gravity.CENTER
    includeFontPadding = false
    layoutParams = LinearLayout.LayoutParams(dp(size), dp(size))
    showScore(score)
}

fun TextView.showScore(score: Int) {
    val rated = score in 1..10
    text = if (rated) score.toString() else "+"
    setTextColor(if (rated) Palette.on(score) else context.soft)
    background = round(if (rated) Palette.of(score) else context.getColor(R.color.empty), context.dp(11).toFloat())
}

/** A day as a line: number, date, note. Tapping it opens the day. */
fun Activity.dayLine(day: Day) = row(
    chip(day.score),
    column(
        text(Days.short(day.date), 14f, soft),
        text(day.note.ifBlank { Days.word(day.score).replaceFirstChar(Char::uppercase) }, 15f),
    ).apply { setPadding(dp(12), 0, 0, 0) }.wide(),
).apply {
    background = pressable(Color.TRANSPARENT, dp(12).toFloat())
    setPadding(0, dp(7), 0, dp(7))
    setOnClickListener { startActivity(DayActivity.intent(this@dayLine, day.date)) }
}

/** The title of a screen with an arrow on each side. A null action switches its arrow off. */
fun Context.pager(title: String, back: Pair<String, (() -> Unit)?>, on: Pair<String, (() -> Unit)?>) = row(
    arrow("‹", back.first, back.second),
    text(title, 24f, strong = true).apply {
        gravity = Gravity.CENTER
        isAccessibilityHeading = true
    }.wide(),
    arrow("›", on.first, on.second),
)

private fun Context.arrow(sign: String, label: String, onClick: (() -> Unit)?) = text(sign, 28f).apply {
    gravity = Gravity.CENTER
    includeFontPadding = false
    contentDescription = label
    layoutParams = LinearLayout.LayoutParams(dp(48), dp(48))
    if (onClick == null) {
        visibility = View.INVISIBLE
    } else {
        background = pressable(Color.TRANSPARENT, dp(24).toFloat())
        setOnClickListener { onClick() }
    }
}

/** Draws behind the system bars and keeps their icons readable. Call it once the content is set. */
fun Activity.edgeToEdge() {
    window.setDecorFitsSystemWindows(false)
    val both = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
    window.insetsController?.setSystemBarsAppearance(if (resources.getBoolean(R.bool.light)) both else 0, both)
}

/** A scrolling screen with an optional bar that stays at the bottom, clear of the system bars. */
class Page(activity: Activity) {
    val content = activity.column()
    val bottom = FrameLayout(activity)
    private val scroll = ScrollView(activity)

    init {
        val widest = activity.dp(560)
        val holder = object : FrameLayout(activity) {
            override fun onMeasure(widthSpec: Int, heightSpec: Int) {
                val side = ((View.MeasureSpec.getSize(widthSpec) - widest) / 2).coerceAtLeast(activity.dp(14))
                setPadding(side, activity.dp(6), side, activity.dp(20))
                super.onMeasure(widthSpec, heightSpec)
            }
        }
        holder.addView(content, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        scroll.addView(holder, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        val root = activity.column()
        root.addView(scroll, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        root.addView(bottom, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        root.setOnApplyWindowInsetsListener { view, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            view.setPadding(bars.left, bars.top, bars.right, 0)
            scroll.setPadding(0, 0, 0, if (bottom.childCount == 0) bars.bottom else 0)
            scroll.clipToPadding = false
            bottom.setPadding(0, 0, 0, if (bottom.childCount == 0) 0 else bars.bottom)
            insets
        }
        activity.setContentView(root)
        activity.edgeToEdge()
    }

    fun scrollToTop() = scroll.scrollTo(0, 0)
}
