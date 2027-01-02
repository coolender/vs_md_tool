package com.vsmreader.nativetts

import android.app.Activity
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class StartQueueArgs {
    var segments: List<String> = emptyList()
    var startIndex: Int = 0
    var rate: Float = 1.0f
    var voiceId: String? = null
    var title: String? = null
    var subtitle: String? = null
    var sleepDeadlineMs: Long? = null
}

@InvokeArg
class AppendQueueArgs {
    var segments: List<String> = emptyList()
    var subtitle: String? = null
}

@InvokeArg
class TruncateQueueArgs {
    var maxLength: Int = 0
}

@InvokeArg
class StepArgs {
    var delta: Int = 0
}

@InvokeArg
class SetRateArgs {
    var rate: Float = 1.0f
}

@InvokeArg
class SetSleepDeadlineArgs {
    var sleepDeadlineMs: Long? = null
}

@TauriPlugin
class NativeTtsPlugin(private val activity: Activity) : Plugin(activity) {
    override fun load(webView: WebView) {
        NativeTtsEngine.ensureInitialized(activity)
        NativeTtsEngine.onStateChanged = { snapshot ->
            trigger("stateChange", snapshot.toJSObject())
        }
    }

    @Command
    fun isAvailable(invoke: Invoke) {
        NativeTtsEngine.ensureInitialized(activity)
        val snap = NativeTtsEngine.getSnapshot()
        invoke.resolve(
            JSObject().apply {
                put("available", snap.available)
                put("platform", "android")
                put("supportsBackground", snap.available)
            }
        )
    }

    @Command
    fun listVoices(invoke: Invoke) {
        val voices = NativeTtsEngine.listVoices(activity)
        val arr = JSArray()
        for (v in voices) {
            arr.put(
                JSObject().apply {
                    put("id", v.id)
                    put("name", v.name)
                    put("lang", v.lang)
                }
            )
        }
        invoke.resolve(JSObject().apply { put("voices", arr) })
    }

    @Command
    fun startQueue(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(StartQueueArgs::class.java)
            val snap = NativeTtsEngine.startQueue(
                context = activity,
                newSegments = args.segments,
                startIndex = args.startIndex,
                newRate = args.rate,
                newVoiceId = args.voiceId,
                newTitle = args.title,
                newSubtitle = args.subtitle,
                newSleepDeadlineMs = args.sleepDeadlineMs
            )
            invoke.resolve(snap.toJSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "startQueue failed")
        }
    }

    @Command
    fun appendQueue(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(AppendQueueArgs::class.java)
            val snap = NativeTtsEngine.appendQueue(args.segments, args.subtitle)
            invoke.resolve(snap.toJSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "appendQueue failed")
        }
    }

    @Command
    fun truncateQueue(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(TruncateQueueArgs::class.java)
            val snap = NativeTtsEngine.truncateQueue(args.maxLength)
            invoke.resolve(snap.toJSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "truncateQueue failed")
        }
    }

    @Command
    fun pause(invoke: Invoke) {
        invoke.resolve(NativeTtsEngine.pause(fromFocusLoss = false).toJSObject())
    }

    @Command
    fun resume(invoke: Invoke) {
        invoke.resolve(NativeTtsEngine.resume().toJSObject())
    }

    @Command
    fun stop(invoke: Invoke) {
        invoke.resolve(NativeTtsEngine.stop().toJSObject())
    }

    @Command
    fun step(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(StepArgs::class.java)
            invoke.resolve(NativeTtsEngine.step(args.delta).toJSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "step failed")
        }
    }

    @Command
    fun setRate(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(SetRateArgs::class.java)
            invoke.resolve(NativeTtsEngine.setRate(args.rate).toJSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "setRate failed")
        }
    }

    @Command
    fun setSleepDeadline(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(SetSleepDeadlineArgs::class.java)
            invoke.resolve(NativeTtsEngine.setSleepDeadline(args.sleepDeadlineMs).toJSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "setSleepDeadline failed")
        }
    }

    @Command
    fun getState(invoke: Invoke) {
        invoke.resolve(NativeTtsEngine.getSnapshot().toJSObject())
    }
}
