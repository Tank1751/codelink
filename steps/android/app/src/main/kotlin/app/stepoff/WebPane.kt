package app.stepoff

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient

/** The WebView with the group's web app in it, which never leaves the group's own server. */
@SuppressLint("SetJavaScriptEnabled")
class WebPane(
    activity: Activity,
    private val links: Links,
    private val ownOrigin: () -> String?,
    private val listener: Listener,
) {
    interface Listener {
        fun onPageShown()
        fun onPageFailed(serverProblem: Boolean)
        fun onHistoryChanged()
        fun onOutsideLink(uri: Uri)
        fun onRendererGone()
    }

    val view = WebView(activity)

    /** Updated on the main thread, read from the bridge's thread. */
    @Volatile
    var isOwnPage = false
        private set

    /** The address to come back to, hash included. */
    var address: String? = null
        private set

    val canGoBack: Boolean get() = view.canGoBack()

    private var loaded = false
    private var failed = false
    private var showsServerError = false
    private var forgetHistory = false

    init {
        view.setBackgroundColor(activity.getColor(R.color.background))
        view.overScrollMode = View.OVER_SCROLL_NEVER
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            userAgentString = "$userAgentString StepoffAndroid/${BuildConfig.VERSION_NAME}"
        }
        view.webViewClient = Client()
        // Without a chrome client, alert() and confirm() on the page would do nothing.
        view.webChromeClient = WebChromeClient()
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
    }

    fun addBridge(bridge: Bridge) = view.addJavascriptInterface(bridge, Bridge.NAME)

    /** Asks the WebView itself what it is showing. Main thread only. */
    fun isOwnPageShowing(): Boolean = isOwn(view.url)

    /** [freshStart] drops the back history, for when another group replaces this one. */
    fun open(url: String, freshStart: Boolean = false) {
        // Set before loading, so the page's first script can already use the bridge.
        isOwnPage = isOwn(url)
        address = url
        forgetHistory = forgetHistory || freshStart
        failed = false
        // A running web app deals with a new hash itself, but a server's error page can't.
        if (showsServerError && Links.differsOnlyInHash(view.url, url)) {
            view.evaluateJavascript(Json.restartAt(url), null)
        } else {
            view.loadUrl(url)
        }
    }

    /** Sets what retry() will open. */
    fun remember(url: String) {
        address = url
    }

    fun retry() {
        address?.let(::open)
    }

    fun goBack() = view.goBack()

    /** Fires a CustomEvent on the page. */
    fun dispatch(event: String, json: String) {
        if (loaded && !failed && isOwnPageShowing()) view.evaluateJavascript(Json.event(event, json), null)
    }

    fun resume() = view.onResume()

    fun pause() {
        view.onPause()
        // Cookies are otherwise written lazily, and could be lost if the app is swiped away.
        CookieManager.getInstance().flush()
    }

    fun destroy() {
        (view.parent as? ViewGroup)?.removeView(view)
        view.destroy()
    }

    private fun isOwn(url: String?): Boolean = links.originOf(url).let { it != null && it == ownOrigin() }

    private fun fail(url: String, serverProblem: Boolean) {
        failed = true
        showsServerError = serverProblem
        address = Links.retryTarget(address.orEmpty(), url)
        listener.onPageFailed(serverProblem)
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame || isOwn(request.url.toString())) return false
            listener.onOutsideLink(request.url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            isOwnPage = isOwn(url)
            if (isOwnPage) return
            // Form posts skip shouldOverrideUrlLoading, so catch strangers here too.
            view.stopLoading()
            ownOrigin()?.let { open("$it/") }
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            if (failed) return
            loaded = true
            listener.onPageShown()
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (failed || !isOwn(url)) return
            loaded = true
            showsServerError = false
            if (forgetHistory) {
                forgetHistory = false
                view.clearHistory()
            }
            listener.onPageShown()
            listener.onHistoryChanged()
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
            isOwnPage = isOwn(url)
            if (isOwnPage && !failed) address = url
            listener.onHistoryChanged()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) fail(request.url.toString(), serverProblem = false)
        }

        override fun onReceivedHttpError(
            view: WebView,
            request: WebResourceRequest,
            errorResponse: WebResourceResponse,
        ) {
            if (request.isForMainFrame && errorResponse.statusCode >= 500) {
                fail(request.url.toString(), serverProblem = true)
            }
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            // Not always followed by onReceivedError.
            if (!loaded || error.url == view.url) fail(error.url, serverProblem = false)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            listener.onRendererGone()
            return true
        }
    }
}
