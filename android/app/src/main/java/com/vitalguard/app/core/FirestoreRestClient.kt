package com.vitalguard.app.core

import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * Pure-JVM Zero-SDK Firebase Auth + Firestore REST v1 Client.
 * Uses HttpURLConnection so Android builds never require google-services.json, Play Services,
 * or Firebase Analytics SDKs. Strictly aligns to /home/antigravity/vitalguard/firestore.rules:
 *  - POST :commit with updateTransforms REQUEST_TIME server timestamps
 *  - currentDocument: { exists: false } on meta/profile create
 *  - updateMask preserving immutable createdAt on meta/profile update
 *  - Exact 8 / 9 / 4(+2) key allowlists
 */
object FirestoreRestClient {
    const val FIRESTORE_API_BASE = "https://firestore.googleapis.com/v1"
    const val AUTH_API_BASE = "https://identitytoolkit.googleapis.com/v1"
    const val TOKEN_API_BASE = "https://securetoken.googleapis.com/v1"
    const val MAX_COMMIT_OPS = 500

    data class SparkConfig(
        val apiKey: String,
        val projectId: String
    ) {
        fun isConfigured(): Boolean =
            apiKey.trim().isNotEmpty() && Regex("^[a-z0-9-]+$").matches(projectId.trim())
    }

    data class AuthSession(
        val uid: String,
        val email: String?,
        val idToken: String,
        val refreshToken: String,
        val expiresInSec: Long
    )

    data class RemoteDoc(
        val id: String,
        val name: String,
        val fields: Map<String, Any?>,
        val createTime: String?,
        val updateTime: String?
    )

    sealed class RestResult<out T> {
        data class Ok<T>(val value: T) : RestResult<T>()
        data class Err(
            val code: String,
            val message: String,
            val httpStatus: Int = 0,
            val retryable: Boolean = false
        ) : RestResult<Nothing>()
    }

    // ------------------------------------------------------------------
    // Firestore REST v1 Value Encoding / Decoding
    // ------------------------------------------------------------------

    fun toFirestoreValue(value: Any?): Map<String, Any?> = when (value) {
        null -> linkedMapOf("nullValue" to null)
        is Boolean -> linkedMapOf("booleanValue" to value)
        is Int -> linkedMapOf("integerValue" to value.toString())
        is Long -> linkedMapOf("integerValue" to value.toString())
        is Short -> linkedMapOf("integerValue" to value.toInt().toString())
        is Byte -> linkedMapOf("integerValue" to value.toInt().toString())
        is Double -> linkedMapOf("doubleValue" to value)
        is Float -> linkedMapOf("doubleValue" to value.toDouble())
        is String -> linkedMapOf("stringValue" to value)
        is List<*> -> linkedMapOf(
            "arrayValue" to linkedMapOf("values" to value.map { toFirestoreValue(it) })
        )
        is Map<*, *> -> {
            val nested = LinkedHashMap<String, Any?>()
            for ((k, v) in value) {
                nested[k.toString()] = toFirestoreValue(v)
            }
            linkedMapOf("mapValue" to linkedMapOf("fields" to nested))
        }
        else -> throw IllegalArgumentException("Unsupported Firestore value type: ${value::class.java.name}")
    }

    fun toFirestoreFields(map: Map<String, Any?>): LinkedHashMap<String, Any?> {
        val out = LinkedHashMap<String, Any?>()
        for ((k, v) in map) {
            out[k] = toFirestoreValue(v)
        }
        return out
    }

    @Suppress("UNCHECKED_CAST")
    fun fromFirestoreValue(field: Map<String, Any?>): Any? = when {
        field.containsKey("nullValue") -> null
        field.containsKey("booleanValue") -> field["booleanValue"] as? Boolean ?: false
        field.containsKey("integerValue") -> field["integerValue"]?.toString()?.toLongOrNull() ?: 0L
        field.containsKey("doubleValue") -> (field["doubleValue"] as? Number)?.toDouble() ?: 0.0
        field.containsKey("stringValue") -> field["stringValue"]?.toString() ?: ""
        field.containsKey("timestampValue") -> field["timestampValue"]?.toString() ?: ""
        field.containsKey("arrayValue") -> {
            val av = field["arrayValue"] as? Map<String, Any?>
            val vals = av?.get("values") as? List<Any?> ?: emptyList()
            vals.mapNotNull { (it as? Map<String, Any?>)?.let { m -> fromFirestoreValue(m) } }
        }
        field.containsKey("mapValue") -> {
            val mv = field["mapValue"] as? Map<String, Any?>
            val f = mv?.get("fields") as? Map<String, Any?> ?: emptyMap()
            fromFirestoreFields(f)
        }
        else -> null
    }

    @Suppress("UNCHECKED_CAST")
    fun fromFirestoreFields(fields: Map<String, Any?>): LinkedHashMap<String, Any?> {
        val out = LinkedHashMap<String, Any?>()
        for ((k, v) in fields) {
            val fm = v as? Map<String, Any?> ?: continue
            out[k] = fromFirestoreValue(fm)
        }
        return out
    }

    fun buildDocName(projectId: String, docPath: String): String {
        val cleanProject = projectId.trim()
        val cleanPath = docPath.trimStart('/')
        require(Regex("^[a-z0-9-]+$").matches(cleanProject)) { "Invalid Firebase projectId." }
        require(cleanPath.isNotEmpty() && !cleanPath.contains("..") && !cleanPath.any { it.isWhitespace() }) {
            "Invalid Firestore document path."
        }
        require(!Regex("^users/[^/]+$").matches(cleanPath)) {
            "Direct access to parent /users/{uid} document is forbidden by firestore.rules."
        }
        return "projects/$cleanProject/databases/(default)/documents/$cleanPath"
    }

    // ------------------------------------------------------------------
    // Commit Write Builders (testable 100% offline!)
    // ------------------------------------------------------------------

    fun buildProfileCreateWrite(
        projectId: String,
        uid: String,
        profile: VaultSchemas.ProfileEnvelope
    ): LinkedHashMap<String, Any?> {
        val check = VaultSchemas.validateProfileDoc(profile)
        require(check.valid) { "Invalid meta/profile create: ${check.errors.joinToString(" ")}" }
        return linkedMapOf(
            "update" to linkedMapOf(
                "name" to buildDocName(projectId, "users/$uid/meta/profile"),
                "fields" to toFirestoreFields(profile.toClientMap())
            ),
            "updateTransforms" to listOf(
                linkedMapOf("fieldPath" to "createdAt", "setToServerValue" to "REQUEST_TIME"),
                linkedMapOf("fieldPath" to "updatedAt", "setToServerValue" to "REQUEST_TIME")
            ),
            "currentDocument" to linkedMapOf("exists" to false)
        )
    }

    fun buildProfileUpdateWrite(
        projectId: String,
        uid: String,
        profile: VaultSchemas.ProfileEnvelope
    ): LinkedHashMap<String, Any?> {
        val check = VaultSchemas.validateProfileDoc(profile)
        require(check.valid) { "Invalid meta/profile update: ${check.errors.joinToString(" ")}" }
        return linkedMapOf(
            "update" to linkedMapOf(
                "name" to buildDocName(projectId, "users/$uid/meta/profile"),
                "fields" to toFirestoreFields(profile.toClientMap())
            ),
            "updateMask" to linkedMapOf(
                "fieldPaths" to listOf(
                    "schemaVersion", "kdf", "iter", "saltB64", "verifierIvB64", "verifierCiphertextB64"
                )
            ),
            "updateTransforms" to listOf(
                linkedMapOf("fieldPath" to "updatedAt", "setToServerValue" to "REQUEST_TIME")
            ),
            "currentDocument" to linkedMapOf("exists" to true)
        )
    }

    fun buildVaultDocWrite(
        projectId: String,
        uid: String,
        docId: String,
        envelope: VaultSchemas.VaultDocEnvelope,
        previousRevision: Long? = null,
        updateTime: String? = null
    ): LinkedHashMap<String, Any?> {
        val check = VaultSchemas.validateVaultDoc(envelope, docId = docId, previousRevision = previousRevision)
        require(check.valid) { "Invalid vault doc $docId: ${check.errors.joinToString(" ")}" }
        val write = linkedMapOf<String, Any?>(
            "update" to linkedMapOf(
                "name" to buildDocName(projectId, "users/$uid/vault/$docId"),
                "fields" to toFirestoreFields(envelope.toClientMap())
            ),
            "updateTransforms" to listOf(
                linkedMapOf("fieldPath" to "updatedAt", "setToServerValue" to "REQUEST_TIME")
            )
        )
        if (updateTime != null) {
            write["currentDocument"] = linkedMapOf("updateTime" to updateTime)
        }
        return write
    }

    fun buildPresenceWrite(
        projectId: String,
        uid: String,
        deviceId: String,
        envelope: VaultSchemas.PresenceEnvelope
    ): LinkedHashMap<String, Any?> {
        val check = VaultSchemas.validatePresenceDoc(envelope, deviceId = deviceId)
        require(check.valid) { "Invalid presence doc $deviceId: ${check.errors.joinToString(" ")}" }
        return linkedMapOf(
            "update" to linkedMapOf(
                "name" to buildDocName(projectId, "users/$uid/presence/$deviceId"),
                "fields" to toFirestoreFields(envelope.toClientMap())
            ),
            "updateTransforms" to listOf(
                linkedMapOf("fieldPath" to "activeAt", "setToServerValue" to "REQUEST_TIME")
            )
        )
    }

    fun buildDeleteWrite(projectId: String, docPath: String): LinkedHashMap<String, Any?> =
        linkedMapOf("delete" to buildDocName(projectId, docPath))

    fun serializeCommitBody(writes: List<Map<String, Any?>>): String =
        MiniJson.stringify(linkedMapOf("writes" to writes))

    // ------------------------------------------------------------------
    // Spark Config JSON Parser
    // ------------------------------------------------------------------

    fun parseSparkConfigJson(raw: String): SparkConfig? {
        return try {
            val map = MiniJson.parseObject(raw)
            val apiKey = (map["apiKey"] as? String)?.trim().orEmpty()
            val projectId = (map["projectId"] as? String)?.trim().orEmpty()
            val cfg = SparkConfig(apiKey = apiKey, projectId = projectId)
            if (cfg.isConfigured()) cfg else null
        } catch (_: Exception) {
            null
        }
    }

    // ------------------------------------------------------------------
    // Firebase Auth REST Endpoints
    // ------------------------------------------------------------------

    fun signUp(apiKey: String, email: String, password: String): RestResult<AuthSession> {
        if (apiKey.isBlank()) return RestResult.Err("not_configured", "Firebase apiKey is missing.")
        val url = "$AUTH_API_BASE/accounts:signUp?key=${urlEncode(apiKey)}"
        val payload = MiniJson.stringify(
            linkedMapOf("email" to email, "password" to password, "returnSecureToken" to true)
        )
        return when (val resp = executeHttp("POST", url, "application/json", payload, null)) {
            is RestResult.Err -> resp
            is RestResult.Ok -> parseAuthResponse(resp.value)
        }
    }

    fun signInWithPassword(apiKey: String, email: String, password: String): RestResult<AuthSession> {
        if (apiKey.isBlank()) return RestResult.Err("not_configured", "Firebase apiKey is missing.")
        val url = "$AUTH_API_BASE/accounts:signInWithPassword?key=${urlEncode(apiKey)}"
        val payload = MiniJson.stringify(
            linkedMapOf("email" to email, "password" to password, "returnSecureToken" to true)
        )
        return when (val resp = executeHttp("POST", url, "application/json", payload, null)) {
            is RestResult.Err -> resp
            is RestResult.Ok -> parseAuthResponse(resp.value)
        }
    }

    fun refreshIdToken(apiKey: String, refreshToken: String): RestResult<AuthSession> {
        if (apiKey.isBlank()) return RestResult.Err("not_configured", "Firebase apiKey is missing.")
        val url = "$TOKEN_API_BASE/token?key=${urlEncode(apiKey)}"
        val body = "grant_type=refresh_token&refresh_token=${urlEncode(refreshToken)}"
        return when (val resp = executeHttp("POST", url, "application/x-www-form-urlencoded", body, null)) {
            is RestResult.Err -> resp
            is RestResult.Ok -> {
                val map = try {
                    MiniJson.parseObject(resp.value)
                } catch (_: Exception) {
                    return RestResult.Err("bad_response", "Invalid token refresh response.")
                }
                RestResult.Ok(
                    AuthSession(
                        uid = map["user_id"]?.toString().orEmpty(),
                        email = null,
                        idToken = map["id_token"]?.toString().orEmpty(),
                        refreshToken = map["refresh_token"]?.toString().orEmpty(),
                        expiresInSec = map["expires_in"]?.toString()?.toLongOrNull() ?: 3600L
                    )
                )
            }
        }
    }

    private fun parseAuthResponse(body: String): RestResult<AuthSession> {
        val map = try {
            MiniJson.parseObject(body)
        } catch (_: Exception) {
            return RestResult.Err("bad_response", "Invalid Firebase Auth JSON response.")
        }
        return RestResult.Ok(
            AuthSession(
                uid = map["localId"]?.toString().orEmpty(),
                email = map["email"]?.toString(),
                idToken = map["idToken"]?.toString().orEmpty(),
                refreshToken = map["refreshToken"]?.toString().orEmpty(),
                expiresInSec = map["expiresIn"]?.toString()?.toLongOrNull() ?: 3600L
            )
        )
    }

    // ------------------------------------------------------------------
    // Firestore REST v1 Operations
    // ------------------------------------------------------------------

    @Suppress("UNCHECKED_CAST")
    fun getDoc(projectId: String, idToken: String, docPath: String): RestResult<RemoteDoc?> {
        val name = try {
            buildDocName(projectId, docPath)
        } catch (e: Exception) {
            return RestResult.Err("forbidden_path", e.message ?: "Forbidden path")
        }
        val url = "$FIRESTORE_API_BASE/$name"
        return when (val resp = executeHttp("GET", url, null, null, idToken)) {
            is RestResult.Err -> if (resp.httpStatus == 404) RestResult.Ok(null) else resp
            is RestResult.Ok -> {
                val map = try {
                    MiniJson.parseObject(resp.value)
                } catch (_: Exception) {
                    return RestResult.Err("bad_response", "Malformed Firestore doc JSON.")
                }
                val docName = map["name"]?.toString().orEmpty()
                val rawFields = map["fields"] as? Map<String, Any?> ?: emptyMap()
                RestResult.Ok(
                    RemoteDoc(
                        id = docName.substringAfterLast('/'),
                        name = docName,
                        fields = fromFirestoreFields(rawFields),
                        createTime = map["createTime"] as? String,
                        updateTime = map["updateTime"] as? String
                    )
                )
            }
        }
    }

    @Suppress("UNCHECKED_CAST")
    fun listCollection(
        projectId: String,
        idToken: String,
        collectionPath: String,
        pageSize: Int = 200
    ): RestResult<List<RemoteDoc>> {
        val clean = collectionPath.trimStart('/')
        if (!Regex("^users/[^/]+/(vault|presence)$").matches(clean)) {
            return RestResult.Err(
                "forbidden_path",
                "Only users/{uid}/vault and users/{uid}/presence may be listed under firestore.rules."
            )
        }
        val results = ArrayList<RemoteDoc>()
        var pageToken = ""
        do {
            val tokenParam = if (pageToken.isNotEmpty()) "&pageToken=${urlEncode(pageToken)}" else ""
            val url = "$FIRESTORE_API_BASE/projects/${urlEncode(projectId)}/databases/(default)/documents/$clean?pageSize=$pageSize$tokenParam"
            when (val resp = executeHttp("GET", url, null, null, idToken)) {
                is RestResult.Err -> return resp
                is RestResult.Ok -> {
                    val map = try {
                        MiniJson.parseObject(resp.value)
                    } catch (_: Exception) {
                        return RestResult.Err("bad_response", "Malformed Firestore list JSON.")
                    }
                    val docs = map["documents"] as? List<Any?> ?: emptyList()
                    for (raw in docs) {
                        val dm = raw as? Map<String, Any?> ?: continue
                        val docName = dm["name"]?.toString().orEmpty()
                        val rawFields = dm["fields"] as? Map<String, Any?> ?: emptyMap()
                        results.add(
                            RemoteDoc(
                                id = docName.substringAfterLast('/'),
                                name = docName,
                                fields = fromFirestoreFields(rawFields),
                                createTime = dm["createTime"] as? String,
                                updateTime = dm["updateTime"] as? String
                            )
                        )
                    }
                    pageToken = (map["nextPageToken"] as? String).orEmpty()
                }
            }
        } while (pageToken.isNotEmpty())
        return RestResult.Ok(results)
    }

    fun commitWrites(
        projectId: String,
        idToken: String,
        writes: List<Map<String, Any?>>
    ): RestResult<Int> {
        if (writes.isEmpty()) return RestResult.Ok(0)
        val url = "$FIRESTORE_API_BASE/projects/${urlEncode(projectId)}/databases/(default)/documents:commit"
        var committed = 0
        var offset = 0
        while (offset < writes.size) {
            val end = minOf(offset + MAX_COMMIT_OPS, writes.size)
            val chunk = writes.subList(offset, end)
            val body = serializeCommitBody(chunk)
            when (val resp = executeHttp("POST", url, "application/json", body, idToken)) {
                is RestResult.Err -> return resp
                is RestResult.Ok -> committed += chunk.size
            }
            offset = end
        }
        return RestResult.Ok(committed)
    }

    private fun urlEncode(value: String): String =
        URLEncoder.encode(value, StandardCharsets.UTF_8.name())

    private fun executeHttp(
        method: String,
        urlString: String,
        contentType: String?,
        body: String?,
        bearerToken: String?
    ): RestResult<String> {
        var conn: HttpURLConnection? = null
        return try {
            val url = URI.create(urlString).toURL()
            if (url.protocol != "https") {
                return RestResult.Err("insecure_protocol", "Refusing non-HTTPS Firebase request.")
            }
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 8_000
                readTimeout = 10_000
                useCaches = false
                if (bearerToken != null) {
                    setRequestProperty("Authorization", "Bearer $bearerToken")
                }
                if (contentType != null) {
                    setRequestProperty("Content-Type", contentType)
                }
                if (body != null) {
                    doOutput = true
                    outputStream.use { out ->
                        out.write(body.toByteArray(StandardCharsets.UTF_8))
                    }
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = if (stream != null) {
                BufferedReader(InputStreamReader(stream, StandardCharsets.UTF_8)).use { it.readText() }
            } else {
                ""
            }
            if (code in 200..299) {
                RestResult.Ok(text)
            } else {
                val errMsg = extractErrorMessage(text, code)
                val errCode = when (code) {
                    401 -> "auth_expired"
                    403 -> "permission_denied"
                    404 -> "not_found"
                    409 -> "conflict"
                    else -> "http_error"
                }
                RestResult.Err(errCode, errMsg, httpStatus = code, retryable = code == 429 || code >= 500)
            }
        } catch (e: Exception) {
            RestResult.Err(
                code = "network_offline",
                message = "Offline or Firebase unreachable. Continuing locally.",
                httpStatus = 0,
                retryable = true
            )
        } finally {
            conn?.disconnect()
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun extractErrorMessage(body: String, httpCode: Int): String {
        return try {
            val map = MiniJson.parseObject(body)
            val err = map["error"] as? Map<String, Any?>
            (err?.get("message") as? String) ?: "HTTP $httpCode"
        } catch (_: Exception) {
            "HTTP $httpCode"
        }
    }
}
