package app.stepoff

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * window.StepoffNative, the native side as the web page sees it.
 *
 * WebView calls these methods on a thread of its own. Everything that does something moves to the
 * main thread first and checks there that the page showing is really the group's own page.
 */
class Bridge(private val host: Host) {

    interface Host {
        /** Cheap and callable from any thread, but may lag a moment behind the page. */
        val mayShowStatus: Boolean

        /** Asks the WebView itself; main thread only. */
        fun isOwnPageShowing(): Boolean

        fun statusJson(): String
        fun connect(pushCode: String)
        fun disconnect()
        fun requestAccess()
        fun listSources()
        fun setSource(id: String)
        fun sync()
        fun openHealthConnect()
        fun share(text: String)
    }

    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun status(): String = if (host.mayShowStatus) host.statusJson() else "{}"

    @JavascriptInterface
    fun connect(pushCode: String?) {
        // Printable characters only: the code goes into a request header.
        val code = pushCode?.trim()?.takeIf { it.matches(CODE) } ?: return
        onMain { connect(code) }
    }

    @JavascriptInterface
    fun disconnect() = onMain { disconnect() }

    @JavascriptInterface
    fun requestAccess() = onMain { requestAccess() }

    @JavascriptInterface
    fun sources() = onMain { listSources() }

    @JavascriptInterface
    fun setSource(id: String?) = onMain { setSource(id.orEmpty()) }

    @JavascriptInterface
    fun sync() = onMain { sync() }

    @JavascriptInterface
    fun openHealthConnect() = onMain { openHealthConnect() }

    @JavascriptInterface
    fun share(text: String?) {
        if (!text.isNullOrBlank()) onMain { share(text) }
    }

    /** Waits until it is done, so status() right after setSource(), say, already shows the change. */
    private fun onMain(action: Host.() -> Unit) {
        val done = CountDownLatch(1)
        main.post {
            try {
                if (host.isOwnPageShowing()) host.action()
            } finally {
                done.countDown()
            }
        }
        done.await(1, TimeUnit.SECONDS)
    }

    companion object {
        const val NAME = "StepoffNative"
        private val CODE = Regex("[!-~]{1,512}")
    }
}
