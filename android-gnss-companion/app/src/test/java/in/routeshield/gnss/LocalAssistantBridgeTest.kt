package `in`.routeshield.gnss

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class LocalAssistantBridgeTest {
    @Test
    fun rejectsLowMemoryDeviceForLocalSlmWhilePreservingDeterministicTools() {
        val low = LocalAssistantBridge.evaluateMemoryBudget(totalRamMb = 2048L, availableRamMb = 500L, lowMemory = true)
        assertFalse(low.slmEligible)
        assertEquals("deterministic_fts5_only", low.recommendedRuntime)

        val high = LocalAssistantBridge.evaluateMemoryBudget(totalRamMb = 8192L, availableRamMb = 3200L, lowMemory = false)
        assertTrue(high.slmEligible)
        assertEquals("llama_cpp_or_litert_4bit", high.recommendedRuntime)
    }

    @Test
    fun enforcesExactSha256IntegrityOnLocalModelArtifacts() {
        val tmp = File.createTempFile("routeshield_test_model", ".gguf")
        try {
            val payload = "gguf-stub-payload".toByteArray()
            tmp.writeBytes(payload)
            val digest = java.security.MessageDigest.getInstance("SHA-256").digest(payload)
            val expectedHex = digest.joinToString("") { "%02x".format(it) }
            assertFalse(LocalAssistantBridge.verifyModelChecksum(tmp, "0".repeat(64)))
            assertTrue(LocalAssistantBridge.verifyModelChecksum(tmp, expectedHex))
            assertFalse(LocalAssistantBridge.verifyModelChecksum(tmp, "abc"))
        } finally {
            tmp.delete()
        }
    }

    @Test
    fun enforcesStrictOntologyAnchorAndPhoneGroundingOnAndroid() {
        assertEquals(listOf("charging_station"), LocalAssistantEngine.inferSubcategories("Find EV charging station near Guwahati"))
        assertEquals(listOf("hotel"), LocalAssistantEngine.inferSubcategories("Find a hotel near Shillong"))
        assertEquals(listOf("car_repair", "tyres"), LocalAssistantEngine.inferSubcategories("Tyre repair puncture shop ahead"))

        val shillongAnchor = LocalAssistantEngine.resolveAnchor("hotel near Shillong", 91.7458, 26.1445)
        assertEquals(91.8933, shillongAnchor.first, 0.001)
        assertEquals(25.5788, shillongAnchor.second, 0.001)

        val blocked108 = LocalAssistantEngine.verifyResponseGrounded("Call 108 immediately.", emptyList())
        assertTrue(blocked108.second)

        val fakePhone = LocalAssistantEngine.verifyResponseGrounded("Hospital phone 9876543210", emptyList())
        assertTrue(fakePhone.second)

        val realHit = OfflinePlaceHit("id1", "GMCH", "emergency", "hospital", "Kamrup Metro", "Assam", 91.75, 26.15, "0361-2529457", "24/7", 500)
        val grounded = LocalAssistantEngine.verifyResponseGrounded("GMCH phone 03612529457 verified.", listOf(realHit))
        assertFalse(grounded.second)
    }

    @Test
    fun handlesGreetingsHelpAndOutOfDomainWithoutPlaceSearch() {
        val hi = LocalAssistantEngine.classifyConversationalRoute("hi", 11267)
        assertEquals("greeting", hi?.intent)
        assertTrue(hi?.text?.contains("11267 offline places") == true)

        val gm = LocalAssistantEngine.classifyConversationalRoute("Hello! Good morning", 0)
        assertEquals("greeting", gm?.intent)

        val thx = LocalAssistantEngine.classifyConversationalRoute("thank you", 11267)
        assertEquals("gratitude", thx?.intent)

        val help = LocalAssistantEngine.classifyConversationalRoute("What can you do?", 11267)
        assertEquals("app_help", help?.intent)

        val ood = LocalAssistantEngine.classifyConversationalRoute("What is the capital of France?", 11267)
        assertEquals("out_of_domain", ood?.intent)
    }
}
