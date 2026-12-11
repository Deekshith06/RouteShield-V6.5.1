package `in`.routeshield.gnss

import org.json.JSONObject
import java.time.Instant

/** Pure-Kotlin telemetry packet formatter & NER boundary validator matching POST /api/v1/telemetry v2. */
object TelemetryPacketValidator {
    private val DEVICE_ID_REGEX = Regex("^[A-Za-z0-9_.:-]{2,64}$")
    private val VALID_CARGO = setOf("Medical", "Fuel", "Food Grains")

    fun buildTelemetryPayload(
        deviceId: String,
        seqNo: Long,
        lon: Double,
        lat: Double,
        accuracyM: Double?,
        speedMps: Double?,
        headingDeg: Double?,
        cargo: String = "Medical",
        recordedAtIso: String = Instant.now().toString(),
    ): JSONObject {
        require(DEVICE_ID_REGEX.matches(deviceId)) { "Invalid enrolled device_id format" }
        require(seqNo >= 1L) { "seq_no must be positive monotonic integer" }
        require(lon in 88.0..97.5 && lat in 21.9..29.5) { "Coordinates outside NER boundary" }
        require(cargo in VALID_CARGO) { "Unsupported cargo type" }

        return JSONObject().apply {
            put("device_id", deviceId)
            put("seq_no", seqNo)
            put("source", "android_native_gnss")
            put("position", JSONObject().apply {
                put("lon", lon)
                put("lat", lat)
            })
            if (accuracyM != null && accuracyM > 0.0) put("accuracy_m", accuracyM)
            if (speedMps != null && speedMps >= 0.0) put("speed_mps", speedMps)
            if (headingDeg != null && headingDeg in 0.0..360.0) put("heading_deg", headingDeg)
            put("cargo", cargo)
            put("recorded_at", recordedAtIso)
        }
    }
}
