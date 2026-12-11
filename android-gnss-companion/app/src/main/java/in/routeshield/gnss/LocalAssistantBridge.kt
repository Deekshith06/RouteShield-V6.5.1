package `in`.routeshield.gnss

import android.app.ActivityManager
import android.content.Context
import java.io.File
import java.security.MessageDigest

/**
 * Capability, SHA-256 verification & memory safety bridge for on-device GGUF / LiteRT-LM local AI models.
 *
 * Strictly enforces:
 * - Deterministic navigation & emergency lookup never depend on local LLM availability.
 * - Requires user-consented storage and verified SHA-256 checksum before model activation.
 * - Refuses large SLM allocation on constrained devices (< 3.5 GB total RAM or low-memory state).
 */
data class DeviceAiCapability(
    val totalRamMb: Long,
    val availableRamMb: Long,
    val lowMemory: Boolean,
    val recommendedRuntime: String,
    val slmEligible: Boolean,
    val reason: String,
)

object LocalAssistantBridge {
    const val MIN_TOTAL_RAM_MB_FOR_SLM = 3500L
    const val MIN_AVAILABLE_RAM_MB = 700L

    fun inspectDeviceCapability(context: Context): DeviceAiCapability {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        return evaluateMemoryBudget(
            totalRamMb = mi.totalMem / (1024L * 1024L),
            availableRamMb = mi.availMem / (1024L * 1024L),
            lowMemory = mi.lowMemory,
        )
    }

    fun evaluateMemoryBudget(
        totalRamMb: Long,
        availableRamMb: Long,
        lowMemory: Boolean,
    ): DeviceAiCapability {
        if (lowMemory || availableRamMb < MIN_AVAILABLE_RAM_MB || totalRamMb < MIN_TOTAL_RAM_MB_FOR_SLM) {
            return DeviceAiCapability(
                totalRamMb = totalRamMb,
                availableRamMb = availableRamMb,
                lowMemory = lowMemory,
                recommendedRuntime = "deterministic_fts5_only",
                slmEligible = false,
                reason = "Insufficient free memory (${availableRamMb} MB) for local LLM; deterministic FTS5 search and emergency tools active.",
            )
        }
        return DeviceAiCapability(
            totalRamMb = totalRamMb,
            availableRamMb = availableRamMb,
            lowMemory = false,
            recommendedRuntime = "llama_cpp_or_litert_4bit",
            slmEligible = true,
            reason = "Device supports 4-bit quantized local SLM (~350 MB GGUF/LiteRT) with safe navigation headroom.",
        )
    }

    fun verifyModelChecksum(file: File, expectedSha256Hex: String): Boolean {
        if (!file.isFile || expectedSha256Hex.length != 64) return false
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                digest.update(buf, 0, read)
            }
        }
        val actual = digest.digest().joinToString("") { "%02x".format(it) }
        return actual.equals(expectedSha256Hex, ignoreCase = true)
    }
}
