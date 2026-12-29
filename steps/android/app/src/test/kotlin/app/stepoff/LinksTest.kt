package app.stepoff

import java.net.URLEncoder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LinksTest {
    private val links = Links(allowLocalHttp = false)
    private val debugLinks = Links(allowLocalHttp = true)

    private fun pasted(text: String) = (links.fromPaste(text) as LinkResult.Ok).link
    private fun problem(text: String) = (links.fromPaste(text) as LinkResult.Bad).problem
    private fun deep(target: String) = "stepoff://open?u=" + URLEncoder.encode(target, "UTF-8")

    @Test
    fun readsInviteAndPersonalLinks() {
        val invite = pasted("  https://stepoff.example.workers.dev/#join=AbC123 \n")
        assertEquals("https://stepoff.example.workers.dev/#join=AbC123", invite.url)
        assertEquals("https://stepoff.example.workers.dev", invite.origin)
        assertEquals("stepoff.example.workers.dev", invite.host)
        assertTrue(pasted("https://steps.example/#me=tok_en-1").hasCode)
    }

    @Test
    fun findsTheLinkInsideAMessage() {
        val url = "https://steps.example/#join=ABC"
        assertEquals(url, pasted("Join my group: $url. See you there!").url)
        assertEquals(url, pasted("(see $url)").url)
        assertEquals(url, pasted("steps.example/#join=ABC").url)
        assertEquals(url, pasted(deep(url)).url)
    }

    @Test
    fun normalisesTheOrigin() {
        assertEquals("https://steps.example", links.originOf("HTTPS://Steps.Example:443/x?y=1#z"))
        assertEquals("https://steps.example:8443", links.originOf("https://steps.example:8443"))
        assertEquals("https://steps.example/#join=A", pasted("https://steps.example#join=A").url)
    }

    @Test
    fun explainsBadLinks() {
        assertEquals(LinkProblem.EMPTY, problem("  \n"))
        assertEquals(LinkProblem.NOT_A_LINK, problem("hello there"))
        assertEquals(LinkProblem.NOT_A_LINK, problem("ABC123"))
        assertEquals(LinkProblem.NOT_A_LINK, problem("https://"))
        assertEquals(LinkProblem.NOT_A_LINK, problem("stepoff://open"))
        assertEquals(LinkProblem.NOT_HTTPS, problem("http://steps.example/#join=A"))
        assertEquals(LinkProblem.NO_CODE, problem("https://steps.example/"))
        assertEquals(LinkProblem.NO_CODE, problem("https://steps.example/#join="))
    }

    @Test
    fun refusesTrickyAddresses() {
        assertEquals(LinkProblem.NOT_A_LINK, problem("https://steps.example@evil.example/#join=A"))
        assertNull(links.originOf("https://evil.example\\@steps.example/"))
        assertNull(links.originOf("https://steps.example:99999/"))
        assertNull(links.originOf("javascript:alert(1)"))
        assertNull(links.originOf("file:///etc/hosts"))
        assertNull(links.originOf("about:blank"))
        assertNull(links.originOf(null))
    }

    @Test
    fun readsDeepLinks() {
        val url = "https://steps.example/#me=a+b/c=&x"
        assertEquals(url, links.fromDeepLink(deep(url))?.url)
        assertEquals(url, links.fromDeepLink("stepoff://open?x=1&u=https%3A%2F%2Fsteps.example%2F%23me%3Da+b%2Fc%3D%26x")?.url)
        assertFalse(links.fromDeepLink(deep("https://steps.example/"))!!.hasCode)
        assertNull(links.fromDeepLink("stepoff://open"))
        assertNull(links.fromDeepLink("stepoff://open?u=%zz"))
        assertNull(links.fromDeepLink(deep("http://steps.example/#join=A")))
        assertNull(links.fromDeepLink(deep("javascript:alert(1)")))
    }

    @Test
    fun allowsPlainHttpOnlyToThisComputerInDebugBuilds() {
        assertEquals("http://10.0.2.2:8787", debugLinks.originOf("http://10.0.2.2:8787/#join=A"))
        assertEquals("http://localhost", debugLinks.originOf("http://localhost:80/"))
        assertNull(debugLinks.originOf("http://steps.example/"))
        assertNull(links.originOf("http://localhost/"))
    }

    @Test
    fun knowsWhenOnlyTheHashChanges() {
        assertTrue(Links.differsOnlyInHash("https://a.example/", "https://a.example/#join=A"))
        assertTrue(Links.differsOnlyInHash("https://a.example/#x", "https://a.example/#x"))
        assertFalse(Links.differsOnlyInHash("https://a.example/#x", "https://a.example/"))
        assertFalse(Links.differsOnlyInHash("https://a.example/b", "https://a.example/#x"))
        assertFalse(Links.differsOnlyInHash(null, "https://a.example/#x"))
    }

    @Test
    fun retriesWithTheHashThatTheErrorLost() {
        val asked = "https://a.example/#join=A"
        assertEquals(asked, Links.retryTarget(asked, "https://a.example/"))
        assertEquals("https://a.example/other", Links.retryTarget(asked, "https://a.example/other"))
    }
}
