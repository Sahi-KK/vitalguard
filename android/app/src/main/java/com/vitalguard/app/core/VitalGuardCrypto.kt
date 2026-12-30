package com.vitalguard.app.core

import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import java.util.Arrays
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * VitalGuard Zero-Snooping E2EE Crypto Core.
 * Pure Kotlin/JVM (zero android.* / androidx.* imports). Compatible with Kotlin 1.9.22 & 2.0.21.
 *
 * Strictly implements shared/E2EE_SPEC.md v1:
 *  - KDF: PBKDF2-HMAC-SHA256 (serialized as "PBKDF2-SHA256"), default 210000 iter (range 100000..600000)
 *  - AEAD: AES-256-GCM, 12-byte random IV per write, 128-bit tag appended (ciphertext || tag16)
 *  - AAD: UTF-8 bytes of "vitalguard:v1:<uid>:<docKey>"
 *  - Base64: RFC 4648 standard padded, zero whitespace/newlines
 */
object VitalGuardCrypto {
    const val SCHEMA_VERSION: Int = 1
    const val KDF_ID: String = "PBKDF2-SHA256"
    const val DEFAULT_ITER: Int = 210_000
    const val MIN_ITER: Int = 100_000
    const val MAX_ITER: Int = 600_000
    const val SALT_BYTES: Int = 16
    const val IV_BYTES: Int = 12
    const val KEY_BITS: Int = 256
    const val KEY_BYTES: Int = 32
    const val TAG_BITS: Int = 128
    const val TAG_BYTES: Int = 16
    const val VERIFIER_DOC_KEY: String = "meta/profile:verifier"
    const val VERIFIER_PLAINTEXT: String = "vitalguard:verify:v1"

    private val SECURE_RANDOM = SecureRandom()
    private val STRICT_STD_B64_REGEX = Regex("^[A-Za-z0-9+/]+={0,2}$")
    private val HEX_CHARS = "0123456789abcdef".toCharArray()

    class CryptoException(val code: String, message: String, cause: Throwable? = null) :
        RuntimeException(message, cause)

    fun zeroBytes(bytes: ByteArray?) {
        if (bytes != null) {
            Arrays.fill(bytes, 0.toByte())
        }
    }

    fun randomBytes(length: Int): ByteArray {
        require(length > 0) { "randomBytes length must be positive." }
        val buf = ByteArray(length)
        SECURE_RANDOM.nextBytes(buf)
        return buf
    }

    fun bytesToHex(bytes: ByteArray): String {
        val out = CharArray(bytes.size * 2)
        for (i in bytes.indices) {
            val v = bytes[i].toInt() and 0xFF
            out[i * 2] = HEX_CHARS[v ushr 4]
            out[i * 2 + 1] = HEX_CHARS[v and 0x0F]
        }
        return String(out)
    }

    fun hexToBytes(hex: String): ByteArray {
        val clean = hex.trim()
        require(clean.length % 2 == 0) { "Hex string must have even length." }
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            val hi = clean[i * 2].digitToIntOrNull(16)
                ?: throw IllegalArgumentException("Invalid hex character at ${i * 2}.")
            val lo = clean[i * 2 + 1].digitToIntOrNull(16)
                ?: throw IllegalArgumentException("Invalid hex character at ${i * 2 + 1}.")
            out[i] = ((hi shl 4) or lo).toByte()
        }
        return out
    }

    fun generateLocalUid(): String = "local_" + bytesToHex(randomBytes(12))

    /**
     * Emits canonical RFC 4648 standard Base64 with '=' padding and zero line breaks/whitespace.
     */
    fun encodeBase64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

    /**
     * Strictly decodes canonical RFC 4648 standard Base64 (rejects whitespace, newlines,
     * URL-safe '-'/'_', missing padding, and malformed lengths).
     */
    fun decodeBase64Strict(b64: String, allowEmpty: Boolean = false): ByteArray {
        if (b64.isEmpty()) {
            if (allowEmpty) return ByteArray(0)
            throw CryptoException("invalid_base64", "Base64 value must not be empty.")
        }
        if (b64.length % 4 != 0 || !STRICT_STD_B64_REGEX.matches(b64)) {
            throw CryptoException(
                "invalid_base64",
                "Base64 must be standard padded RFC 4648 ASCII with zero whitespace."
            )
        }
        val eqIdx = b64.indexOf('=')
        if (eqIdx != -1) {
            val padCount = b64.length - eqIdx
            if (padCount > 2) {
                throw CryptoException("invalid_base64", "Invalid Base64 padding.")
            }
            for (i in eqIdx until b64.length) {
                if (b64[i] != '=') {
                    throw CryptoException("invalid_base64", "Unexpected character inside Base64 padding.")
                }
            }
        }
        return try {
            val decoded = Base64.getDecoder().decode(b64)
            // Verify canonical encoding (rejects non-zero trailing pad bits).
            if (encodeBase64(decoded) != b64) {
                throw CryptoException("invalid_base64", "Non-canonical Base64 encoding.")
            }
            decoded
        } catch (e: CryptoException) {
            throw e
        } catch (e: IllegalArgumentException) {
            throw CryptoException("invalid_base64", "Malformed Base64 input.", e)
        }
    }

    /**
     * Builds canonical AAD UTF-8 bytes: "vitalguard:v1:<uid>:<docKey>".
     */
    fun buildAadString(uid: String, docKey: String): String {
        if (uid.isEmpty() || uid.contains(':') || uid.any { it.isWhitespace() }) {
            throw CryptoException("invalid_aad", "uid must be non-empty without colons or whitespace.")
        }
        if (docKey.isEmpty() || docKey.any { it.isWhitespace() }) {
            throw CryptoException("invalid_aad", "docKey must be non-empty without whitespace.")
        }
        val validDocKey = docKey == VERIFIER_DOC_KEY ||
            VaultSchemas.validateVaultDocId(docKey).valid ||
            (docKey.startsWith("presence:") &&
                VaultSchemas.validatePresenceDeviceId(docKey.removePrefix("presence:")).valid)
        if (!validDocKey) {
            throw CryptoException("invalid_aad", "Unsupported AAD docKey format: $docKey")
        }
        return "vitalguard:v1:$uid:$docKey"
    }

    fun buildAad(uid: String, docKey: String): ByteArray =
        buildAadString(uid, docKey).toByteArray(StandardCharsets.UTF_8)

    fun validateIterations(iter: Int) {
        if (iter < MIN_ITER || iter > MAX_ITER) {
            throw CryptoException(
                "invalid_iter",
                "PBKDF2 iterations must be between $MIN_ITER and $MAX_ITER (got $iter)."
            )
        }
    }

    /**
     * Derives a 256-bit AES key from exact UTF-8 passphrase bytes (NO trimming or normalization).
     * Uses JCE PBKDF2WithHmacSHA256; falls back to pure-Kotlin RFC 2898 HMAC-SHA256 if the
     * JCE algorithm is unavailable on an OEM device or if [useRfc2898Fallback] is true.
     */
    fun deriveKey(
        passphrase: String,
        salt: ByteArray,
        iter: Int = DEFAULT_ITER,
        useRfc2898Fallback: Boolean = false
    ): ByteArray {
        validateIterations(iter)
        if (salt.size < 8) {
            throw CryptoException("invalid_salt", "Salt must be at least 8 bytes.")
        }
        if (useRfc2898Fallback) {
            return deriveKeyRfc2898Fallback(
                passphrase.toByteArray(StandardCharsets.UTF_8),
                salt,
                iter,
                KEY_BYTES
            )
        }
        val chars = passphrase.toCharArray()
        val spec = PBEKeySpec(chars, salt, iter, KEY_BITS)
        return try {
            val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            val derived = factory.generateSecret(spec).encoded
            if (derived == null || derived.size != KEY_BYTES) {
                throw CryptoException("kdf_failed", "Unexpected derived key length.")
            }
            derived
        } catch (e: Exception) {
            if (e is CryptoException) throw e
            deriveKeyRfc2898Fallback(
                passphrase.toByteArray(StandardCharsets.UTF_8),
                salt,
                iter,
                KEY_BYTES
            )
        } finally {
            spec.clearPassword()
            Arrays.fill(chars, '\u0000')
        }
    }

    /**
     * Pure-Kotlin RFC 2898 §5.2 PBKDF2-HMAC-SHA256 over explicit UTF-8 passphrase bytes.
     * Guards against legacy/OEM JCE providers that truncate char[] passphrases to Latin-1.
     */
    fun deriveKeyRfc2898Fallback(
        passphraseUtf8: ByteArray,
        salt: ByteArray,
        iter: Int,
        dkLen: Int = KEY_BYTES
    ): ByteArray {
        validateIterations(iter)
        if (salt.isEmpty()) throw CryptoException("invalid_salt", "Salt must not be empty.")
        require(dkLen > 0) { "dkLen must be positive." }

        val hLen = 32 // SHA-256 digest size
        val blocks = (dkLen + hLen - 1) / hLen
        val mac = Mac.getInstance("HmacSHA256")
        val effectiveKeyBytes = if (passphraseUtf8.isEmpty()) ByteArray(64) else passphraseUtf8
        val effectiveSpec = SecretKeySpec(effectiveKeyBytes, "HmacSHA256")
        mac.init(effectiveSpec)

        val derived = ByteArray(blocks * hLen)
        val blockIndex = ByteArray(4)
        var u = ByteArray(hLen)
        val t = ByteArray(hLen)

        try {
            for (i in 1..blocks) {
                blockIndex[0] = ((i ushr 24) and 0xFF).toByte()
                blockIndex[1] = ((i ushr 16) and 0xFF).toByte()
                blockIndex[2] = ((i ushr 8) and 0xFF).toByte()
                blockIndex[3] = (i and 0xFF).toByte()

                mac.reset()
                mac.update(salt)
                mac.update(blockIndex)
                u = mac.doFinal()
                System.arraycopy(u, 0, t, 0, hLen)

                for (c in 2..iter) {
                    mac.reset()
                    u = mac.doFinal(u)
                    for (j in 0 until hLen) {
                        t[j] = (t[j].toInt() xor u[j].toInt()).toByte()
                    }
                }
                System.arraycopy(t, 0, derived, (i - 1) * hLen, hLen)
            }
            return derived.copyOf(dkLen)
        } finally {
            zeroBytes(u)
            zeroBytes(t)
            zeroBytes(effectiveKeyBytes.takeIf { it !== passphraseUtf8 })
            zeroBytes(derived)
        }
    }

    /**
     * Encrypts plaintext bytes with AES-256-GCM (128-bit tag appended: ciphertext || tag16).
     */
    fun encryptBytes(
        key: ByteArray,
        plaintext: ByteArray,
        aad: ByteArray,
        iv: ByteArray = randomBytes(IV_BYTES)
    ): EncryptedPayload {
        if (key.size != KEY_BYTES) {
            throw CryptoException("invalid_key", "AES-256-GCM requires a 32-byte key.")
        }
        if (iv.size != IV_BYTES) {
            throw CryptoException("invalid_iv", "AES-256-GCM requires a 12-byte IV.")
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        val keySpec = SecretKeySpec(key, "AES")
        val gcmSpec = GCMParameterSpec(TAG_BITS, iv)
        cipher.init(Cipher.ENCRYPT_MODE, keySpec, gcmSpec)
        cipher.updateAAD(aad)
        val ciphertextWithTag = cipher.doFinal(plaintext)
        return EncryptedPayload(iv = iv.copyOf(), ciphertextWithTag = ciphertextWithTag)
    }

    /**
     * Decrypts AES-256-GCM bytes formatted as ciphertext || tag16.
     */
    fun decryptBytes(
        key: ByteArray,
        iv: ByteArray,
        ciphertextWithTag: ByteArray,
        aad: ByteArray
    ): ByteArray {
        if (key.size != KEY_BYTES) {
            throw CryptoException("invalid_key", "AES-256-GCM requires a 32-byte key.")
        }
        if (iv.size != IV_BYTES) {
            throw CryptoException("invalid_iv", "AES-256-GCM requires a 12-byte IV.")
        }
        if (ciphertextWithTag.size < TAG_BYTES) {
            throw CryptoException("authentication_failed", "Ciphertext shorter than 16-byte GCM tag.")
        }
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            val keySpec = SecretKeySpec(key, "AES")
            val gcmSpec = GCMParameterSpec(TAG_BITS, iv)
            cipher.init(Cipher.DECRYPT_MODE, keySpec, gcmSpec)
            cipher.updateAAD(aad)
            cipher.doFinal(ciphertextWithTag)
        } catch (e: Exception) {
            throw CryptoException("authentication_failed", "Authentication failed.", e)
        }
    }

    data class EncryptedPayload(val iv: ByteArray, val ciphertextWithTag: ByteArray) {
        val ivB64: String get() = encodeBase64(iv)
        val ciphertextB64: String get() = encodeBase64(ciphertextWithTag)

        override fun equals(other: Any?): Boolean {
            if (this === other) return true
            if (other !is EncryptedPayload) return false
            return iv.contentEquals(other.iv) && ciphertextWithTag.contentEquals(other.ciphertextWithTag)
        }

        override fun hashCode(): Int = 31 * iv.contentHashCode() + ciphertextWithTag.contentHashCode()
    }

    data class CreatedProfile(
        val envelope: VaultSchemas.ProfileEnvelope,
        val key: ByteArray
    )

    /**
     * Creates a new meta/profile verifier envelope and returns the RAM-only derived key.
     */
    fun createProfileEnvelope(
        passphrase: String,
        uid: String,
        iter: Int = DEFAULT_ITER,
        salt: ByteArray = randomBytes(SALT_BYTES),
        verifierIv: ByteArray = randomBytes(IV_BYTES)
    ): CreatedProfile {
        validateIterations(iter)
        val key = deriveKey(passphrase, salt, iter)
        val aad = buildAad(uid, VERIFIER_DOC_KEY)
        val enc = encryptBytes(
            key = key,
            plaintext = VERIFIER_PLAINTEXT.toByteArray(StandardCharsets.UTF_8),
            aad = aad,
            iv = verifierIv
        )
        val envelope = VaultSchemas.ProfileEnvelope(
            schemaVersion = SCHEMA_VERSION,
            kdf = KDF_ID,
            iter = iter,
            saltB64 = encodeBase64(salt),
            verifierIvB64 = enc.ivB64,
            verifierCiphertextB64 = enc.ciphertextB64
        )
        return CreatedProfile(envelope = envelope, key = key)
    }

    /**
     * Verifies passphrase against a profile envelope.
     * Returns derived 32-byte key on success, or null on wrong passphrase/GCM failure.
     * Automatically checks pure-Kotlin RFC 2898 UTF-8 fallback if JCE provider diverges
     * on non-ASCII passphrases.
     */
    fun verifyPassphrase(
        passphrase: String,
        uid: String,
        profile: VaultSchemas.ProfileEnvelope
    ): ByteArray? {
        if (profile.schemaVersion != SCHEMA_VERSION || profile.kdf != KDF_ID) return null
        if (profile.iter < MIN_ITER || profile.iter > MAX_ITER) return null
        val salt = try {
            decodeBase64Strict(profile.saltB64)
        } catch (_: CryptoException) {
            return null
        }
        val iv = try {
            decodeBase64Strict(profile.verifierIvB64)
        } catch (_: CryptoException) {
            return null
        }
        val ct = try {
            decodeBase64Strict(profile.verifierCiphertextB64)
        } catch (_: CryptoException) {
            return null
        }
        val aad = try {
            buildAad(uid, VERIFIER_DOC_KEY)
        } catch (_: CryptoException) {
            return null
        }

        val primaryKey = deriveKey(passphrase, salt, profile.iter, useRfc2898Fallback = false)
        if (tryDecryptVerifier(primaryKey, iv, ct, aad)) {
            return primaryKey
        }
        zeroBytes(primaryKey)

        // Fallback check for OEM JCE providers that truncate PBKDF2 chars to Latin-1.
        if (passphrase.any { it.code > 0x7F }) {
            val fallbackKey = deriveKey(passphrase, salt, profile.iter, useRfc2898Fallback = true)
            if (tryDecryptVerifier(fallbackKey, iv, ct, aad)) {
                return fallbackKey
            }
            zeroBytes(fallbackKey)
        }
        return null
    }

    private fun tryDecryptVerifier(key: ByteArray, iv: ByteArray, ct: ByteArray, aad: ByteArray): Boolean {
        return try {
            val pt = decryptBytes(key, iv, ct, aad)
            val text = String(pt, StandardCharsets.UTF_8)
            zeroBytes(pt)
            text == VERIFIER_PLAINTEXT
        } catch (_: CryptoException) {
            false
        }
    }

    /**
     * Encrypts a vault document JSON string into an exact 8-field client envelope
     * (Firestore adds server `updatedAt` transform as the 9th field).
     */
    fun encryptVaultDoc(
        key: ByteArray,
        uid: String,
        docKey: String,
        plaintextJson: String,
        saltB64: String,
        iter: Int,
        revision: Long,
        clientDevice: String = VaultSchemas.CLIENT_DEVICE_ANDROID,
        iv: ByteArray = randomBytes(IV_BYTES)
    ): VaultSchemas.VaultDocEnvelope {
        val idCheck = VaultSchemas.validateVaultDocId(docKey)
        if (!idCheck.valid) {
            throw CryptoException("invalid_doc_id", idCheck.errors.joinToString(" "))
        }
        validateIterations(iter)
        val aad = buildAad(uid, docKey)
        val enc = encryptBytes(
            key = key,
            plaintext = plaintextJson.toByteArray(StandardCharsets.UTF_8),
            aad = aad,
            iv = iv
        )
        val envelope = VaultSchemas.VaultDocEnvelope(
            schemaVersion = SCHEMA_VERSION,
            kdf = KDF_ID,
            iter = iter,
            saltB64 = saltB64,
            ivB64 = enc.ivB64,
            ciphertextB64 = enc.ciphertextB64,
            clientDevice = clientDevice,
            revision = revision
        )
        val vCheck = VaultSchemas.validateVaultDoc(envelope, docId = docKey)
        if (!vCheck.valid) {
            throw CryptoException("validation_failed", vCheck.errors.joinToString(" "))
        }
        return envelope
    }

    /**
     * Decrypts a vault document envelope back to its UTF-8 JSON plaintext string.
     */
    fun decryptVaultDoc(
        key: ByteArray,
        uid: String,
        docKey: String,
        envelope: VaultSchemas.VaultDocEnvelope
    ): String {
        val idCheck = VaultSchemas.validateVaultDocId(docKey)
        if (!idCheck.valid) {
            throw CryptoException("invalid_doc_id", idCheck.errors.joinToString(" "))
        }
        val iv = decodeBase64Strict(envelope.ivB64)
        val ct = decodeBase64Strict(envelope.ciphertextB64)
        val aad = buildAad(uid, docKey)
        val pt = decryptBytes(key, iv, ct, aad)
        return try {
            String(pt, StandardCharsets.UTF_8)
        } finally {
            zeroBytes(pt)
        }
    }

    /**
     * Encrypts optional minimal presence status (e.g. activeAnchor/label) for presence/{deviceId}.
     * Never pass raw app names, URLs, or telemetry.
     */
    fun encryptPresenceStatus(
        key: ByteArray,
        uid: String,
        deviceId: String,
        isActive: Boolean,
        statusJson: String,
        clientDevice: String = VaultSchemas.CLIENT_DEVICE_ANDROID,
        iv: ByteArray = randomBytes(IV_BYTES)
    ): VaultSchemas.PresenceEnvelope {
        val idCheck = VaultSchemas.validatePresenceDeviceId(deviceId)
        if (!idCheck.valid) {
            throw CryptoException("invalid_device_id", idCheck.errors.joinToString(" "))
        }
        val aad = buildAad(uid, "presence:$deviceId")
        val enc = encryptBytes(
            key = key,
            plaintext = statusJson.toByteArray(StandardCharsets.UTF_8),
            aad = aad,
            iv = iv
        )
        val envelope = VaultSchemas.PresenceEnvelope(
            schemaVersion = SCHEMA_VERSION,
            clientDevice = clientDevice,
            isActive = isActive,
            ivB64 = enc.ivB64,
            ciphertextB64 = enc.ciphertextB64
        )
        val check = VaultSchemas.validatePresenceDoc(envelope)
        if (!check.valid) {
            throw CryptoException("validation_failed", check.errors.joinToString(" "))
        }
        return envelope
    }

    fun decryptPresenceStatus(
        key: ByteArray,
        uid: String,
        deviceId: String,
        envelope: VaultSchemas.PresenceEnvelope
    ): String? {
        val ivB64 = envelope.ivB64 ?: return null
        val ctB64 = envelope.ciphertextB64 ?: return null
        val iv = decodeBase64Strict(ivB64)
        val ct = decodeBase64Strict(ctB64)
        val aad = buildAad(uid, "presence:$deviceId")
        val pt = decryptBytes(key, iv, ct, aad)
        return try {
            String(pt, StandardCharsets.UTF_8)
        } finally {
            zeroBytes(pt)
        }
    }

    /**
     * Convenience helper for verifying raw PIN hashes (PBKDF2-SHA256) with constant-time comparison.
     */
    fun constantTimeEquals(a: ByteArray, b: ByteArray): Boolean {
        if (a.size != b.size) return false
        var diff = 0
        for (i in a.indices) {
            diff = diff or (a[i].toInt() xor b[i].toInt())
        }
        return diff == 0
    }
}
