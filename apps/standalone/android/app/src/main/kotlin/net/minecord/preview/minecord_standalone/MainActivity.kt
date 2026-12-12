package net.minecord.preview.minecord_standalone

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.net.Uri
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val notifications by lazy { getSystemService(NOTIFICATION_SERVICE) as NotificationManager }
    private var pendingPermission: MethodChannel.Result? = null
    private var channel: MethodChannel? = null
    private var inBackground = false
    private var browserAuth: MethodChannel? = null
    private var localPlayer: AndroidLocalPlayer? = null
    private var releaseUpdates: AndroidReleaseUpdates? = null

    private fun openAuthorization(raw: String?): Boolean {
        if (raw == null || raw.length > 2048) return false
        val uri = Uri.parse(raw)
        if (uri.scheme != "https" || uri.encodedAuthority != "minecord-8vg2.onrender.com" ||
            uri.fragment != null || uri.encodedPath !in setOf("/auth/google", "/auth/microsoft", "/auth/github") ||
            uri.getQueryParameters("native") != listOf("1") ||
            uri.getQueryParameters("native_client") != listOf("standalone")) return false
        return openBrowserUri(uri)
    }

    private fun openMinecraftLink(raw: String?): Boolean {
        val prefix = "https://minecord-8vg2.onrender.com/auth/minecraft/native-link?ticket="
        if (raw == null || raw.length != prefix.length + 43 || !raw.startsWith(prefix) ||
            !Regex("[A-Za-z0-9_-]{43}").matches(raw.substring(prefix.length))) return false
        return openBrowserUri(Uri.parse(raw))
    }

    private fun openBrowserUri(uri: Uri): Boolean {
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
            true
        } catch (_: android.content.ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val uri = intent.data ?: return
        val raw = uri.toString()
        if (intent.action == Intent.ACTION_VIEW && raw.length <= 2048 &&
            uri.scheme == "com.onrender.minecord-8vg2" && uri.encodedAuthority == "oauth" &&
            uri.encodedPath in setOf("/complete", "/error") && uri.fragment == null) {
            browserAuth?.invokeMethod("return", raw)
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        releaseUpdates = AndroidReleaseUpdates(this, flutterEngine.dartExecutor.binaryMessenger)
        localPlayer = AndroidLocalPlayer(this, flutterEngine.dartExecutor.binaryMessenger)
        browserAuth = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "net.minecord/browser-auth")
        browserAuth?.setMethodCallHandler { call, result ->
            when (call.method) {
                "open" -> result.success(openAuthorization(call.arguments as? String))
                "supportsMinecraftLink" -> result.success(true)
                "openMinecraftLink" -> result.success(openMinecraftLink(call.arguments as? String))
                else -> result.notImplemented()
            }
        }
        channel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "net.minecord/alerts")
        channel?.setMethodCallHandler { call, result ->
            when (call.method) {
                "enable" -> {
                    if (Build.VERSION.SDK_INT >= 33 &&
                        checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    ) {
                        if (pendingPermission != null) result.success(false)
                        else {
                            pendingPermission = result
                            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), PERMISSION_ID)
                        }
                    } else result.success(available())
                }
                "show" -> result.success(showAlert())
                "clear" -> {
                    notifications.cancel(ALERT_ID)
                    result.success(true)
                }
                else -> result.notImplemented()
            }
        }
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        localPlayer?.dispose()
        localPlayer = null
        releaseUpdates?.dispose()
        releaseUpdates = null
        browserAuth?.setMethodCallHandler(null)
        browserAuth = null
        pendingPermission?.success(false)
        pendingPermission = null
        channel?.setMethodCallHandler(null)
        channel = null
        notifications.cancel(ALERT_ID)
        super.cleanUpFlutterEngine(flutterEngine)
    }

    override fun onResume() {
        super.onResume()
        inBackground = false
        localPlayer?.onVisibility(true)
        notifications.cancel(ALERT_ID)
    }

    override fun onPause() {
        inBackground = true
        localPlayer?.onVisibility(false)
        super.onPause()
    }

    @Deprecated("Legacy activity result for the Android document picker")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (localPlayer?.onActivityResult(requestCode, resultCode, data) != true) {
            super.onActivityResult(requestCode, resultCode, data)
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != PERMISSION_ID) return
        val result = pendingPermission
        pendingPermission = null
        result?.success(grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED && available())
    }

    private fun available(): Boolean {
        if (Build.VERSION.SDK_INT >= 24 && !notifications.areNotificationsEnabled()) return false
        if (Build.VERSION.SDK_INT < 26) return true
        notifications.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "MineCord messages", NotificationManager.IMPORTANCE_LOW)
        )
        return notifications.getNotificationChannel(CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    @Suppress("DEPRECATION")
    private fun showAlert(): Boolean {
        if (!inBackground || !available()) return false
        val open = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE)
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL_ID)
                      else Notification.Builder(this)
        val notification = builder
            .setSmallIcon(R.drawable.ic_minecord_notification)
            .setContentTitle("MineCord")
            .setContentText("You have an unread MineCord message.")
            .setVisibility(Notification.VISIBILITY_SECRET)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .build()
        return try {
            notifications.notify(ALERT_ID, notification)
            true
        } catch (_: SecurityException) {
            false // Android permission can be revoked between the check and posting.
        }
    }

    private companion object {
        const val CHANNEL_ID = "minecord_direct_messages"
        const val ALERT_ID = 5819
        const val PERMISSION_ID = 5820
    }
}
