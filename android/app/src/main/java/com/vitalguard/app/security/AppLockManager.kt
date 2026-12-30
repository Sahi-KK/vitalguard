package com.vitalguard.app.security

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.vitalguard.app.core.MiniJson
import com.vitalguard.app.core.VitalGuardCrypto
import java.io.File
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Convenience App Lock using BiometricPrompt + PBKDF2-SHA256 PIN fallback wrapped with
 * AndroidKeyStore AES-256-GCM (ZERO androidx.security:security-crypto dependency!).
 * Also provides Keystore-backed AES-GCM wrapping for optional Spark Auth refresh tokens.
 */
class AppLockManager(private val context: Context) {

    companion object {
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "vitalguard_device_wrap_v1"
        private const val PIN_ITERATIONS = 120_000
        private const val GCM_TAG_BITS = 128
        private const val IV_LEN = 12
    }

    private val metaDir = File(context.filesDir, "vitalguard_vault")
    private val pinMetaFile = File(metaDir, "pin_meta.bin")
    private var lastBackgroundAtMs: Long = 0L

    private fun getOrCreateKeystoreKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER)
        ks.load(null)
        val existing = ks.getKey(KEY_ALIAS, null)
        if (existing is SecretKey) return existing

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    fun encryptWithKeystore(plaintext: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKeystoreKey())
        val iv = cipher.iv
        val ct = cipher.doFinal(plaintext)
        val out = ByteArray(iv.size + ct.size)
        System.arraycopy(iv, 0, out, 0, iv.size)
        System.arraycopy(ct, 0, out, iv.size, ct.size)
        return out
    }

    fun decryptWithKeystore(blob: ByteArray): ByteArray? {
        if (blob.size <= IV_LEN + 16) return null
        return try {
            val iv = blob.copyOfRange(0, IV_LEN)
            val ct = blob.copyOfRange(IV_LEN, blob.size)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKeystoreKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
            cipher.doFinal(ct)
        } catch (_: Exception) {
            null
        }
    }

    fun hasPinConfigured(): Boolean = pinMetaFile.exists()

    fun setPin(pin: String): Boolean {
        if (pin.length !in 4..6 || !pin.all { it.isDigit() }) return false
        val salt = VitalGuardCrypto.randomBytes(VitalGuardCrypto.SALT_BYTES)
        val hash = VitalGuardCrypto.deriveKey(pin, salt, PIN_ITERATIONS)
        return try {
            val json = MiniJson.stringify(
                linkedMapOf(
                    "iter" to PIN_ITERATIONS,
                    "saltB64" to VitalGuardCrypto.encodeBase64(salt),
                    "hashB64" to VitalGuardCrypto.encodeBase64(hash)
                )
            )
            val wrapped = encryptWithKeystore(json.toByteArray(StandardCharsets.UTF_8))
            metaDir.mkdirs()
            val tmp = File(metaDir, "pin_meta.bin.tmp")
            tmp.writeBytes(wrapped)
            tmp.renameTo(pinMetaFile)
            true
        } catch (_: Exception) {
            false
        } finally {
            VitalGuardCrypto.zeroBytes(hash)
        }
    }

    fun verifyPin(pin: String): Boolean {
        if (!pinMetaFile.exists() || pin.length !in 4..6 || !pin.all { it.isDigit() }) return false
        var expected: ByteArray? = null
        var derived: ByteArray? = null
        return try {
            val raw = decryptWithKeystore(pinMetaFile.readBytes()) ?: return false
            val map = MiniJson.parseObject(String(raw, StandardCharsets.UTF_8))
            VitalGuardCrypto.zeroBytes(raw)
            val iter = (map["iter"] as? Number)?.toInt() ?: PIN_ITERATIONS
            val salt = VitalGuardCrypto.decodeBase64Strict(map["saltB64"] as? String ?: return false)
            expected = VitalGuardCrypto.decodeBase64Strict(map["hashB64"] as? String ?: return false)
            derived = VitalGuardCrypto.deriveKey(pin, salt, iter.coerceIn(100_000, 600_000))
            VitalGuardCrypto.constantTimeEquals(expected, derived)
        } catch (_: Exception) {
            false
        } finally {
            VitalGuardCrypto.zeroBytes(expected)
            VitalGuardCrypto.zeroBytes(derived)
        }
    }

    fun clearPin() {
        pinMetaFile.delete()
    }

    fun canUseBiometricOrDeviceCredential(): Boolean {
        val manager = BiometricManager.from(context)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            manager.canAuthenticate(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL
            ) == BiometricManager.BIOMETRIC_SUCCESS
        } else {
            @Suppress("DEPRECATION")
            manager.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS
        }
    }

    fun promptBiometric(
        activity: FragmentActivity,
        title: String = "Unlock VitalGuard",
        subtitle: String = "Confirm your identity to open your private habit guardian",
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ) {
        val executor = ContextCompat.getMainExecutor(activity)
        val prompt = BiometricPrompt(
            activity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    onSuccess()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    onError(errString.toString())
                }

                override fun onAuthenticationFailed() {
                    // System shows retry prompt automatically.
                }
            }
        )

        val builder = BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL
            )
        } else {
            @Suppress("DEPRECATION")
            builder.setDeviceCredentialAllowed(true)
        }
        prompt.authenticate(builder.build())
    }

    fun onAppBackgrounded(nowMs: Long = System.currentTimeMillis()) {
        lastBackgroundAtMs = nowMs
    }

    fun shouldAutoLockOnForeground(timeoutMinutes: Int, nowMs: Long = System.currentTimeMillis()): Boolean {
        if (lastBackgroundAtMs == 0L) return false
        val elapsedMs = nowMs - lastBackgroundAtMs
        return elapsedMs >= timeoutMinutes.coerceAtLeast(1) * 60_000L
    }

    fun clearBackgroundMarker() {
        lastBackgroundAtMs = 0L
    }

    fun wipeAllSecurityMetadata() {
        pinMetaFile.delete()
        try {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER)
            ks.load(null)
            if (ks.containsAlias(KEY_ALIAS)) {
                ks.deleteEntry(KEY_ALIAS)
            }
        } catch (_: Exception) {
            // Safe ignore on wipe
        }
    }
}
