package com.vsmreader.nativetts

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import androidx.core.content.ContextCompat

/**
 * 前台媒体播报服务：绑定原生 MediaSession 与 Notification.MediaStyle 锁屏控制条，
 * 支持锁屏界面、通知栏、蓝牙耳机/车载按键（上一句 / 播放暂停 / 下一句 / 停止）及拔耳机自动暂停。
 */
class NativeTtsService : Service() {
    companion object {
        const val CHANNEL_ID = "vsmreader_native_tts_channel"
        const val NOTIFICATION_ID = 4401

        const val ACTION_START = "com.vsmreader.nativetts.action.START"
        const val ACTION_PREV = "com.vsmreader.nativetts.action.PREV"
        const val ACTION_TOGGLE = "com.vsmreader.nativetts.action.TOGGLE"
        const val ACTION_NEXT = "com.vsmreader.nativetts.action.NEXT"
        const val ACTION_STOP = "com.vsmreader.nativetts.action.STOP"

        fun start(context: Context) {
            val intent = Intent(context, NativeTtsService::class.java).apply {
                action = ACTION_START
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, NativeTtsService::class.java))
        }
    }

    private var mediaSession: MediaSession? = null
    private var noisyReceiverRegistered = false

    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                NativeTtsEngine.pause(fromFocusLoss = false)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        initMediaSession()
        registerNoisyReceiver()
        NativeTtsEngine.onPlaybackVisualUpdate = { snapshot, title, subtitle ->
            updateMediaSessionAndNotification(snapshot, title, subtitle)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PREV -> NativeTtsEngine.step(-1)
            ACTION_TOGGLE -> NativeTtsEngine.togglePause()
            ACTION_NEXT -> NativeTtsEngine.step(1)
            ACTION_STOP -> {
                NativeTtsEngine.stop()
                stopSelfSafely()
                return START_NOT_STICKY
            }
            else -> {
                val snap = NativeTtsEngine.getSnapshot()
                val (title, subtitle) = NativeTtsEngine.getDisplayMeta()
                val notif = buildNotification(snap, title, subtitle)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notif,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notif)
                }
                updateMediaSession(snap, title, subtitle)
            }
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        NativeTtsEngine.onPlaybackVisualUpdate = null
        unregisterNoisyReceiver()
        mediaSession?.isActive = false
        mediaSession?.release()
        mediaSession = null
        super.onDestroy()
    }

    private fun initMediaSession() {
        mediaSession = MediaSession(this, "VsMReaderNativeTts").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() {
                    NativeTtsEngine.resume()
                }

                override fun onPause() {
                    NativeTtsEngine.pause(fromFocusLoss = false)
                }

                override fun onSkipToNext() {
                    NativeTtsEngine.step(1)
                }

                override fun onSkipToPrevious() {
                    NativeTtsEngine.step(-1)
                }

                override fun onStop() {
                    NativeTtsEngine.stop()
                    stopSelfSafely()
                }
            })
            isActive = true
        }
    }

    private fun registerNoisyReceiver() {
        if (noisyReceiverRegistered) return
        try {
            ContextCompat.registerReceiver(
                this,
                noisyReceiver,
                IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            noisyReceiverRegistered = true
        } catch (_: Exception) {
            // ignore
        }
    }

    private fun unregisterNoisyReceiver() {
        if (!noisyReceiverRegistered) return
        try {
            unregisterReceiver(noisyReceiver)
        } catch (_: Exception) {
            // ignore
        } finally {
            noisyReceiverRegistered = false
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "VsMReader 后台听书",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "用于在锁屏界面与通知栏控制离线语音朗读"
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun updateMediaSessionAndNotification(
        snapshot: EngineSnapshot,
        title: String,
        subtitle: String
    ) {
        updateMediaSession(snapshot, title, subtitle)
        if (!snapshot.playing && !snapshot.paused) {
            stopSelfSafely()
            return
        }
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        nm.notify(NOTIFICATION_ID, buildNotification(snapshot, title, subtitle))
    }

    private fun updateMediaSession(
        snapshot: EngineSnapshot,
        title: String,
        subtitle: String
    ) {
        val session = mediaSession ?: return
        val progressText = if (snapshot.totalSegments > 0) {
            "第 ${snapshot.currentIndex + 1}/${snapshot.totalSegments} 句"
        } else {
            ""
        }
        val metaSubtitle = listOf(subtitle, progressText)
            .filter { it.isNotBlank() }
            .joinToString(" · ")
            .ifBlank { "VsMReader 离线听书" }

        val metadata = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, metaSubtitle)
            .putString(
                MediaMetadata.METADATA_KEY_DISPLAY_DESCRIPTION,
                snapshot.currentText.take(120)
            )
            .putLong(MediaMetadata.METADATA_KEY_DURATION, (snapshot.totalSegments.coerceAtLeast(1) * 1000L))
            .build()
        session.setMetadata(metadata)

        val pbState = when {
            snapshot.playing -> PlaybackState.STATE_PLAYING
            snapshot.paused -> PlaybackState.STATE_PAUSED
            else -> PlaybackState.STATE_STOPPED
        }
        val actions = PlaybackState.ACTION_PLAY or
            PlaybackState.ACTION_PAUSE or
            PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_SKIP_TO_PREVIOUS or
            PlaybackState.ACTION_SKIP_TO_NEXT or
            PlaybackState.ACTION_STOP

        session.setPlaybackState(
            PlaybackState.Builder()
                .setActions(actions)
                .setState(
                    pbState,
                    (snapshot.currentIndex * 1000L),
                    if (snapshot.playing) snapshot.rate.toFloat() else 0f
                )
                .build()
        )
        session.isActive = snapshot.playing || snapshot.paused
    }

    private fun buildNotification(
        snapshot: EngineSnapshot,
        title: String,
        subtitle: String
    ): Notification {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val contentIntent = launchIntent?.let {
            PendingIntent.getActivity(
                this,
                0,
                it,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        val prevPending = servicePendingIntent(ACTION_PREV, 1)
        val togglePending = servicePendingIntent(ACTION_TOGGLE, 2)
        val nextPending = servicePendingIntent(ACTION_NEXT, 3)
        val stopPending = servicePendingIntent(ACTION_STOP, 4)

        val progress = if (snapshot.totalSegments > 0) {
            "${snapshot.currentIndex + 1}/${snapshot.totalSegments}"
        } else {
            ""
        }
        val line1 = listOf(title, progress).filter { it.isNotBlank() }.joinToString(" · ")
        val line2 = snapshot.currentText.ifBlank { subtitle.ifBlank { "后台朗读中" } }

        val style = Notification.MediaStyle()
            .setShowActionsInCompactView(0, 1, 2)
        mediaSession?.sessionToken?.let { style.setMediaSession(it) }

        val playPauseIcon = if (snapshot.playing) {
            android.R.drawable.ic_media_pause
        } else {
            android.R.drawable.ic_media_play
        }
        val playPauseLabel = if (snapshot.playing) "暂停" else "继续"

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        return builder
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(line1)
            .setContentText(line2)
            .setContentIntent(contentIntent)
            .setOngoing(snapshot.playing)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(
                Notification.Action.Builder(
                    Icon.createWithResource(this, android.R.drawable.ic_media_previous),
                    "上一句",
                    prevPending
                ).build()
            )
            .addAction(
                Notification.Action.Builder(
                    Icon.createWithResource(this, playPauseIcon),
                    playPauseLabel,
                    togglePending
                ).build()
            )
            .addAction(
                Notification.Action.Builder(
                    Icon.createWithResource(this, android.R.drawable.ic_media_next),
                    "下一句",
                    nextPending
                ).build()
            )
            .addAction(
                Notification.Action.Builder(
                    Icon.createWithResource(this, android.R.drawable.ic_menu_close_clear_cancel),
                    "停止",
                    stopPending
                ).build()
            )
            .setStyle(style)
            .build()
    }

    private fun servicePendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, NativeTtsService::class.java).apply {
            this.action = action
        }
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun stopSelfSafely() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Exception) {
            // ignore
        }
        stopSelf()
    }
}
