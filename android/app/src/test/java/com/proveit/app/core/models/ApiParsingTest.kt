package com.proveit.app.core.models

import com.google.gson.GsonBuilder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiParsingTest {
    private val gson = GsonBuilder()
        .setDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'")
        .create()

    @Test
    fun `parses users me response envelope`() {
        val payload = """
            {
              "user": {
                "id": "user-1",
                "email": "user@example.com",
                "username": "test_user",
                "display_name": "Test User",
                "avatar_url": null,
                "is_anonymous": false,
                "attribution_default": false,
                "created_at": "2026-04-01T00:00:00.000Z",
                "updated_at": "2026-04-01T00:00:00.000Z"
              },
              "stats": {
                "total_captures": 7,
                "verified_captures": 6,
                "quota": {
                  "window_days": 7,
                  "max_video_duration_seconds": 30,
                  "photos": {
                    "limit": 50,
                    "used": 3,
                    "remaining": 47,
                    "next_reset_at": "2026-04-11T12:00:00.000Z"
                  },
                  "videos": {
                    "limit": 20,
                    "used": 1,
                    "remaining": 19,
                    "next_reset_at": null
                  }
                }
              }
            }
        """.trimIndent()

        val parsed = gson.fromJson(payload, UserProfileResponse::class.java)

        assertEquals("user-1", parsed.user.id)
        assertEquals("test_user", parsed.user.username)
        assertEquals(7, parsed.stats.totalCaptures)
        assertEquals(6, parsed.stats.verifiedCaptures)
        assertEquals(47, parsed.stats.quota?.photos?.remaining)
        assertEquals(30, parsed.stats.quota?.maxVideoDurationSeconds)
    }

    @Test
    fun `parses upload response checks array and trust metadata`() {
        val payload = """
            {
              "capture": {
                "id": "cap-1",
                "user_id": "user-1",
                "file_url": "https://cdn.example.com/test.jpg",
                "file_hash": "abc123",
                "file_size": 1234,
                "mime_type": "image/jpeg",
                "captured_at": "2026-04-01T00:00:00.000Z",
                "uploaded_at": "2026-04-01T00:00:00.000Z",
                "verified": true,
                "verification_status": "verified",
                "latitude": null,
                "longitude": null,
                "device_id": "device-1",
                "device_name": "Pixel",
                "trust": {
                  "level": "browser_hash_only",
                  "label": "Browser Upload (Hash-Only)",
                  "description": "Uploaded via browser with hash verification, but without native device signing or attestation.",
                  "equivalent_to_native": false
                }
              },
              "verification_result": {
                "passed": true,
                "checks": [
                  { "name": "hash_integrity", "passed": true },
                  { "name": "device_signature", "passed": false }
                ]
              },
              "trust": {
                "level": "browser_hash_only",
                "label": "Browser Upload (Hash-Only)",
                "description": "Uploaded via browser with hash verification, but without native device signing or attestation.",
                "equivalent_to_native": false
              },
              "c2pa": {
                "enabled": false,
                "warning": "C2PA credential embedding failed; capture is verified but lacks portable provenance"
              }
            }
        """.trimIndent()

        val parsed = gson.fromJson(payload, CaptureUploadResponse::class.java)

        assertEquals("cap-1", parsed.capture.id)
        assertEquals(2, parsed.verificationResult.checks.size)
        assertEquals("hash_integrity", parsed.verificationResult.checks[0].name)
        assertEquals("browser_hash_only", parsed.trust?.level)
        assertFalse(parsed.trust?.equivalentToNative ?: true)
        assertTrue(parsed.c2pa?.warning?.contains("portable provenance") == true)
    }
}
