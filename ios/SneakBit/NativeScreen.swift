//
//  NativeScreen.swift
//  SneakBit
//
//  The Mac window's fullscreen: taken on launch until a player leaves it, and
//  toggled from the pause menu (js/fullscreen.js).
//

#if os(macOS)
import AppKit
import WebKit

let kScreenPort = "screen"

let kScreenShim = """
window.__shellScreen = {
  on: false,
  full() { return this.on; },
  toggle() { window.webkit.messageHandlers.screen.postMessage("toggle"); },
};
"""

final class NativeScreen: NSObject, WKScriptMessageHandler {
    private static let windowedKey = "windowed"

    private weak var webView: WKWebView?
    private var opened = false
    private var leaving = false

    func attach(to webView: WKWebView) {
        self.webView = webView
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(shown), name: NSWindow.didChangeOcclusionStateNotification, object: nil)
        center.addObserver(self, selector: #selector(entered), name: NSWindow.didEnterFullScreenNotification, object: nil)
        center.addObserver(self, selector: #selector(exited), name: NSWindow.didExitFullScreenNotification, object: nil)
        center.addObserver(self, selector: #selector(closing), name: NSWindow.willCloseNotification, object: nil)
        center.addObserver(self, selector: #selector(quitting), name: NSApplication.willTerminateNotification, object: nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        webView?.window?.toggleFullScreen(nil)
    }

    /// Repeated once the page has loaded, since the window may have changed before the page could hear it.
    func tell() {
        let full = webView?.window?.styleMask.contains(.fullScreen) ?? false
        webView?.evaluateJavaScript("""
        window.__shellScreen && (window.__shellScreen.on = \(full));
        document.dispatchEvent(new Event("fullscreenchange")); null
        """)
    }

    private func mine(_ note: Notification) -> NSWindow? {
        guard let window = webView?.window, note.object as? NSWindow === window else { return nil }
        return window
    }

    @objc private func shown(_ note: Notification) {
        guard !opened, let window = mine(note), window.isVisible else { return }
        opened = true
        window.collectionBehavior.insert(.fullScreenPrimary)
        // The game is played on the keyboard, so it has it without a click.
        window.makeFirstResponder(webView)
        guard !UserDefaults.standard.bool(forKey: Self.windowedKey) else { return }
        // next turn of the loop: a window still being ordered in ignores it.
        DispatchQueue.main.async {
            if !window.styleMask.contains(.fullScreen) { window.toggleFullScreen(nil) }
        }
    }

    @objc private func entered(_ note: Notification) { keep(note, windowed: false) }
    @objc private func exited(_ note: Notification) { keep(note, windowed: true) }

    private func keep(_ note: Notification, windowed: Bool) {
        guard !leaving, mine(note) != nil else { return }
        UserDefaults.standard.set(windowed, forKey: Self.windowedKey)
        tell()
    }

    @objc private func closing(_ note: Notification) {
        if mine(note) != nil { leaving = true }
    }

    @objc private func quitting() { leaving = true }
}
#endif
