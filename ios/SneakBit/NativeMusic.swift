//
//  NativeMusic.swift
//  SneakBit
//
//  musicbox played natively for the page (js/musicEngine.js), instead of its wasm in an AudioWorklet.
//  The page sends commands to the "musicbox" handler; ten times a second this tells it what is heard
//  (`window.__musicbox`). The music stops where it is while the app is in the background.
//

import AVFoundation
import MusicBox
import WebKit

#if os(macOS)
import AppKit
private let wentAway = NSApplication.didHideNotification
private let cameBack = NSApplication.didUnhideNotification
#else
import UIKit
private let wentAway = UIApplication.didEnterBackgroundNotification
private let cameBack = UIApplication.willEnterForegroundNotification
#endif

final class NativeMusic: NSObject, WKScriptMessageHandlerWithReply {
    /// `window.webkit.messageHandlers.musicbox`.
    static let name = "musicbox"

    private let player = MusicBoxPlayer()
    private let answers = Answers()
    private weak var webView: WKWebView?
    private var seq = 0
    private var reportedNothing = false
    private var timer: Timer?
    private var pausedAway = false

    override init() {
        super.init()
        let answers = answers
        player.next = { playing in answers[playing] }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(away), name: wentAway, object: nil)
        center.addObserver(self, selector: #selector(back), name: cameBack, object: nil)
    }

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard let m = message.body as? [String: Any], let op = m["op"] as? String else {
            return replyHandler(nil, "musicbox: not a command")
        }
        webView = message.webView
        if let s = m["seq"] as? Int { seq = max(seq, s) }
        let seed = m["seed"] as? String ?? ""
        switch op {
        case "prepare":
            return replyHandler(player.prepare(seed, levels: m["levels"] as? String), nil)
        case "play":
            do { try player.play(seed) } catch { return replyHandler(nil, "musicbox: \(error)") }
            startReporting()
        case "stop":
            player.stop()
        case "volume":
            player.setVolume(m["v"] as? Double ?? 0)
        case "length":
            let lo = m["min"] as? Double ?? 0
            let hi = m["max"] as? Double ?? 0
            player.setLength(lo > 0 ? lo...max(lo, hi) : nil)
        case "genres":
            player.setGenres(m["names"] as? [String] ?? [])
        case "next":
            answers.set(m["answers"] as? [String: String] ?? [:])
        default:
            return replyHandler(nil, "musicbox: no command \(op)")
        }
        replyHandler(nil, nil)
        if op == "play" || op == "stop" { report() }
    }

    @objc private func away() {
        guard player.nowPlaying().map({ !$0.paused }) ?? false else { return }
        player.pause()
        pausedAway = true
    }

    /// After a call or Siri iOS stopped the engine, which resume() alone would not start again.
    @objc private func back() {
        if !player.engine.isRunning { try? player.engine.start() }
        guard pausedAway else { return }
        pausedAway = false
        player.resume()
    }

    private func startReporting() {
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.report() }
        }
    }

    /// What is heard, to the page; once more when it goes quiet, then nothing until the next play.
    private func report() {
        let now = player.nowPlaying()
        if now == nil {
            if reportedNothing { return }
            reportedNothing = true
        } else {
            reportedNothing = false
        }
        let state: [String: Any] = ["seq": seq, "np": now.map(Self.shape) ?? NSNull()]
        guard let webView, let data = try? JSONSerialization.data(withJSONObject: state),
              let json = String(data: data, encoding: .utf8)
        else { return }
        webView.evaluateJavaScript("window.__musicbox && window.__musicbox(\(json))")
    }

    /// As musicbox's web nowPlaying() has it.
    private static func shape(_ n: MusicBox.NowPlaying) -> [String: Any] {
        [
            "seed": n.seed, "genre": ["name": n.genre.name, "label": n.genre.label], "about": n.about,
            "bpm": n.bpm, "bar": n.bar, "bars": n.bars, "barSeconds": n.barSeconds,
            "section": ["name": n.section.name, "bar": n.section.bar, "bars": n.section.bars],
            "at": n.at, "seconds": n.seconds, "waiting": n.waiting, "paused": n.paused, "dry": n.dry,
            "next": n.next.map { ["seed": $0.seed, "levels": $0.levels ?? NSNull()] as [String: Any] } ?? NSNull(),
        ]
    }
}

/// The page's answers to "what comes after this one", read on the player's thread.
nonisolated private final class Answers: @unchecked Sendable {
    private let lock = NSLock()
    private var map: [String: String] = [:]

    func set(_ next: [String: String]) {
        lock.lock()
        map = next
        lock.unlock()
    }

    subscript(playing: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        return map[playing]
    }
}
