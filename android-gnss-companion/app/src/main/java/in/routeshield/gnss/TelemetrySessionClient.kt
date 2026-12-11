package `in`.routeshield.gnss

import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

sealed class TelemetryUploadResult {
    data class Success(val seqNo: Long, val responseBody: String) : TelemetryUploadResult()
    data class SessionExpired(val statusCode: Int, val message: String) : TelemetryUploadResult()
    data class Rejected(val statusCode: Int, val message: String) : TelemetryUploadResult()
    data class NetworkError(val message: String) : TelemetryUploadResult()
}

/**
 * Pure Android stdlib HTTP/HTTPS uploader for POST /api/v1/telemetry.
 * Uses platform default TLS TrustManager and HostnameVerifier (never disables certificate checks).
 */
object TelemetrySessionClient {
    fun validateEndpointUrl(rawUrl: String): URL {
        val uri = URI(rawUrl.trim())
        val scheme = (uri.scheme ?: "").lowercase()
        val host = (uri.host ?: "").lowercase()
        if (scheme == "https") {
            return uri.toURL()
        }
        val isLocalDev = scheme == "http" && (host == "10.0.2.2" || host == "127.0.0.1" || host == "localhost")
        require(isLocalDev) { "Insecure http:// endpoint rejected; require https:// (or emulator 10.0.2.2 loopback)" }
        return uri.toURL()
    }

    fun submitTelemetry(
        endpointUrl: String,
        sessionToken: String,
        payload: JSONObject,
        connectionFactory: (URL) -> HttpURLConnection = { url -> url.openConnection() as HttpURLConnection },
    ): TelemetryUploadResult {
        if (sessionToken.isBlank()) {
            return TelemetryUploadResult.SessionExpired(401, "Missing operator session token")
        }
        val targetUrl = try {
            validateEndpointUrl(endpointUrl)
        } catch (err: IllegalArgumentException) {
            return TelemetryUploadResult.Rejected(400, err.message ?: "Invalid endpoint URL")
        }

        val conn = try {
            connectionFactory(targetUrl)
        } catch (err: IOException) {
            return TelemetryUploadResult.NetworkError(err.message ?: "Connection setup failed")
        }

        return try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 5000
            conn.readTimeout = 8000
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("X-Session-Token", sessionToken.trim())

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
            }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use(BufferedReader::readText) ?: ""

            when {
                code in 200..299 -> TelemetryUploadResult.Success(payload.optLong("seq_no", 0L), body)
                code == 401 || code == 403 -> TelemetryUploadResult.SessionExpired(code, body.ifBlank { "Session expired ($code)" })
                else -> TelemetryUploadResult.Rejected(code, body.ifBlank { "HTTP $code" })
            }
        } catch (err: IOException) {
            TelemetryUploadResult.NetworkError(err.message ?: "Network I/O error")
        } finally {
            conn.disconnect()
        }
    }
}
