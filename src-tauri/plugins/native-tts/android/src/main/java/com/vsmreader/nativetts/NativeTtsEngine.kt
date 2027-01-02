package com.vsmreader.nativetts

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import app.tauri.plugin.JSObject
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

data class VoiceItem(
    val id: String,
    val name: String,
    val lang: String
)

data class EngineSnapshot(
    val available: Boolean,
    val playing: Boolean,
    val paused: Boolean,
    val currentIndex: Int,
    val totalSegments: Int,
    val currentText: String,
    val rate: Double,
    val status: String,
    val error: String? = null
) {
    fun toJSObject(): JSObject {
        return JSObject().apply {
            put("available", available)
            put("playing", playing)
            put("paused", paused)
            put("currentIndex", currentIndex)
            put("totalSegments", totalSegments)
            put("currentText", currentText)
            put("rate", rate)
            put("status", status)
            if (error != null) {
                put("error", error)
            } else {
                put("error", org.json.JSONObject.NULL)
            }
        }
    }
}

/**
 * 原生 Android TextToSpeech 队列引擎（进程级单例）：
 * 持有整章/跨章句段队列、generation/utteranceId 防重入校验、音频焦点、WakeLock 与睡眠定时器，
 * 确保 WebView 在息屏/后台被冻结后仍能原生连续朗读。
 */
object NativeTtsEngine : TextToSpeech.OnInitListener {
    private const val WAKE_LOCK_TIMEOUT_MS = 3L * 60L * 60L * 1000L // 3 小时安全上限
    private val CJK_REGEX = Regex("[\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af]")

    private val mainHandler = Handler(Looper.getMainLooper())
    private val stateLock = Any()

    @Volatile
    private var appContext: Context? = null

    @Volatile
    private var tts: TextToSpeech? = null

    @Volatile
    private var ttsReady = false

    @Volatile
    private var ttsInitFailed = false

    private var wakeLock: PowerManager.WakeLock? = null
    private var audioManager: AudioManager? = null
    private var focusRequest: AudioFocusRequest? = null
    private var pausedByAudioFocus = false

    private val segments: MutableList<String> = mutableListOf()
    private var currentIndex: Int = 0
    private var rate: Float = 1.0f
    private var voiceId: String? = null
    private var title: String = "VsMReader 听书"
    private var subtitle: String = ""
    private var playing: Boolean = false
    private var paused: Boolean = false
    private var pendingStartAfterInit: Boolean = false
    private var status: String = "idle"
    private var errorMsg: String? = null
    private var sleepDeadlineMs: Long? = null

    @Volatile
    private var generation: Long = 0L

    @Volatile
    private var expectedUtteranceId: String = ""

    @Volatile
    var onStateChanged: ((EngineSnapshot) -> Unit)? = null

    @Volatile
    var onPlaybackVisualUpdate: ((EngineSnapshot, String, String) -> Unit)? = null

    private val sleepCheckRunnable = Runnable {
        checkSleepDeadlineAndStopIfDue()
    }

    private val audioFocusListener = AudioManager.OnAudioFocusChangeListener { change ->
        mainHandler.post {
            when (change) {
                AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
                AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                    val wasPlaying = synchronized(stateLock) { playing && !paused }
                    if (wasPlaying) {
                        pausedByAudioFocus = true
                        pause(fromFocusLoss = true)
                    }
                }
                AudioManager.AUDIOFOCUS_LOSS -> {
                    pausedByAudioFocus = false
                    pause(fromFocusLoss = false)
                }
                AudioManager.AUDIOFOCUS_GAIN -> {
                    if (pausedByAudioFocus) {
                        pausedByAudioFocus = false
                        resume()
                    }
                }
            }
        }
    }

    fun ensureInitialized(context: Context) {
        val ctx = context.applicationContext
        if (appContext == null) {
            appContext = ctx
        }
        if (audioManager == null) {
            audioManager = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        }
        synchronized(stateLock) {
            if (tts == null && !ttsInitFailed) {
                try {
                    tts = TextToSpeech(ctx, this)
                } catch (e: Exception) {
                    ttsInitFailed = true
                    status = "error"
                    errorMsg = e.message ?: "无法初始化系统 TTS 引擎"
                }
            }
        }
    }

    override fun onInit(initStatus: Int) {
        mainHandler.post {
            val shouldSpeakNow: Boolean
            synchronized(stateLock) {
                if (initStatus == TextToSpeech.SUCCESS) {
                    ttsReady = true
                    ttsInitFailed = false
                    errorMsg = null
                    tts?.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    tts?.setOnUtteranceProgressListener(progressListener)
                    shouldSpeakNow = pendingStartAfterInit && segments.isNotEmpty()
                    pendingStartAfterInit = false
                } else {
                    ttsReady = false
                    ttsInitFailed = true
                    pendingStartAfterInit = false
                    playing = false
                    paused = false
                    status = "error"
                    errorMsg = "系统离线语音引擎不可用（init=$initStatus）"
                    shouldSpeakNow = false
                }
            }
            if (shouldSpeakNow) {
                speakCurrent()
            } else {
                emitState()
            }
        }
    }

    private val progressListener = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String?) {
            // 已在 speakCurrent 中同步切到 playing
        }

        override fun onDone(utteranceId: String?) {
            mainHandler.post {
                val advance: Boolean
                val finishedAll: Boolean
                synchronized(stateLock) {
                    if (!playing || paused || utteranceId == null || utteranceId != expectedUtteranceId) {
                        return@post
                    }
                    if (isSleepExpiredLocked()) {
                        stopLocked(newStatus = "sleep_timeout")
                        advance = false
                        finishedAll = false
                    } else if (currentIndex + 1 < segments.size) {
                        currentIndex += 1
                        advance = true
                        finishedAll = false
                    } else {
                        stopLocked(newStatus = "completed")
                        advance = false
                        finishedAll = true
                    }
                }
                if (advance) {
                    speakCurrent()
                } else {
                    releaseAudioAndWakeLock()
                    emitState()
                    if (finishedAll) {
                        stopForegroundService()
                    }
                }
            }
        }

        @Deprecated("Deprecated in Java")
        override fun onError(utteranceId: String?) {
            handleUtteranceError(utteranceId, "语音合成失败")
        }

        override fun onError(utteranceId: String?, errorCode: Int) {
            handleUtteranceError(utteranceId, "语音合成错误 ($errorCode)")
        }

        private fun handleUtteranceError(utteranceId: String?, msg: String) {
            mainHandler.post {
                val skipNext: Boolean
                synchronized(stateLock) {
                    if (!playing || paused || utteranceId == null || utteranceId != expectedUtteranceId) {
                        return@post
                    }
                    errorMsg = msg
                    if (currentIndex + 1 < segments.size) {
                        currentIndex += 1
                        skipNext = true
                    } else {
                        stopLocked(newStatus = "error")
                        skipNext = false
                    }
                }
                if (skipNext) {
                    speakCurrent()
                } else {
                    releaseAudioAndWakeLock()
                    emitState()
                    stopForegroundService()
                }
            }
        }
    }

    fun listVoices(context: Context): List<VoiceItem> {
        ensureInitialized(context)
        val engine = tts ?: return emptyList()
        if (!ttsReady) return emptyList()
        return try {
            val all = engine.voices ?: return emptyList()
            all.mapNotNull { v ->
                val id = v.name ?: return@mapNotNull null
                val lang = v.locale?.toLanguageTag() ?: ""
                val displayName = v.locale?.displayName?.takeIf { it.isNotBlank() }?.let { "$it · $id" } ?: id
                VoiceItem(id = id, name = displayName, lang = lang)
            }.sortedWith(
                compareBy<VoiceItem> { if (it.lang.startsWith("zh", ignoreCase = true)) 0 else 1 }
                    .thenBy { it.lang }
                    .thenBy { it.id }
            )
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun startQueue(
        context: Context,
        newSegments: List<String>,
        startIndex: Int,
        newRate: Float,
        newVoiceId: String?,
        newTitle: String?,
        newSubtitle: String?,
        newSleepDeadlineMs: Long?
    ): EngineSnapshot {
        ensureInitialized(context)
        val cleaned = newSegments.map { it.trim() }.filter { it.isNotEmpty() }
        if (cleaned.isEmpty()) {
            return getSnapshot()
        }

        val readyToSpeak: Boolean
        synchronized(stateLock) {
            generation += 1L
            expectedUtteranceId = ""
            tts?.stop()
            segments.clear()
            segments.addAll(cleaned)
            currentIndex = max(0, min(cleaned.size - 1, startIndex))
            rate = clampRate(newRate)
            voiceId = newVoiceId?.trim()?.takeIf { it.isNotEmpty() }
            title = newTitle?.trim()?.takeIf { it.isNotEmpty() } ?: "VsMReader 听书"
            subtitle = newSubtitle?.trim() ?: ""
            sleepDeadlineMs = newSleepDeadlineMs?.takeIf { it > 0L }
            errorMsg = null
            pausedByAudioFocus = false
            playing = true
            paused = false
            status = "playing"
            readyToSpeak = ttsReady
            if (!ttsReady) {
                pendingStartAfterInit = true
            }
        }

        scheduleSleepCheck()
        requestAudioFocusAndWakeLock()
        startOrUpdateForegroundService(context)

        if (readyToSpeak) {
            speakCurrent()
        } else {
            emitState()
        }
        return getSnapshot()
    }

    fun appendQueue(newSegments: List<String>, newSubtitle: String?): EngineSnapshot {
        val cleaned = newSegments.map { it.trim() }.filter { it.isNotEmpty() }
        synchronized(stateLock) {
            if (cleaned.isNotEmpty()) {
                segments.addAll(cleaned)
            }
            if (!newSubtitle.isNullOrBlank()) {
                subtitle = newSubtitle.trim()
            }
        }
        emitState()
        return getSnapshot()
    }

    fun truncateQueue(maxLength: Int): EngineSnapshot {
        val safeMax = max(0, maxLength)
        var shouldStop = false
        synchronized(stateLock) {
            if (safeMax < segments.size) {
                segments.subList(safeMax, segments.size).clear()
                if (segments.isEmpty()) {
                    stopLocked(newStatus = "stopped")
                    shouldStop = true
                } else if (currentIndex >= segments.size) {
                    currentIndex = segments.size - 1
                }
            }
        }
        if (shouldStop) {
            releaseAudioAndWakeLock()
            stopForegroundService()
        }
        emitState()
        return getSnapshot()
    }

    fun pause(fromFocusLoss: Boolean = false): EngineSnapshot {
        synchronized(stateLock) {
            if (!playing && !paused) return getSnapshot()
            generation += 1L
            expectedUtteranceId = ""
            tts?.stop()
            playing = false
            paused = true
            status = "paused"
            if (!fromFocusLoss) {
                pausedByAudioFocus = false
            }
        }
        releaseWakeLock()
        if (!fromFocusLoss) {
            abandonAudioFocus()
        }
        emitState()
        return getSnapshot()
    }

    fun resume(): EngineSnapshot {
        val shouldSpeak: Boolean
        synchronized(stateLock) {
            if (segments.isEmpty()) return getSnapshot()
            if (isSleepExpiredLocked()) {
                stopLocked(newStatus = "sleep_timeout")
                shouldSpeak = false
            } else {
                playing = true
                paused = false
                status = "playing"
                errorMsg = null
                shouldSpeak = ttsReady
                if (!ttsReady) {
                    pendingStartAfterInit = true
                }
            }
        }
        if (shouldSpeak) {
            scheduleSleepCheck()
            requestAudioFocusAndWakeLock()
            appContext?.let { startOrUpdateForegroundService(it) }
            speakCurrent()
        } else {
            releaseAudioAndWakeLock()
            emitState()
            stopForegroundService()
        }
        return getSnapshot()
    }

    fun togglePause(): EngineSnapshot {
        val isPlaying = synchronized(stateLock) { playing }
        return if (isPlaying) pause(fromFocusLoss = false) else resume()
    }

    fun step(delta: Int): EngineSnapshot {
        val shouldSpeak: Boolean
        synchronized(stateLock) {
            if (segments.isEmpty()) return getSnapshot()
            generation += 1L
            expectedUtteranceId = ""
            tts?.stop()
            currentIndex = max(0, min(segments.size - 1, currentIndex + delta))
            playing = true
            paused = false
            status = "playing"
            errorMsg = null
            shouldSpeak = ttsReady
            if (!ttsReady) {
                pendingStartAfterInit = true
            }
        }
        scheduleSleepCheck()
        requestAudioFocusAndWakeLock()
        appContext?.let { startOrUpdateForegroundService(it) }
        if (shouldSpeak) {
            speakCurrent()
        } else {
            emitState()
        }
        return getSnapshot()
    }

    fun setRate(newRate: Float): EngineSnapshot {
        val replay: Boolean
        synchronized(stateLock) {
            rate = clampRate(newRate)
            replay = playing && segments.isNotEmpty() && ttsReady
        }
        if (replay) {
            speakCurrent()
        } else {
            emitState()
        }
        return getSnapshot()
    }

    fun setSleepDeadline(newDeadlineMs: Long?): EngineSnapshot {
        val expired: Boolean
        synchronized(stateLock) {
            sleepDeadlineMs = newDeadlineMs?.takeIf { it > 0L }
            expired = playing && isSleepExpiredLocked()
            if (expired) {
                stopLocked(newStatus = "sleep_timeout")
            }
        }
        if (expired) {
            releaseAudioAndWakeLock()
            emitState()
            stopForegroundService()
        } else {
            scheduleSleepCheck()
            emitState()
        }
        return getSnapshot()
    }

    fun stop(reasonStatus: String = "stopped"): EngineSnapshot {
        synchronized(stateLock) {
            stopLocked(newStatus = reasonStatus)
        }
        releaseAudioAndWakeLock()
        emitState()
        stopForegroundService()
        return getSnapshot()
    }

    fun getSnapshot(): EngineSnapshot {
        synchronized(stateLock) {
            val text = segments.getOrNull(currentIndex) ?: ""
            return EngineSnapshot(
                available = !ttsInitFailed,
                playing = playing,
                paused = paused,
                currentIndex = currentIndex,
                totalSegments = segments.size,
                currentText = text,
                rate = ((rate * 100.0).roundToInt()) / 100.0,
                status = status,
                error = errorMsg
            )
        }
    }

    fun getDisplayMeta(): Pair<String, String> {
        synchronized(stateLock) {
            return Pair(title, subtitle)
        }
    }

    private fun stopLocked(newStatus: String) {
        generation += 1L
        expectedUtteranceId = ""
        pendingStartAfterInit = false
        pausedByAudioFocus = false
        mainHandler.removeCallbacks(sleepCheckRunnable)
        tts?.stop()
        playing = false
        paused = false
        status = newStatus
    }

    private fun speakCurrent() {
        val engine: TextToSpeech?
        val text: String
        val curRate: Float
        val curVoiceId: String?
        val uttId: String

        synchronized(stateLock) {
            if (!playing || paused || segments.isEmpty()) return
            if (isSleepExpiredLocked()) {
                stopLocked(newStatus = "sleep_timeout")
                releaseAudioAndWakeLock()
                emitState()
                stopForegroundService()
                return
            }
            if (currentIndex < 0 || currentIndex >= segments.size) {
                stopLocked(newStatus = "completed")
                releaseAudioAndWakeLock()
                emitState()
                stopForegroundService()
                return
            }
            engine = tts
            text = segments[currentIndex]
            curRate = rate
            curVoiceId = voiceId
            generation += 1L
            uttId = "vsm_${generation}_$currentIndex"
            expectedUtteranceId = uttId
        }

        if (engine == null) return

        try {
            applyVoiceAndLocale(engine, text, curVoiceId)
            engine.setSpeechRate(curRate)
            val params = Bundle().apply {
                putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, uttId)
            }
            val code = engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, uttId)
            if (code == TextToSpeech.ERROR) {
                synchronized(stateLock) {
                    errorMsg = "系统 TTS 引擎返回错误"
                }
            }
        } catch (e: Exception) {
            synchronized(stateLock) {
                errorMsg = e.message ?: "朗读异常"
            }
        }
        emitState()
    }

    private fun applyVoiceAndLocale(engine: TextToSpeech, text: String, preferredVoiceId: String?) {
        if (!preferredVoiceId.isNullOrBlank()) {
            try {
                val found = engine.voices?.firstOrNull { it.name == preferredVoiceId }
                if (found != null) {
                    engine.voice = found
                    return
                }
            } catch (_: Exception) {
                // 回退至自动语种匹配
            }
        }
        val locale = if (CJK_REGEX.containsMatchIn(text)) Locale.SIMPLIFIED_CHINESE else Locale.US
        try {
            engine.language = locale
        } catch (_: Exception) {
            // 忽略不支持语种异常，交给系统默认音色兜底
        }
    }

    private fun isSleepExpiredLocked(): Boolean {
        val dl = sleepDeadlineMs ?: return false
        return System.currentTimeMillis() >= dl
    }

    private fun scheduleSleepCheck() {
        mainHandler.removeCallbacks(sleepCheckRunnable)
        val delayMs = synchronized(stateLock) {
            val dl = sleepDeadlineMs ?: return@synchronized -1L
            max(200L, dl - System.currentTimeMillis())
        }
        if (delayMs > 0L) {
            mainHandler.postDelayed(sleepCheckRunnable, delayMs)
        }
    }

    private fun checkSleepDeadlineAndStopIfDue() {
        val expired: Boolean
        synchronized(stateLock) {
            expired = (playing || paused) && isSleepExpiredLocked()
            if (expired) {
                stopLocked(newStatus = "sleep_timeout")
            }
        }
        if (expired) {
            releaseAudioAndWakeLock()
            emitState()
            stopForegroundService()
        }
    }

    private fun clampRate(v: Float): Float {
        if (v.isNaN() || v.isInfinite()) return 1.0f
        return max(0.6f, min(2.0f, v))
    }

    private fun requestAudioFocusAndWakeLock() {
        val am = audioManager
        if (am != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest == null) {
                    focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(
                            AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_MEDIA)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build()
                        )
                        .setOnAudioFocusChangeListener(audioFocusListener)
                        .build()
                }
                focusRequest?.let { am.requestAudioFocus(it) }
            } else {
                @Suppress("DEPRECATION")
                am.requestAudioFocus(
                    audioFocusListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN
                )
            }
        }

        val ctx = appContext ?: return
        if (wakeLock == null) {
            val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "VsMReader:NativeTtsWakeLock")
                ?.apply { setReferenceCounted(false) }
        }
        try {
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(WAKE_LOCK_TIMEOUT_MS)
            }
        } catch (_: Exception) {
            // 忽略特定厂商省电限制异常
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
            // ignore
        }
    }

    private fun abandonAudioFocus() {
        val am = audioManager ?: return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                focusRequest?.let { am.abandonAudioFocusRequest(it) }
            } else {
                @Suppress("DEPRECATION")
                am.abandonAudioFocus(audioFocusListener)
            }
        } catch (_: Exception) {
            // ignore
        }
    }

    private fun releaseAudioAndWakeLock() {
        releaseWakeLock()
        abandonAudioFocus()
    }

    private fun startOrUpdateForegroundService(context: Context) {
        try {
            NativeTtsService.start(context)
        } catch (_: Exception) {
            // Android 12+ 极端后台启动限制时保持引擎可播报不崩溃
        }
    }

    private fun stopForegroundService() {
        val ctx = appContext ?: return
        try {
            NativeTtsService.stop(ctx)
        } catch (_: Exception) {
            // ignore
        }
    }

    private fun emitState() {
        val snap = getSnapshot()
        val (curTitle, curSubtitle) = getDisplayMeta()
        onPlaybackVisualUpdate?.invoke(snap, curTitle, curSubtitle)
        onStateChanged?.invoke(snap)
    }
}
