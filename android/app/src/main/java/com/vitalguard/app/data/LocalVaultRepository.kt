package com.vitalguard.app.data

import android.content.Context
import com.vitalguard.app.core.CatalogModels
import com.vitalguard.app.core.FirestoreRestClient
import com.vitalguard.app.core.HabitEngine
import com.vitalguard.app.core.IstTime
import com.vitalguard.app.core.MiniJson
import com.vitalguard.app.core.VaultSchemas
import com.vitalguard.app.core.VitalGuardCrypto
import com.vitalguard.app.security.AppLockManager
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.nio.charset.StandardCharsets

/**
 * Offline-first E2EE Local Vault Repository.
 * Stores encrypted envelopes strictly in context.filesDir/vitalguard_vault/vault.json
 * (excluded from Android Auto Backup and D2D transfer). Zero plaintext habit data or raw
 * passphrase/key bytes are ever persisted to disk.
 */
class LocalVaultRepository(
    private val context: Context,
    private val lockManager: AppLockManager,
    private val prefs: AppPreferences
) {
    private val vaultDir = File(context.filesDir, "vitalguard_vault")
    private val vaultFile = File(vaultDir, "vault.json")
    private val sparkSessionFile = File(vaultDir, "spark_session.bin")

    @Volatile
    private var activeKey: ByteArray? = null

    @Volatile
    private var vaultRecord: VaultSchemas.LocalVaultRecord? = null

    val catalog: CatalogModels.VitalGuardCatalog by lazy {
        val raw = context.assets.open("catalog.json").bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
        CatalogModels.parseCatalogJson(raw)
    }

    private val _isUnlocked = MutableStateFlow(false)
    val isUnlocked: StateFlow<Boolean> = _isUnlocked.asStateFlow()

    private val _state = MutableStateFlow(HabitEngine.createInitialState())
    val state: StateFlow<VaultSchemas.StatePayload> = _state.asStateFlow()

    private val _rules = MutableStateFlow(HabitEngine.createDefaultRules())
    val rules: StateFlow<VaultSchemas.RulesPayload> = _rules.asStateFlow()

    private val _todayLog = MutableStateFlow(HabitEngine.createEmptyDailyLog())
    val todayLog: StateFlow<VaultSchemas.DailyLogPayload> = _todayLog.asStateFlow()

    private val _syncStatus = MutableStateFlow("Offline encrypted mode (₹0 local-only)")
    val syncStatus: StateFlow<String> = _syncStatus.asStateFlow()

    private val _dirtyCount = MutableStateFlow(0)
    val dirtyCount: StateFlow<Int> = _dirtyCount.asStateFlow()

    data class StoredSparkSession(
        val apiKey: String,
        val projectId: String,
        val uid: String,
        val email: String?,
        val refreshToken: String
    )

    init {
        loadVaultMetadataFromDisk()
    }

    fun hasVault(): Boolean = vaultRecord != null || vaultFile.exists()

    fun isPinLockedOnly(): Boolean = hasVault() && activeKey == null && lockManager.hasPinConfigured()

    fun effectiveUid(): String {
        val rec = vaultRecord ?: return ""
        return rec.cloudUid?.takeIf { it.isNotBlank() } ?: rec.vaultUid
    }

    private fun loadVaultMetadataFromDisk() {
        if (!vaultFile.exists()) return
        try {
            val json = vaultFile.readText(StandardCharsets.UTF_8)
            val parsed = VaultSchemas.parseLocalVaultRecord(json)
            vaultRecord = parsed
            _dirtyCount.value = parsed.docs.values.count { it.localDirty }
        } catch (_: Exception) {
            vaultRecord = null
        }
    }

    @Synchronized
    private fun persistVaultRecord(record: VaultSchemas.LocalVaultRecord) {
        vaultDir.mkdirs()
        val tmp = File(vaultDir, "vault.json.tmp")
        tmp.writeText(record.toJson(pretty = true), StandardCharsets.UTF_8)
        tmp.renameTo(vaultFile)
        vaultRecord = record
        _dirtyCount.value = record.docs.values.count { it.localDirty }
    }

    @Synchronized
    fun createVault(passphrase: String, iter: Int = VitalGuardCrypto.DEFAULT_ITER): Boolean {
        if (passphrase.length < 8) return false
        val localUid = VitalGuardCrypto.generateLocalUid()
        val nowMs = System.currentTimeMillis()
        val created = VitalGuardCrypto.createProfileEnvelope(passphrase, localUid, iter = iter)
        val profileRecord = VaultSchemas.LocalProfileRecord(
            schemaVersion = created.envelope.schemaVersion,
            kdf = created.envelope.kdf,
            iter = created.envelope.iter,
            saltB64 = created.envelope.saltB64,
            verifierIvB64 = created.envelope.verifierIvB64,
            verifierCiphertextB64 = created.envelope.verifierCiphertextB64,
            createdAtMs = nowMs,
            updatedAtMs = nowMs
        )
        val emptyVault = VaultSchemas.LocalVaultRecord(
            vaultUid = localUid,
            cloudUid = null,
            profile = profileRecord,
            docs = emptyMap()
        )
        VitalGuardCrypto.zeroBytes(activeKey)
        activeKey = created.key
        vaultRecord = emptyVault

        val initRules = HabitEngine.createDefaultRules(nowMs)
        val initState = HabitEngine.ensureCurrentDay(
            HabitEngine.createInitialState(IstTime.getIstIsoDate(nowMs), nowMs),
            initRules,
            nowMs
        )
        val initLog = HabitEngine.createEmptyDailyLog(IstTime.getIstIsoDate(nowMs))

        _rules.value = initRules
        _state.value = initState
        _todayLog.value = initLog

        persistEncryptedDoc("rules_v1", initRules.toJson(), nowMs)
        persistEncryptedDoc("state_current", initState.toJson(), nowMs)
        persistEncryptedDoc(IstTime.getIstLogDocId(nowMs), initLog.toJson(), nowMs)
        _isUnlocked.value = true
        return true
    }

    @Synchronized
    fun unlock(passphrase: String): Boolean {
        val rec = vaultRecord ?: run {
            loadVaultMetadataFromDisk()
            vaultRecord
        } ?: return false

        val uid = rec.cloudUid?.takeIf { it.isNotBlank() } ?: rec.vaultUid
        val verifiedKey = VitalGuardCrypto.verifyPassphrase(passphrase, uid, rec.profile.toEnvelope())
            ?: return false

        VitalGuardCrypto.zeroBytes(activeKey)
        activeKey = verifiedKey

        val nowMs = System.currentTimeMillis()
        val loadedRules = decryptDocOrNull("rules_v1", verifiedKey, uid, rec)
            ?.let { runCatching { VaultSchemas.parseRulesPayload(it) }.getOrNull() }
            ?: HabitEngine.createDefaultRules(nowMs)
        val loadedStateRaw = decryptDocOrNull("state_current", verifiedKey, uid, rec)
            ?.let { runCatching { VaultSchemas.parseStatePayload(it) }.getOrNull() }
            ?: HabitEngine.createInitialState(IstTime.getIstIsoDate(nowMs), nowMs)
        val loadedState = HabitEngine.ensureCurrentDay(loadedStateRaw, loadedRules, nowMs)
        val todayDocId = IstTime.getIstLogDocId(nowMs, loadedRules.anchors.timezone)
        val loadedLog = decryptDocOrNull(todayDocId, verifiedKey, uid, rec)
            ?.let { runCatching { VaultSchemas.parseDailyLogPayload(it) }.getOrNull() }
            ?: HabitEngine.createEmptyDailyLog(IstTime.getIstIsoDate(nowMs, loadedRules.anchors.timezone))

        _rules.value = loadedRules
        _state.value = loadedState
        _todayLog.value = loadedLog
        _isUnlocked.value = true
        if (loadedState != loadedStateRaw) {
            persistEncryptedDoc("state_current", loadedState.toJson(), nowMs)
        }
        return true
    }

    @Synchronized
    fun lock() {
        VitalGuardCrypto.zeroBytes(activeKey)
        activeKey = null
        _isUnlocked.value = false
        // Drop sensitive decrypted payloads from UI StateFlows while locked.
        _state.value = HabitEngine.createInitialState()
        _todayLog.value = HabitEngine.createEmptyDailyLog()
    }

    private fun decryptDocOrNull(
        docKey: String,
        key: ByteArray,
        uid: String,
        rec: VaultSchemas.LocalVaultRecord
    ): String? {
        val entry = rec.docs[docKey] ?: return null
        return try {
            VitalGuardCrypto.decryptVaultDoc(key, uid, docKey, entry.envelope)
        } catch (_: Exception) {
            null
        }
    }

    @Synchronized
    private fun persistEncryptedDoc(docKey: String, plaintextJson: String, nowMs: Long = System.currentTimeMillis()) {
        val key = activeKey ?: return
        val rec = vaultRecord ?: return
        val uid = rec.cloudUid?.takeIf { it.isNotBlank() } ?: rec.vaultUid
        val prev = rec.docs[docKey]
        val nextRev = HabitEngine.nextRevision(prev?.envelope?.revision, prev?.syncedRevision)
        val env = VitalGuardCrypto.encryptVaultDoc(
            key = key,
            uid = uid,
            docKey = docKey,
            plaintextJson = plaintextJson,
            saltB64 = rec.profile.saltB64,
            iter = rec.profile.iter,
            revision = nextRev,
            clientDevice = VaultSchemas.CLIENT_DEVICE_ANDROID
        )
        val nextDocs = LinkedHashMap(rec.docs)
        nextDocs[docKey] = VaultSchemas.LocalDocEntry(
            docKey = docKey,
            envelope = env,
            localDirty = true,
            syncedRevision = prev?.syncedRevision ?: 0L,
            updatedAtMs = nowMs
        )
        persistVaultRecord(rec.copy(docs = nextDocs))
    }

    fun mutateState(transform: (VaultSchemas.StatePayload) -> VaultSchemas.StatePayload) {
        if (!_isUnlocked.value) return
        val nowMs = System.currentTimeMillis()
        val current = HabitEngine.ensureCurrentDay(_state.value, _rules.value, nowMs)
        val next = transform(current).copy(updatedAtMs = nowMs)
        _state.value = next
        persistEncryptedDoc("state_current", next.toJson(), nowMs)
    }

    fun mutateRules(transform: (VaultSchemas.RulesPayload) -> VaultSchemas.RulesPayload) {
        if (!_isUnlocked.value) return
        val nowMs = System.currentTimeMillis()
        val next = transform(_rules.value).copy(updatedAtMs = nowMs)
        _rules.value = next
        persistEncryptedDoc("rules_v1", next.toJson(), nowMs)
    }

    fun appendEvent(
        pillar: String,
        type: String,
        trigger: String,
        severity: String = "firm",
        note: String = "",
        recoveryFixId: String? = null
    ) {
        if (!_isUnlocked.value) return
        val nowMs = System.currentTimeMillis()
        val tz = _rules.value.anchors.timezone
        val todayIso = IstTime.getIstIsoDate(nowMs, tz)
        val base = if (_todayLog.value.date == todayIso) _todayLog.value else HabitEngine.createEmptyDailyLog(todayIso, tz)
        val updated = HabitEngine.appendEvent(
            log = base,
            pillar = pillar,
            type = type,
            trigger = trigger,
            severity = severity,
            note = note,
            recoveryFixId = recoveryFixId,
            nowMs = nowMs
        )
        _todayLog.value = updated
        persistEncryptedDoc(IstTime.getIstLogDocId(nowMs, tz), updated.toJson(), nowMs)
    }

    // ------------------------------------------------------------------
    // Encrypted Backup Export / Import / Passphrase Rotation / Wipe
    // ------------------------------------------------------------------

    fun exportEncryptedBackup(): Pair<String, String>? {
        val rec = vaultRecord ?: return null
        val filename = "vitalguard-backup-${IstTime.getIstIsoDate()}.vgb.json"
        return filename to rec.toJson(pretty = true)
    }

    fun importEncryptedBackup(rawJson: String): VaultSchemas.ValidationResult {
        val check = VaultSchemas.validateImportBackup(rawJson)
        if (!check.valid) return check
        return try {
            val imported = VaultSchemas.parseLocalVaultRecord(rawJson)
            lock()
            persistVaultRecord(imported)
            VaultSchemas.ValidationResult.OK
        } catch (e: Exception) {
            VaultSchemas.ValidationResult.fail("Failed to import backup: ${e.message}")
        }
    }

    @Synchronized
    fun rotatePassphrase(oldPass: String, newPass: String, newIter: Int = VitalGuardCrypto.DEFAULT_ITER): Boolean {
        if (newPass.length < 8) return false
        val rec = vaultRecord ?: return false
        val uid = rec.cloudUid?.takeIf { it.isNotBlank() } ?: rec.vaultUid
        val oldKey = VitalGuardCrypto.verifyPassphrase(oldPass, uid, rec.profile.toEnvelope()) ?: return false
        val nowMs = System.currentTimeMillis()
        val created = VitalGuardCrypto.createProfileEnvelope(newPass, uid, iter = newIter)
        return try {
            val newDocs = LinkedHashMap<String, VaultSchemas.LocalDocEntry>()
            for ((docKey, entry) in rec.docs) {
                val perDocKey = if (entry.envelope.saltB64 == rec.profile.saltB64 &&
                    entry.envelope.iter == rec.profile.iter
                ) {
                    oldKey
                } else {
                    VitalGuardCrypto.deriveKey(
                        oldPass,
                        VitalGuardCrypto.decodeBase64Strict(entry.envelope.saltB64),
                        entry.envelope.iter
                    )
                }
                val pt = try {
                    VitalGuardCrypto.decryptVaultDoc(perDocKey, uid, docKey, entry.envelope)
                } finally {
                    if (perDocKey !== oldKey) VitalGuardCrypto.zeroBytes(perDocKey)
                }
                val newRev = HabitEngine.nextRevision(entry.envelope.revision, entry.syncedRevision)
                val newEnv = VitalGuardCrypto.encryptVaultDoc(
                    key = created.key,
                    uid = uid,
                    docKey = docKey,
                    plaintextJson = pt,
                    saltB64 = created.envelope.saltB64,
                    iter = created.envelope.iter,
                    revision = newRev
                )
                newDocs[docKey] = entry.copy(
                    envelope = newEnv,
                    localDirty = true,
                    updatedAtMs = nowMs
                )
            }
            val updatedRec = rec.copy(
                profile = VaultSchemas.LocalProfileRecord(
                    schemaVersion = created.envelope.schemaVersion,
                    kdf = created.envelope.kdf,
                    iter = created.envelope.iter,
                    saltB64 = created.envelope.saltB64,
                    verifierIvB64 = created.envelope.verifierIvB64,
                    verifierCiphertextB64 = created.envelope.verifierCiphertextB64,
                    createdAtMs = rec.profile.createdAtMs,
                    updatedAtMs = nowMs
                ),
                docs = newDocs
            )
            persistVaultRecord(updatedRec)
            VitalGuardCrypto.zeroBytes(activeKey)
            activeKey = created.key
            true
        } catch (_: Exception) {
            VitalGuardCrypto.zeroBytes(created.key)
            false
        } finally {
            VitalGuardCrypto.zeroBytes(oldKey)
        }
    }

    // ------------------------------------------------------------------
    // Optional Plug-and-Play Firebase Spark REST Sync (Zero SDK!)
    // ------------------------------------------------------------------

    fun saveSparkSession(session: StoredSparkSession) {
        val json = MiniJson.stringify(
            linkedMapOf(
                "apiKey" to session.apiKey,
                "projectId" to session.projectId,
                "uid" to session.uid,
                "email" to session.email,
                "refreshToken" to session.refreshToken
            )
        )
        vaultDir.mkdirs()
        val encrypted = lockManager.encryptWithKeystore(json.toByteArray(StandardCharsets.UTF_8))
        val tmp = File(vaultDir, "spark_session.bin.tmp")
        tmp.writeBytes(encrypted)
        tmp.renameTo(sparkSessionFile)
    }

    fun loadSparkSession(): StoredSparkSession? {
        if (!sparkSessionFile.exists()) return null
        val plain = lockManager.decryptWithKeystore(sparkSessionFile.readBytes()) ?: return null
        return try {
            val m = MiniJson.parseObject(String(plain, StandardCharsets.UTF_8))
            StoredSparkSession(
                apiKey = VaultSchemas.asStringOrDefault(m["apiKey"], ""),
                projectId = VaultSchemas.asStringOrDefault(m["projectId"], ""),
                uid = VaultSchemas.asStringOrDefault(m["uid"], ""),
                email = VaultSchemas.asStringOrNull(m["email"]),
                refreshToken = VaultSchemas.asStringOrDefault(m["refreshToken"], "")
            ).takeIf { it.apiKey.isNotBlank() && it.projectId.isNotBlank() && it.refreshToken.isNotBlank() }
        } catch (_: Exception) {
            null
        } finally {
            VitalGuardCrypto.zeroBytes(plain)
        }
    }

    fun clearSparkSession() {
        sparkSessionFile.delete()
        _syncStatus.value = "Offline encrypted mode (₹0 local-only)"
    }

    /**
     * Re-encrypts local vault documents under the real Firebase UID AAD when linking
     * an offline vault to Firebase Spark for the first time, then pushes profile & docs.
     */
    fun rebindToCloudUid(cloudUid: String, passphrase: String): Boolean {
        val rec = vaultRecord ?: return false
        val oldUid = rec.cloudUid?.takeIf { it.isNotBlank() } ?: rec.vaultUid
        if (oldUid == cloudUid) return true
        val key = activeKey ?: VitalGuardCrypto.verifyPassphrase(passphrase, oldUid, rec.profile.toEnvelope())
            ?: return false
        val nowMs = System.currentTimeMillis()
        return try {
            val newProfile = VitalGuardCrypto.encryptBytes(
                key = key,
                plaintext = VitalGuardCrypto.VERIFIER_PLAINTEXT.toByteArray(StandardCharsets.UTF_8),
                aad = VitalGuardCrypto.buildAad(cloudUid, VitalGuardCrypto.VERIFIER_DOC_KEY)
            )
            val newDocs = LinkedHashMap<String, VaultSchemas.LocalDocEntry>()
            for ((docKey, entry) in rec.docs) {
                val pt = VitalGuardCrypto.decryptVaultDoc(key, oldUid, docKey, entry.envelope)
                val newEnv = VitalGuardCrypto.encryptVaultDoc(
                    key = key,
                    uid = cloudUid,
                    docKey = docKey,
                    plaintextJson = pt,
                    saltB64 = rec.profile.saltB64,
                    iter = rec.profile.iter,
                    revision = maxOf(1L, entry.envelope.revision)
                )
                newDocs[docKey] = entry.copy(envelope = newEnv, localDirty = true, syncedRevision = 0L, updatedAtMs = nowMs)
            }
            persistVaultRecord(
                rec.copy(
                    cloudUid = cloudUid,
                    profile = rec.profile.copy(
                        verifierIvB64 = newProfile.ivB64,
                        verifierCiphertextB64 = newProfile.ciphertextB64,
                        updatedAtMs = nowMs
                    ),
                    docs = newDocs
                )
            )
            true
        } catch (_: Exception) {
            false
        } finally {
            if (key !== activeKey) VitalGuardCrypto.zeroBytes(key)
        }
    }

    /**
     * Performs a safe offline-tolerant Spark sync: refreshes ID token, creates/reads meta/profile,
     * merges any remote changes, and commits dirty docs using :commit REQUEST_TIME transforms.
     */
    fun syncNow(): String {
        val key = activeKey ?: return "Unlock vault before syncing."
        val rec = vaultRecord ?: return "No vault initialized."
        val session = loadSparkSession() ?: run {
            _syncStatus.value = "Offline encrypted mode (₹0 local-only)"
            return _syncStatus.value
        }
        val uid = rec.cloudUid?.takeIf { it == session.uid } ?: return "Re-link vault to Firebase account first."

        val authRes = FirestoreRestClient.refreshIdToken(session.apiKey, session.refreshToken)
        val refreshed = when (authRes) {
            is FirestoreRestClient.RestResult.Err -> {
                _syncStatus.value = "Sync queued offline (${authRes.message})"
                return _syncStatus.value
            }
            is FirestoreRestClient.RestResult.Ok -> authRes.value
        }
        saveSparkSession(session.copy(refreshToken = refreshed.refreshToken))

        // Ensure remote meta/profile exists with exact 8 keys (createdAt + updatedAt via REQUEST_TIME).
        when (val profRes = FirestoreRestClient.getDoc(session.projectId, refreshed.idToken, "users/$uid/meta/profile")) {
            is FirestoreRestClient.RestResult.Err -> {
                _syncStatus.value = "Sync deferred (${profRes.message})"
                return _syncStatus.value
            }
            is FirestoreRestClient.RestResult.Ok -> {
                if (profRes.value == null) {
                    val createWrite = FirestoreRestClient.buildProfileCreateWrite(
                        session.projectId,
                        uid,
                        rec.profile.toEnvelope()
                    )
                    when (val commitRes = FirestoreRestClient.commitWrites(session.projectId, refreshed.idToken, listOf(createWrite))) {
                        is FirestoreRestClient.RestResult.Err -> {
                            _syncStatus.value = "Profile sync failed (${commitRes.message})"
                            return _syncStatus.value
                        }
                        is FirestoreRestClient.RestResult.Ok -> Unit
                    }
                }
            }
        }

        // Pull remote vault docs for merge + revision clamping.
        val remoteById = HashMap<String, VaultSchemas.VaultDocEnvelope>()
        when (val listRes = FirestoreRestClient.listCollection(session.projectId, refreshed.idToken, "users/$uid/vault")) {
            is FirestoreRestClient.RestResult.Ok -> {
                for (doc in listRes.value) {
                    val f = doc.fields
                    val env = VaultSchemas.VaultDocEnvelope(
                        schemaVersion = VaultSchemas.asIntOrDefault(f["schemaVersion"], 1),
                        kdf = VaultSchemas.asStringOrDefault(f["kdf"], VaultSchemas.KDF_ID),
                        iter = VaultSchemas.asIntOrDefault(f["iter"], VitalGuardCrypto.DEFAULT_ITER),
                        saltB64 = VaultSchemas.asStringOrDefault(f["saltB64"], ""),
                        ivB64 = VaultSchemas.asStringOrDefault(f["ivB64"], ""),
                        ciphertextB64 = VaultSchemas.asStringOrDefault(f["ciphertextB64"], ""),
                        clientDevice = VaultSchemas.asStringOrDefault(f["clientDevice"], "web"),
                        revision = VaultSchemas.asLongOrDefault(f["revision"], 1L)
                    )
                    remoteById[doc.id] = env
                }
            }
            is FirestoreRestClient.RestResult.Err -> {
                _syncStatus.value = "Sync offline (${listRes.message})"
                return _syncStatus.value
            }
        }

        val nowMs = System.currentTimeMillis()
        val updatedDocs = LinkedHashMap(rec.docs)
        val pendingWrites = ArrayList<Map<String, Any?>>()
        val pushedIds = ArrayList<Pair<String, Long>>()

        val allDocKeys = (updatedDocs.keys + remoteById.keys).filter { VaultSchemas.validateVaultDocId(it).valid }
        for (docKey in allDocKeys) {
            val localEntry = updatedDocs[docKey]
            val remoteEnv = remoteById[docKey]
            if (localEntry != null && !localEntry.localDirty && remoteEnv != null && remoteEnv.revision <= localEntry.syncedRevision) {
                continue
            }
            if (remoteEnv != null && (localEntry == null || localEntry.localDirty || remoteEnv.revision > localEntry.syncedRevision)) {
                val remotePlain = runCatching { VitalGuardCrypto.decryptVaultDoc(key, uid, docKey, remoteEnv) }.getOrNull()
                val localPlain = localEntry?.let {
                    runCatching { VitalGuardCrypto.decryptVaultDoc(key, uid, docKey, it.envelope) }.getOrNull()
                }
                if (remotePlain != null) {
                    val mergedPlain = mergePlaintext(docKey, localPlain, remotePlain)
                    val nextRev = HabitEngine.nextRevision(localEntry?.envelope?.revision, remoteEnv.revision)
                    val mergedEnv = VitalGuardCrypto.encryptVaultDoc(
                        key = key,
                        uid = uid,
                        docKey = docKey,
                        plaintextJson = mergedPlain,
                        saltB64 = rec.profile.saltB64,
                        iter = rec.profile.iter,
                        revision = nextRev
                    )
                    updatedDocs[docKey] = VaultSchemas.LocalDocEntry(
                        docKey = docKey,
                        envelope = mergedEnv,
                        localDirty = true,
                        syncedRevision = remoteEnv.revision,
                        updatedAtMs = nowMs
                    )
                    if (docKey == "state_current") _state.value = VaultSchemas.parseStatePayload(mergedPlain)
                    if (docKey == "rules_v1") _rules.value = VaultSchemas.parseRulesPayload(mergedPlain)
                    if (docKey == IstTime.getIstLogDocId(nowMs)) _todayLog.value = VaultSchemas.parseDailyLogPayload(mergedPlain)

                    pendingWrites.add(
                        FirestoreRestClient.buildVaultDocWrite(
                            session.projectId, uid, docKey, mergedEnv, previousRevision = remoteEnv.revision
                        )
                    )
                    pushedIds.add(docKey to nextRev)
                }
            } else if (localEntry != null && localEntry.localDirty) {
                pendingWrites.add(
                    FirestoreRestClient.buildVaultDocWrite(session.projectId, uid, docKey, localEntry.envelope)
                )
                pushedIds.add(docKey to localEntry.envelope.revision)
            }
        }

        // Minimal encrypted presence heartbeat (no app names / URLs).
        val phase = IstTime.getAnchorPhase(IstTime.getIstMinutesOfDay(nowMs))
        val statusJson = MiniJson.stringify(
            linkedMapOf(
                "schemaVersion" to 1,
                "activeAnchor" to phase.phase,
                "label" to phase.label,
                "updatedAtMs" to nowMs
            )
        )
        val presenceEnv = VitalGuardCrypto.encryptPresenceStatus(
            key = key,
            uid = uid,
            deviceId = prefs.deviceId,
            isActive = true,
            statusJson = statusJson
        )
        pendingWrites.add(
            FirestoreRestClient.buildPresenceWrite(session.projectId, uid, prefs.deviceId, presenceEnv)
        )

        val commitRes = FirestoreRestClient.commitWrites(session.projectId, refreshed.idToken, pendingWrites)
        return when (commitRes) {
            is FirestoreRestClient.RestResult.Err -> {
                persistVaultRecord(rec.copy(docs = updatedDocs))
                _syncStatus.value = "Queued locally (${commitRes.message})"
                _syncStatus.value
            }
            is FirestoreRestClient.RestResult.Ok -> {
                for ((docKey, rev) in pushedIds) {
                    val prev = updatedDocs[docKey] ?: continue
                    updatedDocs[docKey] = prev.copy(localDirty = false, syncedRevision = rev)
                }
                persistVaultRecord(rec.copy(docs = updatedDocs))
                _syncStatus.value = "Synced ${pushedIds.size} doc(s) at ${IstTime.formatIstTime12h(nowMs)}"
                _syncStatus.value
            }
        }
    }

    private fun mergePlaintext(docKey: String, localPlain: String?, remotePlain: String): String {
        if (localPlain == null) return remotePlain
        return when {
            docKey == "state_current" -> HabitEngine.mergeStatePayloads(
                VaultSchemas.parseStatePayload(localPlain),
                VaultSchemas.parseStatePayload(remotePlain)
            ).toJson()
            docKey == "rules_v1" -> HabitEngine.mergeRulesPayloads(
                VaultSchemas.parseRulesPayload(localPlain),
                VaultSchemas.parseRulesPayload(remotePlain)
            ).toJson()
            docKey.startsWith("log_") -> HabitEngine.mergeDailyLogPayloads(
                VaultSchemas.parseDailyLogPayload(localPlain),
                VaultSchemas.parseDailyLogPayload(remotePlain)
            ).toJson()
            else -> remotePlain
        }
    }

    fun wipeAllLocalData() {
        lock()
        vaultFile.delete()
        sparkSessionFile.delete()
        vaultDir.deleteRecursively()
        vaultRecord = null
        _dirtyCount.value = 0
        lockManager.wipeAllSecurityMetadata()
        prefs.clearAll()
        _syncStatus.value = "All local data wiped."
    }
}
