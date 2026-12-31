package com.sagiadinos.garlic.player.java

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class ManagementProvisioningTest {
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
