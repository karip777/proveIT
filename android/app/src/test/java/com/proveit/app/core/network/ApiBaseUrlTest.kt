package com.proveit.app.core.network

import org.junit.Assert.assertEquals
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
            "https://api.proveit.app/api/v1/",
            normalizeApiBaseUrl("https://api.proveit.app/api/v1/")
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
            "https://api.proveit.app",
            deriveAppBaseUrl("https://api.proveit.app/api/v1/")
        )
    }

    @Test
    fun `normalizes app url by trimming trailing slash`() {
        assertEquals(
            "https://proveit-app.com",
            normalizeAppBaseUrl("https://proveit-app.com/")
        )
    }
}
