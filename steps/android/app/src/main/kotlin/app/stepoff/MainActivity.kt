package app.stepoff

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ProgressBar
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.health.connect.client.PermissionController
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** Shows one screen at a time: setup, the group's web app, or the offline page. */
class MainActivity : ComponentActivity(), Bridge.Host, WebPane.Listener {
    private val scope = MainScope()
    private val links = Links(allowLocalHttp = BuildConfig.DEBUG)
    private val healthScreens = HealthScreens(this)

    private lateinit var settings: Settings
    private lateinit var tracker: StatusTracker
    private lateinit var web: WebPane
    private lateinit var setup: SetupScreen
    private lateinit var offline: OfflineScreen
    private lateinit var loading: View

    private enum class Screen { SETUP, LOADING, WEB, OFFLINE }

    private var screen = Screen.LOADING
    private var linkDialog: AlertDialog? = null

    private var accessWanted = emptySet<String>()
    private var accessAskedAt = 0L
    private val askForAccess =
        registerForActivityResult(PermissionController.createRequestPermissionResultContract(), ::onAccessAnswer)

    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            if (screen == Screen.SETUP) show(Screen.OFFLINE) else web.goBack()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val background = getColor(R.color.background)
        enableEdgeToEdge(SystemBarStyle.dark(background), SystemBarStyle.dark(background))

        settings = Settings(this)
        tracker = StatusTracker(this) { publishStatus() }
        tracker.start()
        web = WebPane(this, links, { settings.origin }, this)
        web.addBridge(Bridge(this))
        setup = SetupScreen(this, ::onPastedLink)
        offline = OfflineScreen(this, onRetry = ::retry, onOtherLink = { show(Screen.SETUP) })
        loading = FrameLayout(this).apply {
            setBackgroundColor(background)
            addView(ProgressBar(context), FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
        }
        val root = FrameLayout(this)
        root.setBackgroundColor(background)
        root.keepClearOfSystemBars()
        listOf(web.view, setup.view, offline.view, loading).forEach {
            root.addView(it, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        setContentView(root)
        onBackPressedDispatcher.addCallback(this, back)

        start(savedInstanceState)
    }

    private fun start(savedInstanceState: Bundle?) {
        val restored = savedInstanceState?.getString(ADDRESS)?.takeIf { links.originOf(it) == settings.origin }
        // Android hands over the old link again when it recreates the app or opens it from Recents.
        val fromHistory = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        val link = if (savedInstanceState == null && !fromHistory) linkIn(intent) else null

        val origin = settings.origin
        if (origin == null) show(Screen.SETUP)
        if (origin != null && link?.origin != origin) {
            if (pageKeepsCrashing) web.remember(restored ?: "$origin/") else openInWeb(restored ?: "$origin/")
            if (pageKeepsCrashing) onPageFailed(serverProblem = true)
        }
        link?.let(::onDeepLink)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        linkIn(intent)?.let(::onDeepLink)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.address?.let { outState.putString(ADDRESS, it) }
    }

    override fun onResume() {
        super.onResume()
        web.resume()
        if (screen == Screen.OFFLINE && !pageKeepsCrashing) retry()
        pageKeepsCrashing = false
        scope.launch {
            val couldRead = tracker.current.access.canRead
            if (!refreshAccess().canRead) return@launch
            val now = SystemClock.elapsedRealtime()
            // Someone who just allowed reading in Health Connect shouldn't have to wait.
            if (!couldRead || now - lastAutoSync >= AUTO_SYNC_EVERY_MS) {
                lastAutoSync = now
                startSync(tellPage = false)
            }
        }
    }

    override fun onPause() {
        web.pause()
        super.onPause()
    }

    override fun onDestroy() {
        linkDialog?.dismiss()
        tracker.stop()
        scope.cancel()
        web.destroy()
        super.onDestroy()
    }

    // Links

    private fun linkIn(intent: Intent): GroupLink? =
        intent.takeIf { it.action == Intent.ACTION_VIEW }?.dataString?.let(links::fromDeepLink)

    private fun onPastedLink(text: String) {
        when (val result = links.fromPaste(text)) {
            is LinkResult.Bad -> setup.showProblem(
                when (result.problem) {
                    LinkProblem.EMPTY -> R.string.link_empty
                    LinkProblem.NOT_A_LINK -> R.string.link_not_a_link
                    LinkProblem.NOT_HTTPS -> R.string.link_not_https
                    LinkProblem.NO_CODE -> R.string.link_no_code
                },
            )
            // Pasting a link is already a deliberate choice, unless it replaces something.
            is LinkResult.Ok -> if (settings.origin == null) adopt(result.link) else onDeepLink(result.link)
        }
    }

    private fun onDeepLink(link: GroupLink) {
        val current = settings.origin
        if (link.origin == current) {
            openInWeb(link.url)
            return
        }
        val replacing = current != null
        linkDialog?.dismiss()
        linkDialog = AlertDialog.Builder(this)
            .setTitle(if (replacing) R.string.confirm_replace_title else R.string.confirm_open_title)
            .setMessage(
                if (replacing) {
                    getString(R.string.confirm_replace_text, link.host, current.substringAfter("://"))
                } else {
                    getString(R.string.confirm_open_text, link.host)
                },
            )
            .setPositiveButton(if (replacing) R.string.confirm_replace else R.string.confirm_open) { _, _ ->
                adopt(link)
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    /** Makes [link]'s server the group's server from now on. */
    private fun adopt(link: GroupLink) {
        settings.switchGroup(link.origin)
        SyncWorker.cancel(this)
        setup.clear()
        openInWeb(link.url, freshStart = true)
    }

    private fun openInWeb(url: String, freshStart: Boolean = false) {
        if (screen != Screen.WEB || freshStart) show(Screen.LOADING)
        web.open(url, freshStart)
    }

    private fun retry() {
        show(Screen.LOADING)
        web.retry()
    }

    // Screens

    private fun show(next: Screen) {
        screen = next
        web.view.visibility = if (next == Screen.WEB || next == Screen.LOADING) View.VISIBLE else View.INVISIBLE
        setup.view.visibility = if (next == Screen.SETUP) View.VISIBLE else View.GONE
        offline.view.visibility = if (next == Screen.OFFLINE) View.VISIBLE else View.GONE
        loading.visibility = if (next == Screen.LOADING) View.VISIBLE else View.GONE
        updateBack()
    }

    private fun updateBack() {
        back.isEnabled = when (screen) {
            Screen.WEB -> web.canGoBack
            Screen.SETUP -> settings.origin != null
            Screen.LOADING, Screen.OFFLINE -> false
        }
    }

    override fun onPageShown() {
        if (screen == Screen.LOADING) show(Screen.WEB)
        // Whatever changed while the page was loading, it couldn't be told yet.
        publishStatus()
    }

    override fun onPageFailed(serverProblem: Boolean) {
        offline.explain(if (serverProblem) R.string.offline_server_text else R.string.offline_text)
        if (screen != Screen.SETUP) show(Screen.OFFLINE)
    }

    override fun onHistoryChanged() = updateBack()

    override fun onOutsideLink(uri: Uri) {
        if (screen == Screen.LOADING) {
            // Nobody tapped this: the server itself sends us elsewhere, so the group isn't here.
            onPageFailed(serverProblem = true)
            return
        }
        when (uri.scheme?.lowercase()) {
            "stepoff" -> links.fromDeepLink(uri.toString())?.let(::onDeepLink)
            "https", "http", "mailto", "tel", "sms" ->
                openOutside(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        }
    }

    /** A crashed WebView can't be used again, so start over; but not again and again on its own. */
    override fun onRendererGone() {
        val now = SystemClock.elapsedRealtime()
        pageKeepsCrashing = lastCrash != 0L && now - lastCrash < CRASH_AGAIN_MS
        lastCrash = now
        recreate()
    }

    private fun openOutside(intent: Intent) {
        try {
            startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            // Nothing on this phone can open it.
        }
    }

    // The bridge

    override val mayShowStatus: Boolean get() = web.isOwnPage

    override fun isOwnPageShowing(): Boolean = !isDestroyed && web.isOwnPageShowing()

    override fun statusJson(): String = Json.status(tracker.current)

    override fun connect(pushCode: String) {
        settings.connect(pushCode)
        scope.launch { if (refreshAccess().canRead) startSync(tellPage = true) else publishStatus() }
    }

    override fun disconnect() {
        settings.disconnect()
        SyncWorker.cancel(this)
    }

    override fun requestAccess() {
        scope.launch {
            val access = refreshAccess()
            if (access.health != Health.OK) {
                healthScreens.open(access.health)
                return@launch
            }
            if (access.canRead && (access.canBackground || !access.backgroundSupported)) {
                publishStatus()
                return@launch
            }
            accessWanted = setOfNotNull(
                StepReader.READ_STEPS,
                StepReader.READ_IN_BACKGROUND.takeIf { access.backgroundSupported },
            )
            accessAskedAt = SystemClock.elapsedRealtime()
            try {
                askForAccess.launch(accessWanted)
            } catch (e: ActivityNotFoundException) {
                healthScreens.openPermissions()
            }
        }
    }

    private fun onAccessAnswer(granted: Set<String>) {
        // After two refusals Health Connect answers "no" straight away without showing anything.
        val answeredItself = SystemClock.elapsedRealtime() - accessAskedAt < INSTANT_ANSWER_MS
        if (answeredItself && !granted.containsAll(accessWanted)) healthScreens.openPermissions()
        scope.launch { if (refreshAccess().canRead) startSync(tellPage = true) else publishStatus() }
    }

    override fun listSources() {
        scope.launch {
            val sources = try {
                if (refreshAccess().canRead) StepReader(applicationContext).sources() else emptyList()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                emptyList()
            }
            web.dispatch("stepoff-sources", Json.sources(sources))
        }
    }

    override fun setSource(id: String) {
        settings.setSource(id)
        startSync(tellPage = true)
    }

    override fun sync() = startSync(tellPage = true)

    override fun openHealthConnect() = healthScreens.open(tracker.current.access.health)

    override fun share(text: String) {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        openOutside(Intent.createChooser(send, null))
    }

    // Steps

    private suspend fun refreshAccess(): Access {
        val access = tracker.refresh()
        if (settings.pushCode != null && access.canBackground) SyncWorker.schedule(this)
        return access
    }

    /** [tellPage] sends the status afterwards even if nothing changed, so the page can stop waiting. */
    private fun startSync(tellPage: Boolean) {
        val app = applicationContext
        // Outside this activity's scope: leaving the app shouldn't cut off an upload.
        background.launch {
            Syncer(app).sync(inBackground = false)
            if (tellPage) scope.launch { publishStatus() }
        }
    }

    private fun publishStatus() = web.dispatch("stepoff-native", statusJson())

    private companion object {
        const val ADDRESS = "address"
        const val AUTO_SYNC_EVERY_MS = 60_000L
        const val INSTANT_ANSWER_MS = 1_000L

        val background = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        var lastAutoSync = 0L

        const val CRASH_AGAIN_MS = 3 * 60_000L
        var lastCrash = 0L
        var pageKeepsCrashing = false
    }
}
