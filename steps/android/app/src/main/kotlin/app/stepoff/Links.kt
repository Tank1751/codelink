package app.stepoff

import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder

/** A link into a group's web app. [origin] is normalised: scheme, lower-case host, port only if unusual. */
data class GroupLink(val url: String, val origin: String, val hasCode: Boolean) {
    /** What we show people when asking whether to trust the link. */
    val host: String get() = origin.substringAfter("://")
}

enum class LinkProblem { EMPTY, NOT_A_LINK, NOT_HTTPS, NO_CODE }

sealed interface LinkResult {
    data class Ok(val link: GroupLink) : LinkResult
    data class Bad(val problem: LinkProblem) : LinkResult
}

/** [allowLocalHttp] lets debug builds talk to a server on the development computer. */
class Links(private val allowLocalHttp: Boolean) {

    /** Reads what someone pasted, which may be a whole chat message with the link somewhere in it. */
    fun fromPaste(text: String): LinkResult {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return LinkResult.Bad(LinkProblem.EMPTY)

        val url = when {
            trimmed.startsWith(DEEP_LINK_PREFIX, ignoreCase = true) ->
                deepLinkTarget(trimmed) ?: return LinkResult.Bad(LinkProblem.NOT_A_LINK)
            else -> WEB_LINK.find(trimmed)?.value?.trimEnd(*TRAILING_PUNCTUATION)
                ?: trimmed.takeIf { BARE_HOST.matches(it) }?.let { "https://$it" }
                ?: return LinkResult.Bad(LinkProblem.NOT_A_LINK)
        }
        val result = parse(url)
        return if (result is LinkResult.Ok && !result.link.hasCode) LinkResult.Bad(LinkProblem.NO_CODE) else result
    }

    /** Reads stepoff://open?u=<encoded link>. */
    fun fromDeepLink(uri: String): GroupLink? =
        deepLinkTarget(uri)?.let { (parse(it) as? LinkResult.Ok)?.link }

    /** The normalised origin of [url], or null if this app would never load it. */
    fun originOf(url: String?): String? = url?.let { (parse(it) as? LinkResult.Ok)?.link?.origin }

    private fun parse(url: String): LinkResult {
        val notALink = LinkResult.Bad(LinkProblem.NOT_A_LINK)
        val uri = try {
            URI(url)
        } catch (e: URISyntaxException) {
            return notALink
        }
        val scheme = uri.scheme?.lowercase() ?: return notALink
        val host = uri.host?.lowercase() ?: return notALink
        // https://group.example@evil.example really goes to evil.example.
        if (uri.rawUserInfo != null || uri.port > 65535) return notALink
        when (scheme) {
            "https" -> Unit
            "http" -> if (!allowLocalHttp || host !in LOCAL_HOSTS) return LinkResult.Bad(LinkProblem.NOT_HTTPS)
            else -> return notALink
        }

        val defaultPort = if (scheme == "https") 443 else 80
        val port = if (uri.port == -1 || uri.port == defaultPort) "" else ":${uri.port}"
        val origin = "$scheme://$host$port"
        // Rebuilt from the parsed parts, so the WebView can't understand the link differently than we did.
        val rebuilt = buildString {
            append(origin).append(uri.rawPath.orEmpty().ifEmpty { "/" })
            uri.rawQuery?.let { append('?').append(it) }
            uri.rawFragment?.let { append('#').append(it) }
        }
        return LinkResult.Ok(GroupLink(rebuilt, origin, CODE.containsMatchIn(uri.rawFragment.orEmpty())))
    }

    private fun deepLinkTarget(uri: String): String? {
        val query = uri.substringBefore('#').substringAfter('?', "")
        val encoded = query.split('&').firstOrNull { it.startsWith("u=") }?.removePrefix("u=") ?: return null
        return try {
            // URLDecoder turns "+" into a space, which is only right for form data.
            URLDecoder.decode(encoded.replace("+", "%2B"), "UTF-8")
        } catch (e: IllegalArgumentException) {
            null
        }
    }

    companion object {
        const val DEEP_LINK_PREFIX = "stepoff:"
        private val WEB_LINK = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)
        private val BARE_HOST = Regex("""[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/#]\S*)?""", RegexOption.IGNORE_CASE)
        private val CODE = Regex("""(^|&)(join|me)=[^&]+""")
        private val LOCAL_HOSTS = setOf("localhost", "127.0.0.1", "10.0.2.2")
        private val TRAILING_PUNCTUATION = charArrayOf('.', ',', ';', '!', ')', '>', '"', '\'', '”', '’')

        /** Loading [target] over [current] would only move the hash, so nothing would be fetched. */
        fun differsOnlyInHash(current: String?, target: String): Boolean =
            '#' in target && current?.substringBefore('#') == target.substringBefore('#')

        /** What to load after a failure. WebView reports failed addresses without their hash. */
        fun retryTarget(requested: String, failed: String): String =
            if (requested.substringBefore('#') == failed.substringBefore('#')) requested else failed
    }
}
