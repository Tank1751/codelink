package app.stepoff

import android.os.Bundle
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge

/** The privacy explanation that Health Connect links to. */
class RationaleActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val background = getColor(R.color.background)
        enableEdgeToEdge(SystemBarStyle.dark(background), SystemBarStyle.dark(background))

        val root = FrameLayout(this)
        root.keepClearOfSystemBars()
        root.addView(
            page(
                title(R.string.rationale_title),
                label(getString(R.string.rationale_text), 16f, R.color.text),
                primaryButton(R.string.rationale_close) { finish() },
            ),
            ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        setContentView(root)
    }
}
