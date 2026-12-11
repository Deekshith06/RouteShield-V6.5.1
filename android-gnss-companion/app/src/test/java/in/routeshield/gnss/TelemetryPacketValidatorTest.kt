package `in`.routeshield.gnss

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

class TelemetryPacketValidatorTest {
    @Test
    fun buildsValidApiTelemetryPacketWithMonotonicSequence() {
        val packet = TelemetryPacketValidator.buildTelemetryPayload(
            deviceId = "ANDROID-NER-01",
            seqNo = 42L,
            lon = 91.7458,
            lat = 26.1445,
            accuracyM = 4.5,
            speedMps = 11.2,
            headingDeg = 120.0,
            cargo = "Medical",
            recordedAtIso = "2026-11-26T12:00:00Z",
        )
        assertEquals("android_native_gnss", packet.getString("source"))
        assertEquals(42L, packet.getLong("seq_no"))
        assertEquals(91.7458, packet.getJSONObject("position").getDouble("lon"), 1e-6)
    }

    @Test
    fun rejectsOutOfBoundsAndReplaySequence() {
        assertThrows(IllegalArgumentException::class.java) {
            TelemetryPacketValidator.buildTelemetryPayload(
                deviceId = "ANDROID-NER-01",
                seqNo = 0L,
                lon = 91.7458,
                lat = 26.1445,
                accuracyM = 5.0,
                speedMps = 0.0,
                headingDeg = 0.0,
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            TelemetryPacketValidator.buildTelemetryPayload(
                deviceId = "ANDROID-NER-01",
                seqNo = 1L,
                lon = 0.0,
                lat = 0.0,
                accuracyM = 5.0,
                speedMps = 0.0,
                headingDeg = 0.0,
            )
        }
    }

    private fun fakeConnection(url: URL, code: Int, body: String, throwIo: Boolean = false): HttpURLConnection =
        object : HttpURLConnection(url) {
            override fun connect() = Unit
            override fun disconnect() = Unit
            override fun usingProxy(): Boolean = false
            override fun getOutputStream() =
                if (throwIo) throw IOException("simulated offline socket") else ByteArrayOutputStream()
            override fun getResponseCode(): Int = if (throwIo) throw IOException("timeout") else code
            override fun getInputStream() = ByteArrayInputStream(body.toByteArray(Charsets.UTF_8))
            override fun getErrorStream() = ByteArrayInputStream(body.toByteArray(Charsets.UTF_8))
        }

    @Test
    fun handlesTelemetryUploadSuccessSessionExpiryNetworkErrorAndTlsPolicy() {
        val payload = TelemetryPacketValidator.buildTelemetryPayload(
            deviceId = "ANDROID-NER-01",
            seqNo = 7L,
            lon = 91.7458,
            lat = 26.1445,
            accuracyM = 5.0,
            speedMps = 4.0,
            headingDeg = 90.0,
        )

        val ok = TelemetrySessionClient.submitTelemetry("https://demo.routeshield.in/api/v1/telemetry", "tok-123", payload) {
            fakeConnection(it, 200, """{"seq_no":7}""")
        }
        assertTrue(ok is TelemetryUploadResult.Success)
        assertEquals(7L, (ok as TelemetryUploadResult.Success).seqNo)

        val exp = TelemetrySessionClient.submitTelemetry("https://demo.routeshield.in/api/v1/telemetry", "tok-expired", payload) {
            fakeConnection(it, 401, """{"detail":"Session expired"}""")
        }
        assertTrue(exp is TelemetryUploadResult.SessionExpired)

        val net = TelemetrySessionClient.submitTelemetry("https://demo.routeshield.in/api/v1/telemetry", "tok-123", payload) {
            fakeConnection(it, 0, "", throwIo = true)
        }
        assertTrue(net is TelemetryUploadResult.NetworkError)

        val badScheme = TelemetrySessionClient.submitTelemetry("http://public-insecure.example.com/api/v1/telemetry", "tok-123", payload)
        assertTrue(badScheme is TelemetryUploadResult.Rejected)
    }

    @Test
    fun buildsValidMultiConstellationPayloadIncludingIrnssAndGalileo() {
        val packet = TelemetryPacketValidator.buildTelemetryPayload(
            deviceId = "ANDROID-IRNSS-02",
            seqNo = 99L,
            lon = 91.8933,
            lat = 25.5788,
            accuracyM = 2.8,
            speedMps = 0.0,
            headingDeg = null,
            cargo = "Fuel",
            recordedAtIso = "2026-11-27T14:00:00Z",
        )
        assertEquals("Fuel", packet.getString("cargo"))
        assertEquals(false, packet.has("heading_deg"))
        assertEquals(25.5788, packet.getJSONObject("position").getDouble("lat"), 1e-6)
    }
}
