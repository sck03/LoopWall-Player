package com.sagiadinos.garlic.launcher.helper

import java.io.File
import java.io.IOException
import java.io.StringReader
import java.net.URLDecoder
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.SAXException
import org.xml.sax.helpers.DefaultHandler

/** Publish on the same volume. Only the two private siblings are temporary or replaceable. */
class UsbProgramStore(private val live: File, private val copier: CopyHandler) {
    private val pending = live.resolveSibling(".loopwall-usb-pending")
    private val previous = live.resolveSibling(".loopwall-usb-previous")

    @Throws(IOException::class)
    fun recover() {
        // getExternalFilesDir may already have recreated an empty live directory.
        if (previous.isDirectory && (!live.exists() || live.list()?.isEmpty() == true)) {
            if (live.exists() && !live.delete()) throw IOException("Cannot restore USB program")
            move(previous, live)
        }
        if (pending.exists()) copier.removeRecursively(pending)
    }

    @Throws(IOException::class)
    fun publish(source: File, activate: (String) -> Unit) {
        recover()
        validate(source)
        try {
            copier.copy(source, pending)
            validate(pending)
            if (Thread.currentThread().isInterrupted) throw IOException("Transfer cancelled")
            val replace = live.isDirectory && live.list()?.isNotEmpty() != false
            if (replace) {
                if (previous.exists()) copier.removeRecursively(previous)
                move(live, previous)
            } else if (live.exists() && !live.delete()) throw IOException("Cannot prepare USB program directory")
            try {
                move(pending, live)
                activate(live.resolve("index.smil").absolutePath)
            } catch (failure: Exception) {
                if (live.exists()) move(live, pending)
                if (replace) move(previous, live)
                throw IOException("Cannot activate USB program", failure)
            }
        } finally {
            if (pending.exists()) copier.removeRecursively(pending)
        }
    }

    private fun move(from: File, to: File) {
        if (to.exists() || !from.renameTo(to)) throw IOException("Cannot move ${from.name} to ${to.name}")
    }

    private fun validate(directory: File) {
        val index = directory.resolve("index.smil")
        if (!directory.isDirectory || !index.isFile || !index.canRead() || index.length() !in 1..20L * 1024 * 1024) {
            throw IOException("Missing or unreadable index.smil")
        }
        val root = directory.canonicalFile
        val xml = index.readText()
        if (xml.contains("<!DOCTYPE", ignoreCase = true)) throw IOException("Unsupported SMIL declaration")
        val checker = object : DefaultHandler() {
            private var firstElement = true
            override fun startElement(uri: String?, local: String?, name: String?, attrs: Attributes) {
                if (firstElement && (local?.takeIf { it.isNotBlank() } ?: name) != "smil") throw SAXException("Expected smil")
                firstElement = false
                val src = attrs.getValue("src")?.substringBefore('?')?.substringBefore('#') ?: return
                // Absolute URLs and SMIL expressions are resolved by the player. Relative files travel with the stick.
                if (src.isBlank() || ':' in src || src.startsWith('/') || '{' in src) return
                val relative = URLDecoder.decode(src.replace("+", "%2B"), "UTF-8")
                val file = root.resolve(relative).canonicalFile
                if (!file.path.startsWith(root.path + File.separator) || !file.isFile || !file.canRead())
                    throw SAXException("Missing local media: $src")
            }
            override fun resolveEntity(publicId: String?, systemId: String?): InputSource =
                throw SAXException("External entities not supported")
        }
        try {
            SAXParserFactory.newInstance().apply { isNamespaceAware = true }
                .newSAXParser().parse(InputSource(StringReader(xml)), checker)
        } catch (error: Exception) {
            throw IOException("Invalid index.smil: ${error.message}", error)
        }
    }
}
