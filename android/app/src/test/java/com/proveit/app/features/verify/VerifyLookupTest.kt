package com.proveit.app.features.verify

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VerifyLookupTest {
    @Test
    fun `builds lookup url with encoded query`() {
        val url = buildVerifyLookupUrl(
            appBaseUrl = "https://proveit-app.com/",
            rawQuery = "room tooled macro"
        )

        assertEquals(
            "https://proveit-app.com/lookup?q=room%20tooled%20macro",
            url
        )
    }

    @Test
    fun `trims query before building lookup url`() {
        val url = buildVerifyLookupUrl(
            appBaseUrl = "https://proveit-app.com",
            rawQuery = "  room-tooled-macro  "
        )

        assertEquals(
            "https://proveit-app.com/lookup?q=room-tooled-macro",
            url
        )
    }

    @Test
    fun `returns null for blank query`() {
        assertNull(
            buildVerifyLookupUrl(
                appBaseUrl = "https://proveit-app.com",
                rawQuery = "   "
            )
        )
    }
}
