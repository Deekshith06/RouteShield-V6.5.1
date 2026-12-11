package `in`.routeshield.gnss

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {
    private var bridge: GnssTelemetryBridge? = null
    private var assistantEngine: LocalAssistantEngine? = null
    private var voiceController: OfflineVoiceController? = null
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private lateinit var statusView: TextView
    private lateinit var endpointInput: EditText
    private lateinit var deviceIdInput: EditText
    private lateinit var sessionTokenInput: EditText
    private lateinit var assistantQueryInput: EditText
    private lateinit var assistantResultView: TextView

    private var listenerArmed = false
    private var lifecycleState = "CREATED"
    private var seqCounter = 1L
    private var lastPacketJson: JSONObject? = null
    private var lastUploadState = "NOT_SENT"
    private val pendingQueue = mutableListOf<JSONObject>()

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) {
            startBridge()
        } else {
            listenerArmed = false
            statusView.text = getString(R.string.status_permission_denied)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        statusView = findViewById(R.id.gnssStatusText)
        endpointInput = findViewById(R.id.telemetryEndpointInput)
        deviceIdInput = findViewById(R.id.deviceIdInput)
        sessionTokenInput = findViewById(R.id.sessionTokenInput)
        assistantQueryInput = findViewById(R.id.assistantQueryInput)
        assistantResultView = findViewById(R.id.assistantResultText)

        assistantEngine = LocalAssistantEngine(this)
        voiceController = OfflineVoiceController(this).also { it.initTts() }
        ioExecutor.execute {
            val initMsg = assistantEngine?.initialize() ?: "Unavailable"
            runOnUiThread { assistantResultView.text = initMsg }
        }

        intent.getStringExtra("server_url")?.let { endpointInput.setText(it) }
        intent.getStringExtra("device_id")?.let { deviceIdInput.setText(it) }
        intent.getStringExtra("session_token")?.let { sessionTokenInput.setText(it) }
        intent.getStringExtra("query")?.let { assistantQueryInput.setText(it) }

        findViewById<Button>(R.id.startGnssButton).setOnClickListener {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                startBridge()
            } else {
                locationPermissionLauncher.launch(Manifest.permission.ACCESS_FINE_LOCATION)
            }
        }

        findViewById<Button>(R.id.submitTelemetryButton).setOnClickListener {
            submitSampleOrLastPacket()
        }

        findViewById<Button>(R.id.exportDiagnosticsButton).setOnClickListener {
            exportDiagnosticsToStorage()
        }

        findViewById<Button>(R.id.askAssistantButton).setOnClickListener {
            askOfflineAssistant(assistantQueryInput.text.toString())
        }

        findViewById<Button>(R.id.voiceAssistantButton).setOnClickListener {
            voiceController?.startVoskListening(
                onResult = { spoken ->
                    runOnUiThread {
                        assistantQueryInput.setText(spoken)
                        askOfflineAssistant(spoken)
                    }
                },
                onError = { msg ->
                    runOnUiThread { assistantResultView.text = msg }
                },
            )
        }

        when (intent.getStringExtra("auto_action")) {
            "submit_sample" -> submitSampleOrLastPacket()
            "export_diagnostics" -> exportDiagnosticsToStorage()
            "ask_assistant" -> askOfflineAssistant(assistantQueryInput.text.toString())
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.getStringExtra("server_url")?.let { endpointInput.setText(it) }
        intent.getStringExtra("device_id")?.let { deviceIdInput.setText(it) }
        intent.getStringExtra("session_token")?.let { sessionTokenInput.setText(it) }
        when (intent.getStringExtra("auto_action")) {
            "submit_sample" -> submitSampleOrLastPacket()
            "export_diagnostics" -> exportDiagnosticsToStorage()
            "ask_assistant" -> {
                val q = intent.getStringExtra("query") ?: assistantQueryInput.text.toString()
                assistantQueryInput.setText(q)
                askOfflineAssistant(q)
            }
        }
    }

    private fun askOfflineAssistant(query: String) {
        val clean = query.trim().ifEmpty { "Find reachable hospital near Guwahati" }
        assistantResultView.text = "Querying local ONNX + SQLite FTS5..."
        val lon = lastPacketJson?.optDouble("lon", Double.NaN)?.takeIf { !it.isNaN() } ?: 91.7458
        val lat = lastPacketJson?.optDouble("lat", Double.NaN)?.takeIf { !it.isNaN() } ?: 26.1445
        ioExecutor.execute {
            val reply = assistantEngine?.ask(clean, lon, lat)
            runOnUiThread {
                if (reply == null) {
                    assistantResultView.text = "Offline assistant unavailable."
                } else {
                    assistantResultView.text = "[${reply.runtimeUsed} · intent=${reply.intent} (${String.format("%.2f", reply.confidence)}) · ${reply.latencyMs}ms · hits=${reply.hitsCount}]\n${reply.text}"
                    if (!reply.safetyBlocked && intent.getBooleanExtra("speak_reply", false)) {
                        voiceController?.speakOffline(reply.text)
                    }
                    // Write deterministic verification snapshot for ADB inspection
                    runCatching {
                        val outFile = File(File(filesDir, "diagnostics").apply { mkdirs() }, "last_assistant_reply.json")
                        outFile.writeText(JSONObject().apply {
                            put("query", clean)
                            put("intent", reply.intent)
                            put("confidence", reply.confidence)
                            put("runtimeUsed", reply.runtimeUsed)
                            put("hitsCount", reply.hitsCount)
                            put("safetyBlocked", reply.safetyBlocked)
                            put("latencyMs", reply.latencyMs)
                            put("text", reply.text)
                        }.toString(2))
                    }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        lifecycleState = "STARTED"
        if (listenerArmed && ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            startBridge()
        }
    }

    override fun onStop() {
        lifecycleState = "STOPPED"
        bridge?.stop()
        super.onStop()
    }

    override fun onDestroy() {
        lifecycleState = "DESTROYED"
        bridge?.stop()
        assistantEngine?.close()
        voiceController?.shutdown()
        ioExecutor.shutdown()
        super.onDestroy()
    }

    private fun startBridge() {
        val lm = getSystemService(LOCATION_SERVICE) as LocationManager
        if (bridge == null) {
            bridge = GnssTelemetryBridge(lm) { json ->
                lastPacketJson = runCatching { JSONObject(json) }.getOrNull()
                runOnUiThread {
                    statusView.text = getString(R.string.status_live_fmt, lifecycleState, json)
                }
            }
        }
        try {
            bridge?.start()
            listenerArmed = true
            statusView.text = getString(R.string.status_listening)
        } catch (_: SecurityException) {
            listenerArmed = false
            statusView.text = getString(R.string.status_permission_denied)
        }
    }

    private fun submitSampleOrLastPacket() {
        val endpoint = endpointInput.text.toString().trim()
        val deviceId = deviceIdInput.text.toString().trim().ifEmpty { "ANDROID-NER-01" }
        val token = sessionTokenInput.text.toString().trim()
        val lon = lastPacketJson?.optDouble("lon", Double.NaN)?.takeIf { !it.isNaN() }
            ?: intent.getDoubleExtra("test_lon", 91.7458)
        val lat = lastPacketJson?.optDouble("lat", Double.NaN)?.takeIf { !it.isNaN() }
            ?: intent.getDoubleExtra("test_lat", 26.1445)
        val seq = seqCounter++

        val payload = TelemetryPacketValidator.buildTelemetryPayload(
            deviceId = deviceId,
            seqNo = seq,
            lon = lon,
            lat = lat,
            accuracyM = lastPacketJson?.optDouble("accuracyM", 6.5) ?: 6.5,
            speedMps = 8.0,
            headingDeg = 90.0,
            cargo = "Medical",
            recordedAtIso = Instant.now().toString(),
        )
        lastPacketJson = payload
        statusView.text = getString(R.string.status_submitting_fmt, seq, endpoint)

        ioExecutor.execute {
            val res = TelemetrySessionClient.submitTelemetry(endpoint, token, payload)
            runOnUiThread {
                when (res) {
                    is TelemetryUploadResult.Success -> {
                        lastUploadState = "UPLOADED_OK(seq=${res.seqNo})"
                        statusView.text = getString(R.string.status_upload_ok_fmt, res.seqNo)
                    }
                    is TelemetryUploadResult.SessionExpired -> {
                        pendingQueue.add(payload)
                        lastUploadState = "SESSION_EXPIRED(${res.statusCode})"
                        statusView.text = getString(R.string.status_session_expired_fmt, res.statusCode, res.message)
                    }
                    is TelemetryUploadResult.NetworkError -> {
                        pendingQueue.add(payload)
                        lastUploadState = "NETWORK_FAILURE_QUEUED(q=${pendingQueue.size})"
                        statusView.text = getString(R.string.status_network_failure_fmt, pendingQueue.size, res.message)
                    }
                    is TelemetryUploadResult.Rejected -> {
                        lastUploadState = "REJECTED(${res.statusCode})"
                        statusView.text = getString(R.string.status_rejected_fmt, res.statusCode, res.message)
                    }
                }
            }
        }
    }

    private fun exportDiagnosticsToStorage() {
        val permGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val diag = JSONObject().apply {
            put("appVersion", "2.1.0-satellites")
            put("exportedAt", Instant.now().toString())
            put("lifecycleState", lifecycleState)
            put("listenerArmed", listenerArmed)
            put("fineLocationGranted", permGranted)
            put("lastUploadState", lastUploadState)
            put("queuedPackets", pendingQueue.size)
            put("lastPacket", lastPacketJson ?: JSONObject.NULL)
            put("nativeGnss", bridge?.buildNativeSnapshot() ?: JSONObject().apply {
                put("satellites", JSONArray())
                put("rawMeasurementCount", 0)
                put("note", "GNSS listener not started yet")
            })
            put("queuePreview", JSONArray(pendingQueue.takeLast(5)))
        }
        val outDir = File(filesDir, "diagnostics").apply { mkdirs() }
        val outFile = File(outDir, "routeshield_gnss_diagnostics.json")
        outFile.writeText(diag.toString(2))
        statusView.text = getString(R.string.status_export_ok_fmt, outFile.absolutePath, outFile.length(), lastUploadState)
    }
}
