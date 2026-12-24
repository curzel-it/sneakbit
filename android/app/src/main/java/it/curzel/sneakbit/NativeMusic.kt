package it.curzel.sneakbit

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import it.curzel.musicbox.MusicBoxPlayer
import it.curzel.musicbox.NowPlaying
import org.json.JSONObject

/**
 * musicbox played natively for the page (js/musicEngine.js), instead of its wasm in an AudioWorklet.
 * The page calls [post] on `window.musicboxNative`; ten times a second this tells it what is heard
 * (`window.__musicbox`). [away] and [back] hold the music while the app is in the background.
 */
class NativeMusic(private val webView: WebView) {
    private val player = MusicBoxPlayer()
    @Volatile private var answers: Map<String, String> = emptyMap()
    @Volatile private var seq = 0
    private var reportedNothing = false
    private var pausedAway = false
    private val main = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() {
            report()
            main.postDelayed(this, 100)
        }
    }

    init {
        player.next = { answers[it] }
        main.post(tick)
    }

    /** One command from the page, answered with JSON: `prepare` its own, the rest null. */
    @JavascriptInterface
    fun post(json: String): String {
        val m = JSONObject(json)
        if (m.has("seq")) seq = maxOf(seq, m.getInt("seq"))
        val seed = m.optString("seed")
        when (m.getString("op")) {
            "prepare" -> return player.prepare(seed, if (m.isNull("levels")) null else m.getString("levels")).toString()
            "play" -> player.play(seed)
            "stop" -> player.stop()
            "volume" -> player.setVolume(m.getDouble("v"))
            "length" -> {
                val lo = m.optDouble("min", 0.0)
                player.setLength(if (lo > 0) lo..maxOf(lo, m.optDouble("max", lo)) else null)
            }
            "next" -> answers = m.getJSONObject("answers").let { a -> a.keys().asSequence().associateWith { a.getString(it) } }
            "genres" -> player.setGenres(m.getJSONArray("names").let { n -> (0 until n.length()).map(n::getString) })
        }
        return "null"
    }

    fun away() {
        if (player.nowPlaying()?.paused != false) return
        player.pause()
        pausedAway = true
    }

    fun back() {
        if (!pausedAway) return
        pausedAway = false
        player.resume()
    }

    fun release() {
        main.removeCallbacks(tick)
        player.release()
    }

    /** What is heard, to the page; once more when it goes quiet, then nothing until the next play. */
    private fun report() {
        val now = player.nowPlaying()
        if (now == null) {
            if (reportedNothing) return
            reportedNothing = true
        } else {
            reportedNothing = false
        }
        val state = JSONObject().put("seq", seq).put("np", now?.let(::shape) ?: JSONObject.NULL)
        webView.evaluateJavascript("window.__musicbox && window.__musicbox($state)", null)
    }

    /** As musicbox's web nowPlaying() has it. */
    private fun shape(n: NowPlaying) = JSONObject()
        .put("seed", n.seed).put("genre", JSONObject().put("name", n.genre.name).put("label", n.genre.label))
        .put("about", n.about).put("bpm", n.bpm).put("bar", n.bar).put("bars", n.bars).put("barSeconds", n.barSeconds)
        .put("section", JSONObject().put("name", n.section.name).put("bar", n.section.bar).put("bars", n.section.bars))
        .put("at", n.at).put("seconds", n.seconds).put("waiting", n.waiting).put("paused", n.paused).put("dry", n.dry)
        .put("next", n.next?.let { JSONObject().put("seed", it.seed).put("levels", it.levels ?: JSONObject.NULL) } ?: JSONObject.NULL)
}
