package com.edith.voice

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.sqrt

class EdithVoiceModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var speechRecognizer: SpeechRecognizer? = null
    private var mediaPlayer: MediaPlayer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val isRecordingWhisper = AtomicBoolean(false)
    private var whisperThread: Thread? = null

    override fun getName(): String = "EdithVoice"

    init {
        mainHandler.post {
            tts = TextToSpeech(reactContext) { status ->
                ttsReady = status == TextToSpeech.SUCCESS
                if (ttsReady) {
                    tts?.language = Locale.ENGLISH
                    tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {
                            emit("onSpeakStart", null)
                        }

                        override fun onDone(utteranceId: String?) {
                            emit("onSpeakDone", null)
                        }

                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            emit("onSpeakDone", null)
                        }
                    })
                }
            }
        }
    }

    private fun emit(eventName: String, params: com.facebook.react.bridge.WritableMap?) {
        if (!reactContext.hasActiveReactInstance()) return
        reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(eventName, params)
    }

    private fun normalizeTranscript(raw: String): String {
        var text = raw.trim()
        if (text.isEmpty()) return ""
        val wakePattern = Regex(
            "\\b(hey|hi|hello|ok|okay|yo|dear)\\s+(idiot|idiots|edeth|eddie|edit|eddy|a death|eat it|e death)\\b",
            RegexOption.IGNORE_CASE
        )
        text = wakePattern.replace(text) { m -> "${m.groupValues[1]} EDITH" }
        val soloPattern = Regex("\\b(e\\.?\\s*d\\.?\\s*i\\.?\\s*t\\.?\\s*h\\.?|edeth|edith)\\b", RegexOption.IGNORE_CASE)
        text = soloPattern.replace(text, "EDITH")
        return text.replace(Regex("\\s+"), " ").trim()
    }

    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Int) {}

    /**
     * Records 16kHz 16-bit mono PCM audio with VAD auto-stop and sends WAV to EDITH Whisper STT.
     */
    @ReactMethod
    fun startWhisperListening(uploadUrl: String, authToken: String?, promise: Promise) {
        val granted = ContextCompat.checkSelfPermission(
            reactContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            promise.reject("NO_PERMISSION", "Microphone permission not granted")
            return
        }

        if (isRecordingWhisper.get()) {
            promise.resolve(true)
            return
        }

        val sampleRate = 16000
        val minBuf = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        val bufSize = maxOf(minBuf * 2, 4096)

        val recorder = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                bufSize
            )
        } catch (e: Exception) {
            promise.reject("REC_ERROR", e.message ?: "Unable to initialize AudioRecord")
            return
        }

        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            promise.reject("REC_INIT", "AudioRecord initialization failed")
            return
        }

        isRecordingWhisper.set(true)
        promise.resolve(true)

        whisperThread = Thread {
            val pcmOut = ByteArrayOutputStream()
            val shortBuf = ShortArray(1024)
            var heardSpeech = false
            var silenceMs = 0L
            val startMs = System.currentTimeMillis()
            var lastRmsEmit = 0L

            try {
                recorder.startRecording()
                emit("onVoiceStart", null)

                while (isRecordingWhisper.get()) {
                    val read = recorder.read(shortBuf, 0, shortBuf.size)
                    if (read <= 0) continue

                    var sumSq = 0.0
                    for (i in 0 until read) {
                        val s = shortBuf[i].toInt()
                        pcmOut.write(s and 0xFF)
                        pcmOut.write((s shr 8) and 0xFF)
                        sumSq += (s * s).toDouble()
                    }
                    val rms = sqrt(sumSq / read) / 32768.0
                    val level = (rms * 420.0).coerceIn(0.0, 100.0).toInt()
                    val now = System.currentTimeMillis()
                    if (now - lastRmsEmit > 80) {
                        lastRmsEmit = now
                        emit("onVoiceRms", Arguments.createMap().apply { putInt("level", level) })
                    }

                    val chunkMs = (read * 1000L) / sampleRate
                    if (level >= 11) {
                        heardSpeech = true
                        silenceMs = 0L
                    } else if (heardSpeech) {
                        silenceMs += chunkMs
                        if (silenceMs >= 1150L) break
                    } else if (now - startMs > 6500L) {
                        break
                    }
                    if (now - startMs > 15000L) break
                }
            } catch (e: Exception) {
                emit("onVoiceError", Arguments.createMap().apply {
                    putInt("code", -1)
                    putString("message", e.message ?: "Recording failed")
                })
                return@Thread
            } finally {
                isRecordingWhisper.set(false)
                try {
                    recorder.stop()
                } catch (_: Exception) {}
                recorder.release()
                emit("onVoiceEnd", null)
            }

            val pcmBytes = pcmOut.toByteArray()
            if (pcmBytes.size < 3200) {
                emit("onVoiceError", Arguments.createMap().apply {
                    putInt("code", SpeechRecognizer.ERROR_SPEECH_TIMEOUT)
                    putString("message", "No speech input")
                })
                return@Thread
            }

            try {
                emit("onVoicePartial", Arguments.createMap().apply {
                    putString("text", "Transcribing with Whisper...")
                })
                val wavBytes = wrapPcmAsWav(pcmBytes, sampleRate, 1, 16)
                val transcript = normalizeTranscript(uploadWavToWhisper(uploadUrl, wavBytes, authToken))
                if (transcript.isNotEmpty()) {
                    emit("onVoiceResult", Arguments.createMap().apply {
                        putString("text", transcript)
                    })
                } else {
                    emit("onVoiceError", Arguments.createMap().apply {
                        putInt("code", SpeechRecognizer.ERROR_NO_MATCH)
                        putString("message", "No speech recognized")
                    })
                }
            } catch (e: Exception) {
                emit("onVoiceError", Arguments.createMap().apply {
                    putInt("code", -2)
                    putString("message", "Whisper STT error: ${e.message}")
                })
            }
        }.apply { start() }
    }

    private fun wrapPcmAsWav(pcm: ByteArray, sampleRate: Int, channels: Int, bitsPerSample: Int): ByteArray {
        val out = ByteArrayOutputStream(44 + pcm.size)
        val dos = DataOutputStream(out)
        val byteRate = sampleRate * channels * bitsPerSample / 8
        val blockAlign = channels * bitsPerSample / 8

        fun writeIntLE(v: Int) {
            dos.write(v and 0xFF)
            dos.write((v shr 8) and 0xFF)
            dos.write((v shr 16) and 0xFF)
            dos.write((v shr 24) and 0xFF)
        }

        fun writeShortLE(v: Int) {
            dos.write(v and 0xFF)
            dos.write((v shr 8) and 0xFF)
        }

        dos.writeBytes("RIFF")
        writeIntLE(36 + pcm.size)
        dos.writeBytes("WAVEfmt ")
        writeIntLE(16)
        writeShortLE(1)
        writeShortLE(channels)
        writeIntLE(sampleRate)
        writeIntLE(byteRate)
        writeShortLE(blockAlign)
        writeShortLE(bitsPerSample)
        dos.writeBytes("data")
        writeIntLE(pcm.size)
        dos.write(pcm)
        dos.flush()
        return out.toByteArray()
    }

    private fun uploadWavToWhisper(uploadUrl: String, wavBytes: ByteArray, authToken: String?): String {
        val boundary = "EdithBoundary${System.currentTimeMillis()}"
        val conn = (URL(uploadUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 8000
            readTimeout = 30000
            doOutput = true
            setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
            if (!authToken.isNullOrBlank()) {
                setRequestProperty("Authorization", "Bearer $authToken")
            }
        }
        try {
            DataOutputStream(conn.outputStream).use { out ->
                out.writeBytes("--$boundary\r\n")
                out.writeBytes("Content-Disposition: form-data; name=\"file\"; filename=\"voice.wav\"\r\n")
                out.writeBytes("Content-Type: audio/wav\r\n\r\n")
                out.write(wavBytes)
                out.writeBytes("\r\n--$boundary--\r\n")
                out.flush()
            }
            val code = conn.responseCode
            val stream: InputStream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream.bufferedReader().use { it.readText() }
            if (code !in 200..299) {
                throw RuntimeException("HTTP $code: $body")
            }
            return JSONObject(body).optString("text", "")
        } finally {
            conn.disconnect()
        }
    }

    @ReactMethod
    fun startListening(locale: String?, promise: Promise) {
        val granted = ContextCompat.checkSelfPermission(
            reactContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            promise.reject("NO_PERMISSION", "Microphone permission not granted")
            return
        }

        mainHandler.post {
            try {
                if (!SpeechRecognizer.isRecognitionAvailable(reactContext)) {
                    promise.reject("UNAVAILABLE", "Speech recognition service unavailable on device")
                    return@post
                }

                speechRecognizer?.destroy()
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(reactContext).apply {
                    setRecognitionListener(object : RecognitionListener {
                        override fun onReadyForSpeech(params: Bundle?) {
                            emit("onVoiceStart", null)
                        }

                        override fun onBeginningOfSpeech() {}

                        override fun onRmsChanged(rmsdB: Float) {
                            val normalized = ((rmsdB + 2f) * 8f).coerceIn(0f, 100f).toInt()
                            emit("onVoiceRms", Arguments.createMap().apply { putInt("level", normalized) })
                        }

                        override fun onBufferReceived(buffer: ByteArray?) {}

                        override fun onEndOfSpeech() {
                            emit("onVoiceEnd", null)
                        }

                        override fun onError(error: Int) {
                            emit("onVoiceError", Arguments.createMap().apply {
                                putInt("code", error)
                                putString("message", mapSpeechError(error))
                            })
                        }

                        override fun onResults(results: Bundle?) {
                            val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            val rawText = list?.firstOrNull() ?: ""
                            val text = normalizeTranscript(rawText)
                            emit("onVoiceResult", Arguments.createMap().apply { putString("text", text) })
                        }

                        override fun onPartialResults(partialResults: Bundle?) {
                            val list = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            val rawText = list?.firstOrNull() ?: ""
                            val text = normalizeTranscript(rawText)
                            if (text.isNotEmpty()) {
                                emit("onVoicePartial", Arguments.createMap().apply { putString("text", text) })
                            }
                        }

                        override fun onEvent(eventType: Int, params: Bundle?) {}
                    })
                }

                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(
                        RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                        RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                    )
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale ?: "en-US")
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                }

                speechRecognizer?.startListening(intent)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("STT_ERROR", e.message ?: "Failed to start listening")
            }
        }
    }

    @ReactMethod
    fun stopListening(promise: Promise) {
        isRecordingWhisper.set(false)
        mainHandler.post {
            try {
                speechRecognizer?.stopListening()
                promise.resolve(true)
            } catch (_: Exception) {
                promise.resolve(false)
            }
        }
    }

    @ReactMethod
    fun speakUrl(url: String, fallbackText: String, rate: Double, authToken: String?) {
        mainHandler.post {
            stopMediaPlayerOnly()
            try {
                val player = MediaPlayer().apply {
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
                            .build()
                    )
                    if (!authToken.isNullOrBlank()) {
                        setDataSource(
                            reactContext,
                            android.net.Uri.parse(url),
                            mapOf("Authorization" to "Bearer $authToken")
                        )
                    } else {
                        setDataSource(url)
                    }
                    setOnPreparedListener { mp ->
                        emit("onSpeakStart", null)
                        mp.start()
                    }
                    setOnCompletionListener {
                        stopMediaPlayerOnly()
                        emit("onSpeakDone", null)
                    }
                    setOnErrorListener { _, _, _ ->
                        stopMediaPlayerOnly()
                        speakViaTtsFallback(fallbackText, rate.toFloat())
                        true
                    }
                    prepareAsync()
                }
                mediaPlayer = player
            } catch (_: Exception) {
                speakViaTtsFallback(fallbackText, rate.toFloat())
            }
        }
    }

    @ReactMethod
    fun speakText(text: String, rate: Double) {
        mainHandler.post {
            stopMediaPlayerOnly()
            speakViaTtsFallback(text, rate.toFloat())
        }
    }

    @ReactMethod
    fun stopSpeaking() {
        mainHandler.post {
            stopMediaPlayerOnly()
            try {
                tts?.stop()
            } catch (_: Exception) {}
            emit("onSpeakDone", null)
        }
    }

    private fun speakViaTtsFallback(text: String, rate: Float) {
        if (!ttsReady || text.isBlank()) {
            emit("onSpeakDone", null)
            return
        }
        try {
            tts?.setSpeechRate(rate.coerceIn(0.5f, 1.8f))
            tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, UUID.randomUUID().toString())
        } catch (_: Exception) {
            emit("onSpeakDone", null)
        }
    }

    private fun stopMediaPlayerOnly() {
        try {
            mediaPlayer?.let {
                if (it.isPlaying) it.stop()
                it.reset()
                it.release()
            }
        } catch (_: Exception) {}
        mediaPlayer = null
    }

    private fun mapSpeechError(code: Int): String = when (code) {
        SpeechRecognizer.ERROR_AUDIO -> "Audio recording error"
        SpeechRecognizer.ERROR_CLIENT -> "Client error"
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission required"
        SpeechRecognizer.ERROR_NETWORK -> "Speech network error"
        SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Speech network timeout"
        SpeechRecognizer.ERROR_NO_MATCH -> "No speech recognized"
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "Recognizer busy"
        SpeechRecognizer.ERROR_SERVER -> "Speech server error"
        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "No speech input"
        else -> "Speech error ($code)"
    }

    override fun invalidate() {
        super.invalidate()
        isRecordingWhisper.set(false)
        mainHandler.post {
            speechRecognizer?.destroy()
            speechRecognizer = null
            stopMediaPlayerOnly()
            tts?.shutdown()
            tts = null
        }
    }
}
