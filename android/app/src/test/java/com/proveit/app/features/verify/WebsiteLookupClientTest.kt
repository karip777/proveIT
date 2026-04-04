package com.proveit.app.features.verify

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WebsiteLookupClientTest {
    @Test
    fun `extracts verification id from relative verify redirect`() {
        assertEquals(
            "1d7cfb24-b488-4b65-ab59-95b955f04f0a",
            extractVerificationIdFromLookupLocation("/verify/1d7cfb24-b488-4b65-ab59-95b955f04f0a")
        )
    }

    @Test
    fun `extracts verification id from absolute verify redirect`() {
        assertEquals(
            "1d7cfb24-b488-4b65-ab59-95b955f04f0a",
            extractVerificationIdFromLookupLocation(
                "https://proveit-app.com/verify/1d7cfb24-b488-4b65-ab59-95b955f04f0a?foo=bar"
            )
        )
    }

    @Test
    fun `returns null when redirect does not contain verification id`() {
        assertNull(extractVerificationIdFromLookupLocation("/lookup?q=missing"))
    }
}
