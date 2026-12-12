package net.minecord.preview.minecord_standalone

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel

/** One user-selected audio document. No storage permission, persisted URI grant, or upload. */
internal class AndroidLocalPlayer(private val activity: Activity, messenger: BinaryMessenger) {
    private val channel = MethodChannel(messenger, "net.minecord/local-player")
    private val audio = activity.getSystemService(Activity.AUDIO_SERVICE) as AudioManager
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    private val listener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change < 0) pause()
    }
    private val focusRequest = if (Build.VERSION.SDK_INT >= 26) {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attributes)
            .setWillPauseWhenDucked(true).setOnAudioFocusChangeListener(listener).build()
    } else null
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) pause()
        }
    }
    private var watchingOutput = false
    private var focused = false
    private var player: MediaPlayer? = null
    private var picking = false
    private var acceptDocument = false
    private var visible = false
    private var title: String? = null
    private var state = "empty"
    private var error: String? = null
    private val events = Handler(Looper.getMainLooper())
    private var durationMs = 0
    private var seekAvailable = false
    private val seekTimeout = Runnable {
        if (seekPending) {
            seekPending = false
            seekAvailable = false
            error = "Seeking is unavailable for this audio file."
            publish()
        }
    }
    private var seekPending = false
    private var volume = 1.0

    init {
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "state" -> result.success(snapshot())
                "choose" -> {
                    if (!picking) {
                        try {
                            @Suppress("DEPRECATION")
                            activity.startActivityForResult(
                                Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                                    .setType("audio/*").putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
                                REQUEST,
                            )
                            picking = true
                            acceptDocument = true
                        } catch (_: RuntimeException) {
                            error = "No audio file picker is available."
                        }
                    }
                    result.success(snapshot())
                }
                "play" -> { play(); result.success(snapshot()) }
                "pause" -> { pause(); result.success(snapshot()) }
                "seek" -> { seek(call.arguments as? Int); result.success(snapshot()) }
                "volume" -> { setVolume(call.arguments as? Double); result.success(snapshot()) }
                "clear" -> { clear(); result.success(snapshot()) }
                else -> result.notImplemented()
            }
        }
    }

    private fun snapshot(): Map<String, Any?> {
        val positioned = durationMs > 0 && (state == "ready" || state == "playing")
        val position = if (positioned) {
            runCatching { player?.currentPosition }.getOrNull()?.coerceIn(0, durationMs)
        } else null
        return mapOf(
            "title" to title, "state" to state, "error" to error, "picking" to picking,
            "durationMs" to durationMs, "positionMs" to position, "seeking" to seekPending,
            "canSeek" to seekAvailable,
            "volume" to volume,
        )
    }
    private fun publish() { channel.invokeMethod("changed", snapshot()) }

    fun onVisibility(visible: Boolean) {
        this.visible = visible
        if (!visible) pause()
    }

    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode != REQUEST) return false
        if (!picking) return true
        picking = false
        val allowed = acceptDocument
        acceptDocument = false
        val uri = data?.data?.takeIf { it.scheme == "content" }
        if (!allowed || resultCode != Activity.RESULT_OK || uri == null) {
            publish()
            return true
        }
        reset()
        try {
            title = activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0)?.take(160) else null } ?: "Selected audio"
            val selected = MediaPlayer()
            player = selected
            state = "loading"
            selected.setAudioAttributes(attributes)
            selected.setOnPreparedListener {
                if (player === it) {
                    durationMs = runCatching { it.duration }.getOrDefault(0).coerceAtLeast(0)
                    seekAvailable = durationMs > 0
                    state = "ready"
                    publish()
                }
            }
            selected.setOnSeekCompleteListener {
                if (player === it && seekPending) {
                    events.removeCallbacks(seekTimeout)
                    seekPending = false
                    publish()
                }
            }
            selected.setOnCompletionListener {
                if (player === it) { abandonFocus(); state = "ready"; publish() }
            }
            selected.setOnErrorListener { failed, _, _ ->
                if (player === failed) fail()
                true
            }
            selected.setDataSource(activity, uri)
            selected.prepareAsync()
            publish()
        } catch (_: Exception) {
            fail()
        }
        return true
    }

    @Suppress("DEPRECATION")
    private fun play() {
        if (!visible || state != "ready") return
        val selected = player ?: return
        try {
            val result = if (Build.VERSION.SDK_INT >= 26 && focusRequest != null)
                audio.requestAudioFocus(focusRequest)
            else audio.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
            if (result != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                error = "Android did not grant audio focus. Try again when other audio has stopped."
                publish()
                return
            }
            focused = true
            val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
            if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED)
            else activity.registerReceiver(noisy, filter)
            watchingOutput = true
            selected.setVolume(volume.toFloat(), volume.toFloat())
            selected.start()
            error = null
            state = "playing"
            publish()
        } catch (_: RuntimeException) { fail() }
    }

    @Suppress("DEPRECATION")
    private fun seek(requested: Int?) {
        if (requested == null || !seekAvailable || seekPending ||
            (state != "ready" && state != "playing")) return
        val selected = player ?: return
        val destination = requested.coerceIn(0, durationMs)
        try {
            seekPending = true
            error = null
            if (Build.VERSION.SDK_INT >= 26) selected.seekTo(destination.toLong(), MediaPlayer.SEEK_CLOSEST)
            else selected.seekTo(destination)
            events.postDelayed(seekTimeout, 4000L)
        } catch (_: RuntimeException) {
            seekPending = false
            seekAvailable = false
            error = "This audio file could not seek to that position."
        }
    }

    private fun setVolume(requested: Double?) {
        if (requested == null || !requested.isFinite() ||
            (state != "ready" && state != "playing")) return
        val selected = player ?: return
        val next = requested.coerceIn(0.0, 1.0)
        try {
            selected.setVolume(next.toFloat(), next.toFloat())
            volume = next
            error = null
        } catch (_: RuntimeException) {
            error = "The player could not change its volume."
        }
    }

    private fun pause() {
        if (state != "playing") return
        try {
            player?.pause()
            abandonFocus()
            state = "ready"
            publish()
        } catch (_: RuntimeException) { fail() }
    }

    @Suppress("DEPRECATION")
    private fun abandonFocus() {
        if (watchingOutput) {
            watchingOutput = false
            activity.unregisterReceiver(noisy)
        }
        if (!focused) return
        focused = false
        if (Build.VERSION.SDK_INT >= 26 && focusRequest != null) audio.abandonAudioFocusRequest(focusRequest)
        else audio.abandonAudioFocus(listener)
    }

    private fun reset() {
        val old = player
        player = null
        old?.release()
        abandonFocus()
        title = null
        error = null
        events.removeCallbacks(seekTimeout)
        durationMs = 0
        seekPending = false
        seekAvailable = false
        state = "empty"
    }

    private fun fail() {
        reset()
        error = "This audio file could not be played on this device."
        publish()
    }

    private fun clear() {
        acceptDocument = false
        volume = 1.0
        reset()
        publish()
    }

    fun dispose() {
        channel.setMethodCallHandler(null)
        acceptDocument = false
        reset()
    }

    private companion object { const val REQUEST = 5823 }
}
