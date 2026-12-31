package com.sagiadinos.garlic.launcher.helper

import java.io.DataOutputStream
import java.io.IOException
import java.io.InputStream

class ShellExecute(private val runtime: Runtime) {
    private var process: Process? = null
    private var error = ""
    private var output = ""
    private var stderr = ""

    fun executeAsRoot(command: String) = execute("su\n", command)
    fun executeAsUser(command: String) = execute("sh\n", command)
    fun getErrorText() = if (process == null) error else "$error\n$stderr"
    fun getOutputText() = if (process != null) output else "No OutputText cause MyProcess is Null"

    @Suppress("DEPRECATION")
    private fun execute(shell: String, command: String): Boolean {
        process = null
        error = ""
        output = ""
        stderr = ""
        return try {
            val child = runtime.exec(shell)
            process = child
            DataOutputStream(child.outputStream).use {
                it.writeBytes("$command\n")
                it.writeBytes("exit\n")
                it.flush()
            }
            val reader = Thread({
                stderr = try { readAll(child.errorStream) } catch (ex: IOException) { "${ex.message}\n" }
            }, "ShellExecute-stderr")
            reader.start()
            output = readAll(child.inputStream)
            reader.join()
            child.waitFor() == 0
        } catch (ex: IOException) {
            error = ex.message.orEmpty()
            false
        } catch (ex: InterruptedException) {
            error = ex.message.orEmpty()
            Thread.currentThread().interrupt()
            false
        }
    }

    private fun readAll(input: InputStream) = buildString {
        input.bufferedReader().useLines { lines -> lines.forEach { append(it).append('\n') } }
    }
}
