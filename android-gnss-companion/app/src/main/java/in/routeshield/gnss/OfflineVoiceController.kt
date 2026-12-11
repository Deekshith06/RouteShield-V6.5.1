package `in`.routeshield.gnss

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.tts.TextToSpeech
import androidx.core.content.ContextCompat
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.RecognitionListener
import org.vosk.android.SpeechService
import java.io.File
import java.util.Locale

data class OfflineVoiceCapability(
    val voskModelInstalled: Boolean,
    val voskModelDir: String,
    val ttsInitialized: Boolean,
    val micPermissionGranted: Boolean,
    val detail: String,
)

/**
 * Genuine Android Offline Voice Controller (Vosk SpeechService + Native Offline TextToSpeech).
 *
 * Strictly verifies whether user-consented Vosk acoustic model directory (`filesDir/vosk-model-small-en-in`)
 * and native offline TTS voices exist; never simulates microphone recognition when absent.
 */
class OfflineVoiceController(private val context: Context) {
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var speechService: SpeechService? = null
    private var voskModel: Model? = null

    fun initTts(onReady: (Boolean) -> Unit = {}) {
        if (tts != null) {
            onReady(ttsReady)
            return
        }
        tts = TextToSpeech(context.applicationContext) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
            if (ttsReady) {
                tts?.language = Locale("en", "IN")
            }
            onReady(ttsReady)
        }
    }

    fun inspectCapabilities(): OfflineVoiceCapability {
        val modelDir = File(context.filesDir, "vosk-model-small-en-in")
        val modelInstalled = modelDir.isDirectory && File(modelDir, "conf/model.conf").isFile
        val micGranted = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        return OfflineVoiceCapability(
            voskModelInstalled = modelInstalled,
            voskModelDir = modelDir.absolutePath,
            ttsInitialized = ttsReady,
            micPermissionGranted = micGranted,
            detail = when {
                !micGranted -> "Microphone permission not granted."
                !modelInstalled -> "Optional Vosk offline EN-IN model not downloaded yet (${modelDir.name})."
                else -> "Offline Vosk STT + Android TTS ready."
            },
        )
    }

    fun speakOffline(text: String): Boolean {
        val engine = tts ?: return false
        if (!ttsReady) return false
        val params = Bundle().apply {
            // Restrict synthesis to local device voices when offline
            putString(TextToSpeech.Engine.KEY_FEATURE_NETWORK_SYNTHESIS, "false")
        }
        return engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, "routeshield-offline-tts") == TextToSpeech.SUCCESS
    }

    fun startVoskListening(onResult: (String) -> Unit, onError: (String) -> Unit): Boolean {
        val cap = inspectCapabilities()
        if (!cap.micPermissionGranted) {
            onError("Microphone permission required for offline speech capture.")
            return false
        }
        if (!cap.voskModelInstalled) {
            onError("Offline Vosk speech pack not installed on device; type query or push model pack.")
            return false
        }
        return runCatching {
            val model = voskModel ?: Model(cap.voskModelDir).also { voskModel = it }
            val recognizer = Recognizer(model, 16000.0f)
            val service = SpeechService(recognizer, 16000.0f)
            speechService = service
            service.startListening(object : RecognitionListener {
                override fun onPartialResult(hypothesis: String?) = Unit
                override fun onResult(hypothesis: String?) {
                    val text = runCatching { JSONObject(hypothesis ?: "{}").optString("text") }.getOrDefault("")
                    if (text.isNotBlank()) onResult(text)
                }
                override fun onFinalResult(hypothesis: String?) {
                    val text = runCatching { JSONObject(hypothesis ?: "{}").optString("text") }.getOrDefault("")
                    if (text.isNotBlank()) onResult(text)
                }
                override fun onError(e: Exception?) {
                    onError(e?.message ?: "Offline Vosk recognition error")
                }
                override fun onTimeout() {
                    stopListening()
                }
            })
            true
        }.getOrElse { err ->
            onError(err.message ?: "Unable to initialize offline Vosk audio session")
            false
        }
    }

    fun stopListening() {
        runCatching { speechService?.stop() }
        runCatching { speechService?.shutdown() }
        speechService = null
    }

    fun shutdown() {
        stopListening()
        runCatching { voskModel?.close() }
        voskModel = null
        runCatching {
            tts?.stop()
            tts?.shutdown()
        }
        tts = null
        ttsReady = false
    }
}
