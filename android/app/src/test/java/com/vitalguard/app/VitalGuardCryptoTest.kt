package com.vitalguard.app

import com.vitalguard.app.core.MiniJson
import com.vitalguard.app.core.VaultSchemas
import com.vitalguard.app.core.VitalGuardCrypto
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.nio.charset.StandardCharsets

/**
 * Offline-executable JUnit 4 suite verifying VitalGuardCrypto against ALL 3 golden vectors,
 * RFC 2898 pure-Kotlin UTF-8 fallback, ALL 7 negative tamper cases, and empty plaintext round-trip.
 * Uses MiniJson so tests run offline via Gradle 8.8's bundled K2JVMCompiler + JUnit 4 with zero extra JARs.
 */
class VitalGuardCryptoTest {

    @Suppress("UNCHECKED_CAST")
    private fun loadTestVectors(): Map<String, Any?> {
        val stream = javaClass.getResourceAsStream("/test-vectors.json")
        val text = if (stream != null) {
            stream.bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
        } else {
            val file = listOf(
                File("app/src/test/resources/test-vectors.json"),
                File("src/test/resources/test-vectors.json"),
                File("android/app/src/test/resources/test-vectors.json")
            ).first { it.exists() }
            file.readText(StandardCharsets.UTF_8)
        }
        return MiniJson.parseObject(text)
    }

    @Test
    @Suppress("UNCHECKED_CAST")
    fun goldenVectors_matchByteForByte_keyCiphertextTagAndDecrypt() {
        val root = loadTestVectors()
        assertEquals(VaultSchemas.KDF_ID, root["kdf"])
        val vectors = root["vectors"] as List<Map<String, Any?>>
        assertEquals(3, vectors.size)

        for (vec in vectors) {
            val id = vec["id"] as String
            val passphrase = vec["passphrase"] as String
            val uid = vec["uid"] as String
            val docKey = vec["docKey"] as String
            val iter = (vec["iter"] as Number).toInt()
            val salt = VitalGuardCrypto.hexToBytes(vec["saltHex"] as String)
            val expectedKeyHex = vec["derivedKeyHex"] as String
            val iv = VitalGuardCrypto.hexToBytes(vec["ivHex"] as String)
            val plaintext = vec["plaintext"] as String
            val expectedCtB64 = vec["ciphertextB64"] as String
            val expectedByteLen = (vec["ciphertextByteLen"] as Number).toInt()
            val expectedTagHex = vec["tagHex"] as String

            assertEquals("$id saltB64", vec["saltB64"], VitalGuardCrypto.encodeBase64(salt))
            assertEquals("$id ivB64", vec["ivB64"], VitalGuardCrypto.encodeBase64(iv))
            assertEquals("$id aad", vec["aad"], VitalGuardCrypto.buildAadString(uid, docKey))

            val derivedKey = VitalGuardCrypto.deriveKey(passphrase, salt, iter)
            assertEquals("$id derivedKeyHex", expectedKeyHex, VitalGuardCrypto.bytesToHex(derivedKey))

            val aad = VitalGuardCrypto.buildAad(uid, docKey)
            val enc = VitalGuardCrypto.encryptBytes(
                key = derivedKey,
                plaintext = plaintext.toByteArray(StandardCharsets.UTF_8),
                aad = aad,
                iv = iv
            )
            assertEquals("$id byteLen", expectedByteLen, enc.ciphertextWithTag.size)
            assertEquals("$id ciphertextB64", expectedCtB64, enc.ciphertextB64)

            val actualTag = enc.ciphertextWithTag.copyOfRange(
                enc.ciphertextWithTag.size - 16,
                enc.ciphertextWithTag.size
            )
            assertEquals("$id tagHex", expectedTagHex, VitalGuardCrypto.bytesToHex(actualTag))

            val decrypted = VitalGuardCrypto.decryptBytes(
                key = derivedKey,
                iv = iv,
                ciphertextWithTag = VitalGuardCrypto.decodeBase64Strict(expectedCtB64),
                aad = aad
            )
            assertEquals("$id decrypt", plaintext, String(decrypted, StandardCharsets.UTF_8))
        }
    }

    @Test
    @Suppress("UNCHECKED_CAST")
    fun rfc2898Fallback_matchesSecretKeyFactory_onUnicodeAndAscii() {
        val root = loadTestVectors()
        val vectors = root["vectors"] as List<Map<String, Any?>>
        for (vec in vectors) {
            val id = vec["id"] as String
            val passphrase = vec["passphrase"] as String
            val salt = VitalGuardCrypto.hexToBytes(vec["saltHex"] as String)
            val iter = (vec["iter"] as Number).toInt()
            val expectedKey = VitalGuardCrypto.hexToBytes(vec["derivedKeyHex"] as String)

            val jceKey = VitalGuardCrypto.deriveKey(passphrase, salt, iter, useRfc2898Fallback = false)
            val fallbackKey = VitalGuardCrypto.deriveKey(passphrase, salt, iter, useRfc2898Fallback = true)

            assertArrayEquals("$id jce vs expected", expectedKey, jceKey)
            assertArrayEquals("$id fallback vs jce", jceKey, fallbackKey)
        }
        // Edge case: empty passphrase UTF-8 handling
        val salt = VitalGuardCrypto.hexToBytes("000102030405060708090a0b0c0d0e0f")
        val emptyJce = VitalGuardCrypto.deriveKey("", salt, 100_000, useRfc2898Fallback = false)
        val emptyFallback = VitalGuardCrypto.deriveKey("", salt, 100_000, useRfc2898Fallback = true)
        assertArrayEquals("empty passphrase fallback vs jce", emptyJce, emptyFallback)
    }

    @Test
    @Suppress("UNCHECKED_CAST")
    fun negativeTamperCases_all7Rejected() {
        val root = loadTestVectors()
        val vectorsById = (root["vectors"] as List<Map<String, Any?>>)
            .associateBy { it["id"] as String }
        val negatives = root["negativeCases"] as List<Map<String, Any?>>
        assertEquals(7, negatives.size)

        for (neg in negatives) {
            val negId = neg["id"] as String
            val base = vectorsById[neg["baseVectorId"] as String]!!
            val mutation = neg["mutation"] as String
            val expectedErr = neg["expectedError"] as String

            var passphrase = base["passphrase"] as String
            var uid = base["uid"] as String
            var docKey = base["docKey"] as String
            val iter = (base["iter"] as Number).toInt()
            val salt = VitalGuardCrypto.decodeBase64Strict(base["saltB64"] as String)
            val iv = VitalGuardCrypto.decodeBase64Strict(base["ivB64"] as String).copyOf()
            var ctB64 = base["ciphertextB64"] as String

            when (mutation) {
                "flip_ciphertext_byte" -> {
                    val ct = VitalGuardCrypto.decodeBase64Strict(ctB64)
                    val rawIdx = (neg["byteIndex"] as Number).toInt()
                    val idx = if (rawIdx < 0) ct.size + rawIdx else rawIdx
                    val mask = (neg["xorMask"] as Number).toInt()
                    ct[idx] = (ct[idx].toInt() xor mask).toByte()
                    ctB64 = VitalGuardCrypto.encodeBase64(ct)
                }
                "flip_iv_byte" -> {
                    val idx = (neg["byteIndex"] as Number).toInt()
                    val mask = (neg["xorMask"] as Number).toInt()
                    iv[idx] = (iv[idx].toInt() xor mask).toByte()
                }
                "override_doc_key" -> docKey = neg["overrideDocKey"] as String
                "override_uid" -> uid = neg["overrideUid"] as String
                "override_passphrase" -> passphrase = neg["overridePassphrase"] as String
                "insert_newline_in_ciphertext_b64" -> {
                    ctB64 = ctB64.substring(0, 12) + "\n" + ctB64.substring(12)
                }
                else -> fail("Unknown negative mutation: $mutation")
            }

            try {
                val ct = VitalGuardCrypto.decodeBase64Strict(ctB64)
                val key = VitalGuardCrypto.deriveKey(passphrase, salt, iter)
                val aad = VitalGuardCrypto.buildAad(uid, docKey)
                VitalGuardCrypto.decryptBytes(key, iv, ct, aad)
                fail("Expected $negId to throw $expectedErr, but decryption succeeded.")
            } catch (e: VitalGuardCrypto.CryptoException) {
                assertEquals("$negId error code", expectedErr, e.code)
            }
        }
    }

    @Test
    fun emptyPlaintext_roundTripsAs16ByteTagAnd24Base64Chars() {
        val key = VitalGuardCrypto.randomBytes(32)
        val aad = VitalGuardCrypto.buildAad("uid_test_empty", "state_current")
        val enc = VitalGuardCrypto.encryptBytes(key, ByteArray(0), aad)
        assertEquals(16, enc.ciphertextWithTag.size)
        assertEquals(24, enc.ciphertextB64.length)
        val dec = VitalGuardCrypto.decryptBytes(key, enc.iv, enc.ciphertextWithTag, aad)
        assertEquals(0, dec.size)
    }

    @Test
    fun profileVaultAndPresenceEnvelopes_roundTripAndZeroBytes() {
        val uid = VitalGuardCrypto.generateLocalUid()
        assertTrue(uid.startsWith("local_"))
        val created = VitalGuardCrypto.createProfileEnvelope("strong-pass-₹0", uid, iter = 100_000)
        assertTrue(VaultSchemas.validateProfileDoc(created.envelope).valid)

        val verified = VitalGuardCrypto.verifyPassphrase("strong-pass-₹0", uid, created.envelope)
        assertNotNull(verified)
        assertArrayEquals(created.key, verified)
        assertNull(VitalGuardCrypto.verifyPassphrase("wrong-pass-₹0", uid, created.envelope))
        assertNull(VitalGuardCrypto.verifyPassphrase("strong-pass-₹0 ", uid, created.envelope)) // no trim!

        val docEnv = VitalGuardCrypto.encryptVaultDoc(
            key = verified!!,
            uid = uid,
            docKey = "state_current",
            plaintextJson = """{"waterMl":500}""",
            saltB64 = created.envelope.saltB64,
            iter = created.envelope.iter,
            revision = 1L
        )
        assertEquals(8, docEnv.toClientMap().size)
        assertEquals("""{"waterMl":500}""", VitalGuardCrypto.decryptVaultDoc(verified, uid, "state_current", docEnv))

        val presenceEnv = VitalGuardCrypto.encryptPresenceStatus(
            key = verified,
            uid = uid,
            deviceId = "android_test01",
            isActive = true,
            statusJson = """{"schemaVersion":1,"activeAnchor":"daytime_focus"}"""
        )
        assertEquals(5, presenceEnv.toClientMap().size)
        assertEquals(
            """{"schemaVersion":1,"activeAnchor":"daytime_focus"}""",
            VitalGuardCrypto.decryptPresenceStatus(verified, uid, "android_test01", presenceEnv)
        )

        VitalGuardCrypto.zeroBytes(verified)
        assertTrue(verified.all { it == 0.toByte() })

        // URL-safe Base64 and whitespace must fail strict decode
        try {
            VitalGuardCrypto.decodeBase64Strict("ab-cdefghijk")
            fail("Expected invalid_base64 for URL-safe chars")
        } catch (e: VitalGuardCrypto.CryptoException) {
            assertEquals("invalid_base64", e.code)
        }
        assertFalse(VaultSchemas.isValidStandardBase64("AAEC\nAwQF", 4, 64))
    }
}
