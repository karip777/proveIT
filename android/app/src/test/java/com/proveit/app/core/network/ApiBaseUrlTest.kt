package com.proveit.app.core.network

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiBaseUrlTest {
    @Test
    fun `appends trailing slash when missing`() {
        assertEquals(
            "http://10.0.2.2:3000/api/v1/",
            normalizeApiBaseUrl("http://10.0.2.2:3000/api/v1")
        )
    }

    @Test
    fun `keeps trailing slash when already present`() {
        assertEquals(
            "https://proveit-app.com/api/v1/",
            normalizeApiBaseUrl("https://proveit-app.com/api/v1/")
        )
    }

    @Test
    fun `derives localhost app url from emulator api url`() {
        assertEquals(
            "http://localhost:3000",
            deriveAppBaseUrl("http://10.0.2.2:3000/api/v1/")
        )
    }

    @Test
    fun `derives production app url from production api url`() {
        assertEquals(
            "https://proveit-app.com",
            deriveAppBaseUrl("https://proveit-app.com/api/v1/")
        )
    }

    @Test
    fun `normalizes app url by trimming trailing slash`() {
        assertEquals(
            "https://proveit-app.com",
            normalizeAppBaseUrl("https://proveit-app.com/")
        )
    }

    @Test
    fun `detects cloudflare quick tunnel api urls`() {
        assertTrue(isQuickTunnelApiBaseUrl("https://example-name.trycloudflare.com/api/v1/"))
        assertFalse(isQuickTunnelApiBaseUrl("https://proveit-app.com/api/v1/"))
    }

    @Test
    fun `returns production fallback only for cloudflare quick tunnels`() {
        assertEquals(
            productionApiBaseUrl,
            fallbackApiBaseUrlOrNull("https://example-name.trycloudflare.com/api/v1/")?.toString()
        )
        assertNotNull(fallbackApiBaseUrlOrNull("https://example-name.trycloudflare.com/api/v1/"))
        assertNull(fallbackApiBaseUrlOrNull("https://proveit-app.com/api/v1/"))
    }

    @Test
    fun `returns production app fallback only for cloudflare quick tunnels`() {
        assertEquals(
            "$productionAppBaseUrl/",
            fallbackAppBaseUrlOrNull("https://example-name.trycloudflare.com")?.toString()
        )
        assertNotNull(fallbackAppBaseUrlOrNull("https://example-name.trycloudflare.com"))
        assertNull(fallbackAppBaseUrlOrNull("https://proveit-app.com"))
    }

    @Test
    fun `derives health endpoint from api base url`() {
        assertEquals(
            "https://example-name.trycloudflare.com/health",
            deriveHealthUrl("https://example-name.trycloudflare.com/api/v1/")?.toString()
        )
    }
}
