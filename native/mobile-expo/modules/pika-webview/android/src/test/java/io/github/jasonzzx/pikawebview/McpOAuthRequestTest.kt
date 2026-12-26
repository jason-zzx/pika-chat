package io.github.jasonzzx.pikawebview

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class McpOAuthRequestTest {
    private val requestId = "r".repeat(42) + "_"
    private val ticket = "t".repeat(42) + "-"
    private val url = "https://authorize.example/consent?state=opaque&redirect_uri=https%3A%2F%2Fsite.example"
    private val callback = "io.github.jasonzzx.pikachat://mcp/oauth/return?ticket=$ticket&requestId=$requestId"

    @Test
    fun opensOnlyHttpPagesWithAValidRequestId() {
        assertEquals(url, McpOAuthRequest.parse(url, requestId)?.authorizationUrl)
        assertNotNull(McpOAuthRequest.parse("http://127.0.0.1:31000/authorize", requestId))
        for (invalid in listOf(null, "", "intent://host/", "javascript:alert(1)", "file:///tmp/test", "http:page",
            "https://user@host/", "https://site/#fragment", "https://site/\n")) {
            assertNull(McpOAuthRequest.parse(invalid, requestId))
        }
        for (id in listOf(null, "r", requestId + "r", "!".repeat(43))) assertNull(McpOAuthRequest.parse(url, id))
    }

    @Test
    fun acceptsOnlyTheFixedAppReturnForThisRequest() {
        val request = checkNotNull(McpOAuthRequest.parse(url, requestId))
        assertEquals(ticket, request.ticket(callback))
        for (invalid in listOf(
            callback.replace("pikachat:", "other:"), callback.replace("//mcp", "//elsewhere"),
            callback.replace("//mcp", "//user@mcp"), callback.replace("//mcp", "//mcp:80"),
            callback.replace("/return", "/return/"), callback.replace("/oauth", "/%6fauth"),
            callback.replace(requestId, "x".repeat(43)), callback.replace(ticket, "short"),
            "$callback&ticket=$ticket", "$callback&requestId=$requestId", "$callback#fragment", "$callback&next=https://site/",
        )) assertNull(request.ticket(invalid))
    }
}
