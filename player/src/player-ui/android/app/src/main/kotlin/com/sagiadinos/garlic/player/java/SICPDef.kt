package com.sagiadinos.garlic.player.java

import android.util.Log

object SICPDef {
    enum class SICPCommand(vararg val data: Byte) {
        SICP_COMMAND_GET_POWERSTATE(0x19),
        SICP_COMMAND_SET_POWERSTATE_SCREEN_OFF(0x18, 0x01),
        SICP_COMMAND_GET_MODEL_NUMBER(0xA1.toByte(), 0x00),
        SICP_COMMAND_GET_FIRMWARE_BUILD(0xA1.toByte(), 0x01),
        SICP_COMMAND_GET_SERIAL_CODE(0x15),
        SICP_COMMAND_SET_BACKLIGHT_ENABLE(0x72, 0x00),
        SICP_COMMAND_SET_BACKLIGHT_DISABLE(0x72, 0x01),
    }

    @JvmStatic fun getSICPCommand(cmd: SICPCommand) = command(*cmd.data)

    @JvmStatic fun command(vararg data: Byte): ByteArray {
        val packet = ByteArray(data.size + 4)
        packet[0] = packet.size.toByte()
        packet[1] = 1
        data.copyInto(packet, 3)
        packet[packet.lastIndex] = getDataCheckSum(packet)
        return packet
    }

    @JvmStatic fun getDataCheckSum(data: ByteArray): Byte {
        var checksum = 0
        for (i in 0 until data.lastIndex) checksum = checksum xor data[i].toInt()
        return checksum.toByte()
    }

    @JvmStatic fun toHexString(sicpData: ByteArray) {
        Log.d("PdScalarSICPDef", sicpData.joinToString(" ", transform = ::convertByteToHexString))
    }

    @JvmStatic fun convertByteToHexString(byte: Byte) = "%02X".format(byte.toInt() and 0xFF)
    @JvmStatic fun convertBytesToString(data: ByteArray) =
        if (data.size <= 5) "" else String(data, 4, data.size - 5, Charsets.ISO_8859_1)
}
