package com.sagiadinos.garlic.player.java

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class ManagementProvisioningTest {
    @Test fun keepsWorkingPinsAndNeverRollsBackAfterKeyMigration() {
        val original = "loopwall-management-v1"
        val updated = "loopwall-management-tls-v2"
        for (sdk in listOf(25, 27, 28, 36)) {
            assertEquals(updated, managementAlias(sdk, original = false, updated = false))
            assertEquals(updated, managementAlias(sdk, original = true, updated = true))
            assertEquals(if (sdk <= 27) updated else original, managementAlias(sdk, original = true, updated = false))
        }
    }

    @Test fun acceptsIntegerAndAndroidSevenLongExtras() {
        for (port in listOf(1024, 19876, 65535)) {
            assertEquals(port, provisioningPort(port))
            assertEquals(port, provisioningPort(port.toLong()))
        }
    }

    @Test fun rejectsNonIntegerReservedAndOverflowingPorts() {
        for (port in listOf(null, false, "19876", 19876.0, -1, 0L, 1023, 65536L, 4294967296L + 19876, Long.MAX_VALUE)) {
            assertThrows(IllegalArgumentException::class.java) { provisioningPort(port) }
        }
    }
}
