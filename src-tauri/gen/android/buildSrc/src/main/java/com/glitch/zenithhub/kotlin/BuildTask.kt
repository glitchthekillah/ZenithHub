import java.io.File
import org.apache.tools.ant.taskdefs.condition.Os
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.logging.LogLevel
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.TaskAction
import javax.inject.Inject
import org.gradle.process.ExecOperations

abstract class BuildTask : DefaultTask() {
    @get:Inject
    abstract val execOperations: ExecOperations

    @Input
    var rootDirRel: String? = null
    @Input
    var projectDir: String? = null
    @Input
    var target: String? = null
    @Input
    var release: Boolean? = null

    @TaskAction
    fun assemble() {
        val executable = """npm""";
        try {
            runTauriCli(executable)
        } catch (e: Exception) {
            if (Os.isFamily(Os.FAMILY_WINDOWS)) {
                // Try different Windows-specific extensions
                val fallbacks = listOf(
                    "$executable.exe",
                    "$executable.cmd",
                    "$executable.bat",
                )

                var lastException: Exception = e
                for (fallback in fallbacks) {
                    try {
                        runTauriCli(fallback)
                        return
                    } catch (fallbackException: Exception) {
                        lastException = fallbackException
                    }
                }
                throw lastException
            } else {
                throw e;
            }
        }
    }

    fun runTauriCli(executable: String) {
        val rootDirRel = rootDirRel ?: throw GradleException("rootDirRel cannot be null")
        val target = target ?: throw GradleException("target cannot be null")
        val release = release ?: throw GradleException("release cannot be null")
        val args = listOf("run", "--", "tauri", "android", "android-studio-script");

        val result = execOperations.exec {
            isIgnoreExitValue = true
            workingDir(File(projectDir, rootDirRel))
            executable(executable)
            args(args)
            if (logger.isEnabled(LogLevel.DEBUG)) {
                args("-vv")
            } else if (logger.isEnabled(LogLevel.INFO)) {
                args("-v")
            }
            if (release) {
                args("--release")
            }
            args(listOf("--target", target))
        }
        if (result.exitValue != 0 && !copyLibFallback(rootDirRel, target, release)) result.assertNormalExitValue()
    }

    // Windows without Developer Mode can't make the symbolic link the Tauri CLI uses for the
    // built library, which fails the step after Rust has built fine. Copy the library instead.
    private fun copyLibFallback(rootDirRel: String, target: String, release: Boolean): Boolean {
        if (!Os.isFamily(Os.FAMILY_WINDOWS)) return false
        val (triple, abi) = when (target) {
            "aarch64" -> "aarch64-linux-android" to "arm64-v8a"
            "armv7" -> "armv7-linux-androideabi" to "armeabi-v7a"
            "i686" -> "i686-linux-android" to "x86"
            "x86_64" -> "x86_64-linux-android" to "x86_64"
            else -> return false
        }
        val lib = File(File(projectDir, rootDirRel), "target/$triple/${if (release) "release" else "debug"}/libzenith_hub_lib.so")
        if (!lib.exists()) return false
        val dest = File(projectDir, "src/main/jniLibs/$abi/libzenith_hub_lib.so")
        dest.parentFile.mkdirs()
        if (dest.exists()) dest.delete()
        lib.copyTo(dest, overwrite = true)
        logger.lifecycle("Copied ${lib.name} to ${dest.parentFile.name} (no symbolic link permission)")
        return true
    }
}