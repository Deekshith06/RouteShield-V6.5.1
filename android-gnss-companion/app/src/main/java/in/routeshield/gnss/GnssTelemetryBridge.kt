package `in`.routeshield.gnss

import android.Manifest
import android.annotation.SuppressLint
import android.location.GnssMeasurementsEvent
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.RequiresPermission
import org.json.JSONArray
import org.json.JSONObject

/**
 * Native Android GNSS Companion Bridge.
 *
 * Captures genuine Android hardware GNSS constellation status (`GnssStatus.Callback`) and raw
 * measurements (`GnssMeasurementsEvent.Callback`) alongside fused/GNSS locations, tagging packets
 * as `source = "android_native_gnss"` with individual satellite PRN/SVID, constellation,
 * elevation, azimuth, C/N0, used-in-fix flags, TTFF, and measurement timestamps.
 *
 * Never fabricates satellites: when hardware measurements are absent (indoor/emulator), observed
 * satellites remain an empty list with exact availability metadata.
 */
class GnssTelemetryBridge(
    private val locationManager: LocationManager,
    private val onPacket: (String) -> Unit,
) {
    private var lastConstellationSummary: JSONObject = JSONObject()
    private var lastSatellitesArray: JSONArray = JSONArray()
    private var lastMeasurementCount: Int = 0
    private var lastMeasurementTimestampMs: Long? = null
    private var startedAtMs: Long? = null
    private var ttffMs: Long? = null
    private var started = false

    private fun constellationName(type: Int): String = when (type) {
        GnssStatus.CONSTELLATION_GPS -> "GPS"
        GnssStatus.CONSTELLATION_GLONASS -> "GLONASS"
        GnssStatus.CONSTELLATION_GALILEO -> "GALILEO"
        GnssStatus.CONSTELLATION_BEIDOU -> "BEIDOU"
        GnssStatus.CONSTELLATION_QZSS -> "QZSS"
        GnssStatus.CONSTELLATION_SBAS -> "SBAS"
        GnssStatus.CONSTELLATION_IRNSS -> "IRNSS"
        else -> "UNKNOWN"
    }

    private val gnssStatusCallback = object : GnssStatus.Callback() {
        override fun onFirstFix(ttffMillis: Int) {
            if (ttffMillis >= 0) {
                ttffMs = ttffMillis.toLong()
            }
        }

        override fun onSatelliteStatusChanged(status: GnssStatus) {
            var usedCount = 0
            var navicVisible = 0
            var navicUsed = 0
            val cn0List = mutableListOf<Double>()
            val satArr = JSONArray()
            val observedConstellations = linkedSetOf<String>()

            for (i in 0 until status.satelliteCount) {
                val cName = constellationName(status.getConstellationType(i))
                observedConstellations.add(cName)
                val used = status.usedInFix(i)
                if (used) usedCount += 1
                if (cName == "IRNSS") {
                    navicVisible += 1
                    if (used) navicUsed += 1
                }
                val cn0 = status.getCn0DbHz(i).toDouble()
                cn0List.add(cn0)

                satArr.put(
                    JSONObject().apply {
                        put("svid", status.getSvid(i))
                        put("constellation", cName)
                        put("azimuthDeg", status.getAzimuthDegrees(i).toDouble())
                        put("elevationDeg", status.getElevationDegrees(i).toDouble())
                        put("cn0DbHz", cn0)
                        put("usedInFix", used)
                        put("hasEphemeris", status.hasEphemerisData(i))
                        put("hasAlmanac", status.hasAlmanacData(i))
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && status.hasCarrierFrequencyHz(i)) {
                            put("carrierFreqHz", status.getCarrierFrequencyHz(i).toDouble())
                        }
                    },
                )
            }

            lastSatellitesArray = satArr
            lastMeasurementTimestampMs = System.currentTimeMillis()
            val meanCn0 = if (cn0List.isNotEmpty()) cn0List.average() else JSONObject.NULL
            lastConstellationSummary = JSONObject().apply {
                put("satellitesVisible", status.satelliteCount)
                put("satellitesUsedInFix", usedCount)
                put("irnssNavicVisible", navicVisible)
                put("irnssNavicUsed", navicUsed)
                put("meanCn0DbHz", meanCn0)
                put("observedConstellations", JSONArray(observedConstellations.toList()))
            }
        }
    }

    private val measurementsCallback = object : GnssMeasurementsEvent.Callback() {
        override fun onGnssMeasurementsReceived(eventArgs: GnssMeasurementsEvent) {
            lastMeasurementCount = eventArgs.measurements.size
            lastMeasurementTimestampMs = System.currentTimeMillis()
        }
    }

    private val locationListener = LocationListener { location: Location ->
        if (ttffMs == null && startedAtMs != null) {
            ttffMs = (System.currentTimeMillis() - startedAtMs!!).coerceAtLeast(0L)
        }
        val payload = JSONObject().apply {
            put("source", "android_native_gnss")
            put("provider", location.provider ?: "gps")
            put("lon", location.longitude)
            put("lat", location.latitude)
            put("accuracyM", location.accuracy.toDouble())
            put("altitudeM", if (location.hasAltitude()) location.altitude else JSONObject.NULL)
            put("speedMps", if (location.hasSpeed()) location.speed.toDouble() else JSONObject.NULL)
            put("headingDeg", if (location.hasBearing()) location.bearing.toDouble() else JSONObject.NULL)
            put("timestampMs", location.time)
            put("rawMeasurementCount", lastMeasurementCount)
            put("measurementTimestampMs", lastMeasurementTimestampMs ?: location.time)
            put("ttffMs", ttffMs ?: JSONObject.NULL)
            put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
            put("gnssStatus", lastConstellationSummary)
            put("satellites", lastSatellitesArray)
        }
        onPacket(payload.toString())
    }

    fun buildNativeSnapshot(): JSONObject {
        val supported = JSONArray()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val caps = locationManager.gnssCapabilities
            if (caps.hasMeasurements()) supported.put("RAW_MEASUREMENTS")
            if (caps.hasNavigationMessages()) supported.put("NAV_MESSAGES")
        }
        return JSONObject().apply {
            put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
            put("sdkInt", Build.VERSION.SDK_INT)
            put("gnssYearOfHardware", if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) locationManager.gnssYearOfHardware else JSONObject.NULL)
            put("rawMeasurementCount", lastMeasurementCount)
            put("measurementTimestampMs", lastMeasurementTimestampMs ?: JSONObject.NULL)
            put("ttffMs", ttffMs ?: JSONObject.NULL)
            put("capabilities", supported)
            put("summary", lastConstellationSummary)
            put("satellites", lastSatellitesArray)
        }
    }

    @SuppressLint("MissingPermission")
    @RequiresPermission(Manifest.permission.ACCESS_FINE_LOCATION)
    fun start(minTimeMs: Long = 1000L, minDistanceM: Float = 1.0f) {
        if (started) return
        startedAtMs = System.currentTimeMillis()
        ttffMs = null
        val handler = Handler(Looper.getMainLooper())
        locationManager.registerGnssStatusCallback(gnssStatusCallback, handler)
        locationManager.registerGnssMeasurementsCallback(measurementsCallback, handler)
        locationManager.requestLocationUpdates(
            LocationManager.GPS_PROVIDER,
            minTimeMs,
            minDistanceM,
            locationListener,
            Looper.getMainLooper(),
        )
        started = true
    }

    fun stop() {
        if (!started) return
        locationManager.unregisterGnssStatusCallback(gnssStatusCallback)
        locationManager.unregisterGnssMeasurementsCallback(measurementsCallback)
        locationManager.removeUpdates(locationListener)
        started = false
    }
}
