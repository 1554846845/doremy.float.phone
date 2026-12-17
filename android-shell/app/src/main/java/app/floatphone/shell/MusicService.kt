package app.floatphone.shell

import android.app.*
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.PowerManager
import java.io.File
import android.content.Intent
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

class MusicService : Service() {
    private lateinit var session: MediaSession
    private val handler = Handler(Looper.getMainLooper())
    private val expire = Runnable {
        if (player == null) stopSelf()
        else if (!wanted) stopForeground(STOP_FOREGROUND_DETACH)
    }
    private val noisy = object : android.content.BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY && (wanted || resumeFocus || recovering)) pausePlayer()
        }
    }
    private val channel = "music_playback"
    private val id = 36012

    private var player: MediaPlayer? = null
    private var info = JSONObject()
    private var prepared = false
    private var wanted = false
    private var resumeFocus = false
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    private val manager by lazy { getSystemService(AudioManager::class.java) }
    // Only a track already playing when the host returns can recover once.
    private var returnUntil = 0L
    private var recovering = false
    private val recoverReturn = Runnable {
        if (!recovering) return@Runnable
        recovering = false
        if (prepared && MainActivity.isForeground && manager.mode == AudioManager.MODE_NORMAL &&
            !manager.isMusicActive && android.os.SystemClock.elapsedRealtime() <= returnUntil) {
            returnUntil = 0L
            android.util.Log.i("FloatMusic", "foreground focus recovery")
            playPlayer()
        }
    }
    private fun cancelReturn() {
        recovering = false
        returnUntil = 0L
        handler.removeCallbacks(recoverReturn)
    }
    private val focus by lazy {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attributes)
            .setWillPauseWhenDucked(false)
            .setAcceptsDelayedFocusGain(true)
            .setOnAudioFocusChangeListener({ change ->
                android.util.Log.d("FloatMusic", "focus=$change foreground=${MainActivity.isForeground} wanted=$wanted")
                when (change) {
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> Unit // Android handles ducking.
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                        resumeFocus = resumeFocus || wanted
                        pausePlayer(false)
                    }
                    AudioManager.AUDIOFOCUS_LOSS -> {
                        val deadline = returnUntil
                        val retry = wanted && prepared && android.os.SystemClock.elapsedRealtime() < deadline &&
                            manager.mode == AudioManager.MODE_NORMAL
                        pausePlayer(true)
                        if (retry) {
                            recovering = true
                            returnUntil = deadline + 500L
                            handler.postDelayed(recoverReturn, 350L)
                        }
                    }
                    AudioManager.AUDIOFOCUS_GAIN -> if (resumeFocus) playPlayer(true)
                }
            }, handler).build()
    }
    private val tick = object : Runnable {
        override fun run() {
            if (prepared && player?.isPlaying == true) {
                publish("tick")
                handler.postDelayed(this, 500)
            }
        }
    }

    private fun publish(event: String) {
        val audio = player ?: return
        val playing = prepared && audio.isPlaying
        info.put("playing", playing)
        if (prepared) info.put("duration", audio.duration).put("position", audio.currentPosition)
        if (event != "tick" && event != "progress") showNotification(info)
        emit(JSONObject().put("id", info.getString("id")).put("event", event)
            .put("playing", playing).put("position", info.optLong("position"))
            .put("duration", info.optLong("duration")))
    }

    private fun pausePlayer(abandon: Boolean = true) {
        cancelReturn()
        wanted = false
        if (prepared && player?.isPlaying == true) player?.pause()
        handler.removeCallbacks(tick)
        if (abandon) {
            resumeFocus = false
            manager.abandonAudioFocusRequest(focus)
        }
        publish("pause")
    }

    private fun playPlayer(granted: Boolean = false) {
        cancelReturn()
        wanted = true
        resumeFocus = false
        if (!prepared) return
        if (!granted) when (manager.requestAudioFocus(focus)) {
            AudioManager.AUDIOFOCUS_REQUEST_GRANTED -> Unit
            AudioManager.AUDIOFOCUS_REQUEST_DELAYED -> { resumeFocus = true; return pausePlayer(false) }
            else -> return pausePlayer()
        }
        player?.start()
        publish("play")
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, 500)
    }

    private fun releasePlayer() {
        cancelReturn()
        handler.removeCallbacks(tick)
        prepared = false
        wanted = false
        resumeFocus = false
        player?.release()
        player = null
        manager.abandonAudioFocusRequest(focus)
    }

    private fun failed() {
        failure(info.optString("id"))
        releasePlayer()
        stopSelf()
    }

    private fun open(data: JSONObject) {
        releasePlayer()
        info = data
        wanted = true
        showNotification(info.put("playing", false))
        val audio = MediaPlayer()
        player = audio
        audio.setAudioAttributes(attributes)
        audio.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK)
        val volume = data.optDouble("volume", 0.8).toFloat().coerceIn(0f, 1f)
        audio.setVolume(volume, volume)
        audio.setOnSeekCompleteListener { if (player === it && prepared) publish("seek") }
        audio.setOnErrorListener { mp, _, _ ->
            if (player === mp) failed()
            true
        }
        audio.setOnPreparedListener { mp ->
            if (player === mp) runCatching {
                prepared = true
                val start = info.optLong("position")
                if (start > 0) mp.seekTo(start, MediaPlayer.SEEK_CLOSEST)
                publish("ready")
                if (wanted) playPlayer() else publish("pause")
            }.onFailure { failed() }
        }
        audio.setOnCompletionListener { mp ->
            if (player === mp && prepared) {
                wanted = false
                manager.abandonAudioFocusRequest(focus)
                publish("ended")
            }
        }
        val url = data.getString("url")
        if (url.isEmpty()) cache(this, data.getString("id")).inputStream().use { audio.setDataSource(it.fd) }
        else audio.setDataSource(url)
        audio.prepareAsync()
    }

    private fun nativeAction(data: JSONObject) {
        if (data.getString("action") == "open") return open(data)
        if (data.getString("action") == "clear") {
            if (info.optString("id") == data.getString("id")) {
                releasePlayer()
                handler.removeCallbacks(expire)
                handler.postDelayed(expire, 1500)
            }
            return
        }
        if (player == null) { failure(data.getString("id")); stopSelf(); return }
        if (data.getString("id") != info.getString("id")) return
        when (data.getString("action")) {
            "pause" -> {
                android.util.Log.d("FloatMusic", "pause from web bridge")
                pausePlayer()
            }
            "play" -> playPlayer()
            "seek" -> {
                info.put("position", data.getLong("value"))
                if (prepared) player?.seekTo(data.getLong("value"), MediaPlayer.SEEK_CLOSEST)
            }
            "volume" -> {
                val v = data.getDouble("value").toFloat().coerceIn(0f, 1f)
                player?.setVolume(v, v)
            }
        }
    }

    private fun command(name: String) {
        if (player != null && name in listOf("play", "pause")) {
            if (name == "play") playPlayer() else pausePlayer()
            return
        }
        ShellBus.evalJs("window.dispatchEvent(new CustomEvent('shell-music',{detail:'$name'}))")
    }

    override fun onCreate() {
        super.onCreate()
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(channel, "音乐播放", NotificationManager.IMPORTANCE_LOW))
        session = MediaSession(this, "PhoneMusic")
        session.setCallback(object : MediaSession.Callback() {
            override fun onPlay() = command("play")
            override fun onPause() = command("pause")
            override fun onSeekTo(pos: Long) { if (prepared) player?.seekTo(pos, MediaPlayer.SEEK_CLOSEST) }
            override fun onSkipToNext() = command("next")
            override fun onSkipToPrevious() = command("prev")
            override fun onStop() { command("stop"); stopSelf() }
        })
        session.isActive = true
        androidx.core.content.ContextCompat.registerReceiver(this, noisy,
            android.content.IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED)
        active = true
        currentService = this
    }

    private fun action(name: String, label: String, icon: Int): Notification.Action {
        val intent = Intent(this, MusicService::class.java).setAction(name)
        val pending = PendingIntent.getService(this, 0, intent, PendingIntent.FLAG_IMMUTABLE)
        return Notification.Action.Builder(icon, label, pending).build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        intent?.getStringExtra("native")?.let {
            runCatching { nativeAction(JSONObject(it)) }.onFailure { failed() }
            return START_NOT_STICKY
        }
        val actionName = intent?.action
        if (actionName != null) {
            if (actionName in listOf("play", "pause", "next", "prev")) command(actionName)
            if (player == null && !ShellBus.isWebAlive()) stopSelf()
            return START_NOT_STICKY
        }
        val data = JSONObject(intent?.getStringExtra("state") ?: "{}")
        // Legacy WebView snapshots must never replace native media session state.
        if (player == null) showNotification(data)
        return START_NOT_STICKY
    }

    private fun showNotification(data: JSONObject) {
        val title = data.optString("title").take(128).ifBlank { "音乐" }
        val artist = data.optString("artist").take(128)
        val playing = data.optBoolean("playing")
        handler.removeCallbacks(expire)
        if (!playing && !wanted && !resumeFocus) handler.postDelayed(expire, 300000L)
        session.setMetadata(MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, data.optLong("duration"))
            .build())
        session.setPlaybackState(PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_PLAY or
                PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or
                PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP or PlaybackState.ACTION_SEEK_TO)
            .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
                data.optLong("position"), if (playing) 1f else 0f).build())
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, channel)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title).setContentText(artist).setContentIntent(open)
            .setOnlyAlertOnce(true).setOngoing(playing || resumeFocus).setShowWhen(false)
            .addAction(action("prev", "上一首", android.R.drawable.ic_media_previous))
            .addAction(if (playing) action("pause", "暂停", android.R.drawable.ic_media_pause)
                else action("play", "播放", android.R.drawable.ic_media_play))
            .addAction(action("next", "下一首", android.R.drawable.ic_media_next))
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken)
                .setShowActionsInCompactView(0, 1, 2)).build()
        startForeground(id, notification)
    }

    override fun onDestroy() {
        releasePlayer()
        unregisterReceiver(noisy)
        currentService = null
        active = false
        handler.removeCallbacks(expire)
        session.release()
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
    override fun onBind(intent: Intent?) = null
    companion object {
        // Activity and Service lifecycle callbacks both run on the main thread.
        private var currentService: MusicService? = null
        fun beginForeground(): Boolean {
            val service = currentService ?: return false
            service.cancelReturn()
            if (!service.wanted || !service.prepared || service.player?.isPlaying != true) return false
            service.returnUntil = android.os.SystemClock.elapsedRealtime() + 1500L
            return true
        }
        fun leaveForeground() { currentService?.cancelReturn() }
        fun syncProgress() {
            currentService?.let { if (it.prepared) it.publish("progress") }
        }
        fun validId(id: String) = Regex("[a-zA-Z0-9_-]{1,80}").matches(id)
        fun cache(context: Context, id: String) = File(context.cacheDir, "music-stream/$id")
        private fun emit(data: JSONObject) {
            ShellBus.evalJs("window.dispatchEvent(new CustomEvent('native-music-state',{detail:$data}))")
        }
        fun failure(id: String) = emit(JSONObject().put("id", id).put("event", "error"))
        @Volatile var active = false
            private set
    }
}
