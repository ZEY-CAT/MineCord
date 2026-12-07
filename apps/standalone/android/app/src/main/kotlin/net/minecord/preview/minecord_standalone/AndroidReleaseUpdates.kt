package net.minecord.preview.minecord_standalone

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.net.URL
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

/** Direct-distribution preview builds are inert without their own release key. */
internal class AndroidReleaseUpdates(activity: Activity, messenger: BinaryMessenger) {
    private val app = activity
    private val channel = MethodChannel(messenger, "net.minecord/android-updates")
    private val key = AndroidReleaseCrypto.key(BuildConfig.UPDATE_CATALOG_PUBLIC_KEY)
    private val enabled = key != null && Build.VERSION.SDK_INT >= 26 &&
        app.packageName == "net.minecord.standalone" &&
        app.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE == 0
    private val worker = Executors.newSingleThreadExecutor()
    private var busy = false
    private var disposed = false
    private var verifiedRelease: AndroidReleaseCandidate? = null

    init {
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "available" -> result.success(enabled)
                "check" -> runCheck(result)
                "download" -> runDownload(call.arguments as? Int, result)
                "installVerified" -> runInstall(call.arguments as? Int, result)
                "openPermissionSettings" -> openPermissionSettings(result)
                else -> result.notImplemented()
            }
        }
    }

    fun dispose() {
        disposed = true
        channel.setMethodCallHandler(null)
        worker.shutdownNow()
    }

    private fun runCheck(result: MethodChannel.Result) {
        runWorker(
            unavailable = { result.success(mapOf("status" to "unavailable")) },
            action = { readRelease() },
            success = { release ->
                result.success(if (release == null) mapOf("status" to "current")
                    else mapOf("status" to "available", "version" to release.version, "code" to release.code))
            },
            failed = { result.success(mapOf("status" to "failed")) }
        )
    }

    private fun runDownload(code: Int?, result: MethodChannel.Result) {
        if (code == null || code <= 0) {
            result.success(mapOf("status" to "unavailable"))
            return
        }
        runWorker(
            unavailable = { result.success(mapOf("status" to "unavailable")) },
            action = {
                val release = readRelease()
                release?.takeIf { it.code == code }?.also { downloadAndVerify(it) }
            },
            success = { release ->
                verifiedRelease = release
                result.success(if (release == null) mapOf("status" to "changed")
                    else mapOf("status" to "verified", "code" to release.code))
            },
            failed = {
                verifiedRelease = null
                result.success(mapOf("status" to "failed"))
            }
        )
    }

    private fun runInstall(code: Int?, result: MethodChannel.Result) {
        val staged = verifiedRelease
        if (staged == null || staged.code != code || busy) {
            result.success("unavailable")
            return
        }
        if (!app.hasWindowFocus() || app.isFinishing || app.isDestroyed) {
            result.success("background")
            return
        }
        if (!canInstall()) {
            result.success("permission")
            return
        }
        val apk = File(updateDir(), "verified.apk")
        runWorker(
            unavailable = { result.success("unavailable") },
            action = {
                AndroidReleaseCrypto.recheckForInstall(staged, readRelease(), apk) {
                    verifyArchive(apk, staged)
                }
            },
            success = { current ->
                if (!current) {
                    verifiedRelease = null
                    result.success("changed")
                } else result.success(openVerifiedInstaller(apk))
            },
            // A failed network check is not authorization. Retain the staged
            // file so the user can retry, but do not launch the installer.
            failed = { result.success("recheck-failed") }
        )
    }

    private fun openPermissionSettings(result: MethodChannel.Result) {
        if (!enabled || !app.hasWindowFocus() || Build.VERSION.SDK_INT < 26) {
            result.success(false)
            return
        }
        val opened = runCatching {
            app.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${app.packageName}")))
            true
        }.getOrDefault(false)
        result.success(opened)
    }

    private fun canInstall(): Boolean =
        Build.VERSION.SDK_INT >= 26 && app.packageManager.canRequestPackageInstalls()

    private fun <T> runWorker(
        unavailable: () -> Unit,
        action: () -> T,
        success: (T) -> Unit,
        failed: () -> Unit
    ) {
        if (!enabled || disposed || busy) {
            unavailable()
            return
        }
        busy = true
        worker.execute {
            val outcome = try { Result.success(action()) } catch (error: Exception) { Result.failure(error) }
            app.runOnUiThread {
                if (disposed) return@runOnUiThread
                busy = false
                outcome.fold(success, { failed() })
            }
        }
    }

    private fun openVerifiedInstaller(apk: File): String {
        if (!app.hasWindowFocus() || app.isFinishing || app.isDestroyed) return "background"
        if (!canInstall()) return "permission"
        if (!apk.isFile) return "failed"
        return runCatching {
            val uri = FileProvider.getUriForFile(app, "${app.packageName}.updates", apk)
            val intent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            val installer = app.packageManager.queryIntentActivities(
                intent, PackageManager.MATCH_DEFAULT_ONLY or PackageManager.MATCH_SYSTEM_ONLY
            ).firstOrNull()?.activityInfo ?: return "failed"
            intent.setClassName(installer.packageName, installer.name)
            app.startActivity(intent)
            "opened"
        }.getOrDefault("failed")
    }

    private fun readRelease(): AndroidReleaseCandidate? {
        val json = JSONObject(String(readBounded("/releases/latest/download/MineCord-Android-update.json", 16_384), Charsets.UTF_8))
        require(json.length() == 2)
        val payload = Base64.getUrlDecoder().decode(json.getString("payload"))
        val signature = Base64.getUrlDecoder().decode(json.getString("signature"))
        require(payload.size in 1..4096 && signature.size in 256..512)
        require(AndroidReleaseCrypto.verify(requireNotNull(key), payload, signature))
        val value = JSONObject(String(payload, Charsets.UTF_8))
        require(value.length() == 6 && value.get("schema") == 1)
        require(value.getString("packageName") == app.packageName)
        val code = value.get("versionCode")
        require(code is Int && code > 0)
        val version = value.getString("version")
        require(version.matches(Regex("[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}")))
        val size = (value.get("size") as? Int)?.toLong() ?: error("Invalid size")
        require(size in 1..MAX_APK_BYTES)
        val hash = value.getString("sha256")
        require(hash.matches(Regex("[0-9a-f]{64}")))
        if (code.toLong() <= installedCode()) return null
        return AndroidReleaseCandidate(code, version, size, hash.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
    }

    private fun installedCode(): Long = versionCode(app.packageManager.getPackageInfo(app.packageName, 0))

    @Suppress("DEPRECATION")
    private fun versionCode(info: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

    @Suppress("DEPRECATION")
    private fun signers(info: PackageInfo): List<String> {
        val signatures = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners
            else info.signatures
        return signatures.orEmpty().map {
            Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(it.toByteArray()))
        }.sorted()
    }

    @Suppress("DEPRECATION")
    private fun downloadAndVerify(release: AndroidReleaseCandidate) {
        val dir = updateDir()
        if (!dir.isDirectory && !dir.mkdirs()) error("Could not prepare update storage")
        val apk = File(dir, "verified.apk")
        val temp = File(dir, "pending.apk")
        require(!apk.exists() || apk.delete())
        val digest = MessageDigest.getInstance("SHA-256")
        try {
            transfer("/releases/download/v${release.version}/MineCord-Android.apk") { input ->
                temp.outputStream().use { output ->
                    val bytes = ByteArray(64 * 1024)
                    var size = 0L
                    while (true) {
                        if (Thread.currentThread().isInterrupted) error("Update cancelled")
                        val n = input.read(bytes)
                        if (n < 0) break
                        size += n
                        require(size <= release.size)
                        output.write(bytes, 0, n)
                        digest.update(bytes, 0, n)
                    }
                    require(size == release.size)
                }
            }
            require(AndroidReleaseCrypto.matches(digest.digest(), release.hash))
            require(verifyArchive(temp, release))
            require(temp.renameTo(apk))
        } finally {
            temp.delete()
        }
    }

    @Suppress("DEPRECATION")
    private fun verifyArchive(apk: File, release: AndroidReleaseCandidate): Boolean {
        val pm = app.packageManager
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES
            else PackageManager.GET_SIGNATURES
        val local = pm.getPackageInfo(app.packageName, flags)
        val next = pm.getPackageArchiveInfo(apk.absolutePath, flags) ?: return false
        val installedSigners = signers(local)
        return next.packageName == app.packageName && next.versionName == release.version &&
            versionCode(next) == release.code.toLong() && versionCode(next) > versionCode(local) &&
            installedSigners.isNotEmpty() && installedSigners == signers(next)
    }

    private fun updateDir() = File(app.cacheDir, "minecord-updates")

    private fun readBounded(path: String, limit: Int): ByteArray = transfer(path) { input ->
        val data = ByteArray(limit + 1)
        var length = 0
        while (length < data.size) {
            val n = input.read(data, length, data.size - length)
            if (n < 0) break
            length += n
        }
        require(length <= limit)
        data.copyOf(length)
    }

    private fun <T> transfer(path: String, action: (InputStream) -> T): T {
        var url = URL("https://github.com/ZEY-CAT/MineCord" + path)
        repeat(4) {
            val connection = url.openConnection() as HttpsURLConnection
            connection.connectTimeout = 10_000
            connection.readTimeout = 15_000
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.setRequestProperty("Accept-Encoding", "identity")
            try {
                val status = connection.responseCode
                if (status == 200) return connection.inputStream.use(action)
                require(status in setOf(301, 302, 303, 307, 308))
                val location = requireNotNull(connection.getHeaderField("Location"))
                val next = URL(url, location)
                require(next.protocol == "https" && next.userInfo == null &&
                    next.port in setOf(-1, 443) && next.ref == null)
                require(
                    next.host == "release-assets.githubusercontent.com" ||
                    (next.host == "github.com" &&
                        next.path.startsWith("/ZEY-CAT/MineCord/releases/download/"))
                )
                url = next
            } finally {
                connection.disconnect()
            }
        }
        error("Too many release redirects")
    }

    companion object { private const val MAX_APK_BYTES = 384L * 1024 * 1024 }
}
