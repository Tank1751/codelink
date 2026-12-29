package app.stepoff

import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class UploaderTest {
    /** Answers one request with [response] and returns what was asked along with the result. */
    private fun pushTo(response: String): Pair<PushResult, String> {
        var request = ""
        val result = ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            val answering = thread {
                server.accept().use { socket ->
                    val input = socket.getInputStream()
                    val received = StringBuilder()
                    while (!received.endsWith("{\"days\":[]}")) received.append(input.read().toChar())
                    request = received.toString()
                    socket.getOutputStream().write(response.toByteArray())
                }
            }
            Uploader.push("http://127.0.0.1:${server.localPort}", "code-1", "{\"days\":[]}").also { answering.join() }
        }
        return result to request
    }

    private fun http(status: String, body: String, extra: String = "") =
        "HTTP/1.1 $status\r\nContent-Length: ${body.length}\r\nConnection: close\r\n$extra\r\n$body"

    @Test
    fun sendsTheCodeAndReadsTheAnswer() {
        val (result, request) = pushTo(http("200 OK", """{"ok":true,"saved":3}"""))
        assertEquals(PushResult.Saved(3), result)
        assertTrue(request.startsWith("POST /api/push HTTP/1.1\r\n"))
        assertTrue(request.contains("Authorization: Bearer code-1\r\n"))
        assertTrue(request.contains("Content-Type: application/json; charset=utf-8\r\n"))
    }

    @Test
    fun noticesAnInvalidCode() {
        assertEquals(PushResult.CodeInvalid, pushTo(http("401 Unauthorized", "{}")).first)
    }

    @Test
    fun neverFollowsRedirects() {
        val elsewhere = http("307 Temporary Redirect", "", "Location: http://127.0.0.1:1/\r\n")
        assertEquals(PushResult.Refused(Messages.refused(307)), pushTo(elsewhere).first)
    }

    @Test
    fun triesAgainLaterWhenTheServerCannotBeReached() {
        val port = ServerSocket(0).use { it.localPort }
        assertEquals(PushResult.TryLater(Messages.NO_CONNECTION), Uploader.push("http://127.0.0.1:$port", "c", "{}"))
    }

    @Test
    fun sortsAnswersIntoRetryAndGiveUp() {
        assertEquals(PushResult.TryLater(Messages.SERVER_TROUBLE), Uploader.interpret(500, ""))
        assertEquals(PushResult.TryLater(Messages.SERVER_TROUBLE), Uploader.interpret(503, ""))
        assertEquals(PushResult.TryLater(Messages.SERVER_TROUBLE), Uploader.interpret(429, ""))
        assertEquals(PushResult.TryLater(Messages.ODD_ANSWER), Uploader.interpret(200, "<html>"))
        assertEquals(PushResult.TryLater(Messages.ODD_ANSWER), Uploader.interpret(200, """{"ok":false}"""))
        assertEquals(PushResult.Refused(Messages.refused(400)), Uploader.interpret(400, ""))
        assertEquals(PushResult.Saved(0), Uploader.interpret(200, """{"ok":true}"""))
    }
}
