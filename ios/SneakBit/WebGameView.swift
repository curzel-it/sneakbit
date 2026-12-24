//
//  WebGameView.swift
//  SneakBit
//
//  Full-screen WKWebView that runs the bundled web game. Thin wrapper — all
//  game logic lives in the web build; this only configures WebKit for a
//  game-like, offline, edge-to-edge experience and points it at the bundled
//  shell served by BundleSchemeHandler.
//

import SwiftUI
import WebKit

#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Name js/haptics.js posts to: `window.webkit.messageHandlers.haptics`.
/// Its presence is also what tells the web build it's running inside this
/// shell and should prefer the bridge over navigator.vibrate.
let kHapticsHandler = "haptics"

/// Name js/nativeBridge.js posts the save mirror to.
let kSaveMirrorHandler = "saveMirror"

#if !os(macOS)
/// Turns a haptic request from the web build into taptic-engine feedback.
///
/// The message body is the kind js/haptics.js sends — "tap" for a d-pad step
/// or the menu button, "action" for melee/throw/interact. Durations don't
/// cross the bridge: they're a Vibration-API concept and mean nothing here,
/// so the style is chosen on this side.
///
/// WKScriptMessageHandler callbacks arrive on the main thread, which is where
/// UIFeedbackGenerator must be used.
final class HapticsHandler: NSObject, WKScriptMessageHandler {
    private let light = UIImpactFeedbackGenerator(style: .light)
    private let medium = UIImpactFeedbackGenerator(style: .medium)

    override init() {
        super.init()
        // Warm the engine so the very first tap of a session isn't late.
        light.prepare()
        medium.prepare()
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        let generator = (message.body as? String) == "action" ? medium : light
        generator.impactOccurred()
        // Taps come in bursts (a thumb on the d-pad); keep it warm for the next.
        generator.prepare()
    }
}
#endif

/// Persists the save the web build hands over, so the playthrough survives a
/// cleared or corrupted WebKit store. Fire-and-forget by design: the mirror is
/// a backup, localStorage stays authoritative, and a failed write must never
/// interrupt play.
///
/// The body is a serialized saveBlob envelope. Message-handler callbacks arrive
/// on the main thread, so the file write is pushed off it — this fires on every
/// zone change and would otherwise hitch the frame.
final class SaveMirrorHandler: NSObject, WKScriptMessageHandler {
    private let queue = DispatchQueue(label: "it.curzel.bitscape.saveMirror", qos: .utility)

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard let text = message.body as? String else { return }
        queue.async { NativeState.writeMirror(text) }
    }
}

struct WebGameView {
    func makeWebView(_ coordinator: Coordinator) -> WKWebView {
        let config = WKWebViewConfiguration()

        // Serve the bundled web/ tree over app:// (offline, real host).
        config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: kAppScheme)

        // Haptics for the on-screen touch controls. WebKit ships neither the
        // Vibration API nor gamepad rumble, so js/haptics.js posts here instead
        // and we drive the taptic engine — impact feedback rather than a buzz,
        // which is the better control on this hardware anyway.
        #if !os(macOS)
        config.userContentController.add(HapticsHandler(), name: kHapticsHandler)
        #endif

        // Save mirror. BundleSchemeHandler serves the game its saved state at
        // boot, but WebKit drops request bodies from scheme-handler tasks, so
        // the write half comes back over a message handler instead.
        config.userContentController.add(SaveMirrorHandler(), name: kSaveMirrorHandler)

        // The music, played natively rather than as musicbox's wasm.
        config.userContentController.addScriptMessageHandler(coordinator.music, contentWorld: .page,
                                                             name: NativeMusic.name)
        #if os(macOS)
        config.userContentController.add(coordinator.screen, name: kScreenPort)
        config.userContentController.addUserScript(WKUserScript(source: kScreenShim,
                                                                injectionTime: .atDocumentStart,
                                                                forMainFrameOnly: true))
        #endif

        // Games autoplay music/SFX and render the canvas inline — never use the
        // native fullscreen media UI or require a tap before audio.
        #if !os(macOS)
        config.allowsInlineMediaPlayback = true
        #endif
        config.mediaTypesRequiringUserActionForPlayback = []
        config.suppressesIncrementalRendering = false

        // The default persistent store keeps the game's localStorage saves
        // across launches and app updates. It's still opaque and keyed by the
        // page origin, so NativeState mirrors the save to Documents as well —
        // which also means kAppScheme/kAppHost must never change, or every
        // unmirrored save is orphaned.

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = coordinator
        webView.uiDelegate = coordinator
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false

        #if os(macOS)
        webView.underPageBackgroundColor = .black
        coordinator.screen.attach(to: webView)
        #else
        // Opaque on purpose: the game paints every pixel and the background
        // below is black anyway, so there's nothing to blend against. Leaving
        // it transparent makes the compositor blend the whole web view every
        // frame for no benefit — pure cost on a game that redraws constantly.
        webView.isOpaque = true
        webView.backgroundColor = .black
        webView.scrollView.backgroundColor = .black

        // The game owns the whole surface: kill scroll, bounce, zoom and inset
        // so touch input reaches the canvas/overlays unmolested.
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.maximumZoomScale = 1
        webView.scrollView.minimumZoomScale = 1
        #endif

        // Surface the page console in Xcode during development.
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif

        if let url = URL(string: kAppEntryURL) {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    static func openOutside(_ url: URL) {
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        UIApplication.shared.open(url)
        #endif
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let music = NativeMusic()
        #if os(macOS)
        let screen = NativeScreen()

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            screen.tell()
        }

        // WKWebView on the Mac has no file picker of its own.
        func webView(_ webView: WKWebView,
                     runOpenPanelWith parameters: WKOpenPanelParameters,
                     initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void) {
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = parameters.allowsMultipleSelection
            panel.canChooseDirectories = false
            panel.begin { response in
                completionHandler(response == .OK ? panel.urls : nil)
            }
        }
        #endif

        // target="_blank" links open in the browser. Pages of the game's own
        // origin aren't all bundled, so those go to the site.
        func webView(_ webView: WKWebView,
                     createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            guard let url = navigationAction.request.url,
                  var parts = URLComponents(url: url, resolvingAgainstBaseURL: true)
            else { return nil }
            if parts.scheme == kAppScheme { parts.scheme = "https" }
            if parts.scheme == "http" || parts.scheme == "https", let outside = parts.url {
                WebGameView.openOutside(outside)
            }
            return nil
        }

        // The game never legitimately navigates away from the bundled origin.
        // Keep it inside app:// (and let WebSocket/fetch to the relay through —
        // those aren't navigations); open any real http(s) link externally.
        func webView(_ webView: WKWebView,
                     decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.cancel); return
            }
            if url.scheme == kAppScheme {
                decisionHandler(.allow)
            } else if url.scheme == "http" || url.scheme == "https" {
                WebGameView.openOutside(url)
                decisionHandler(.cancel)
            } else {
                decisionHandler(.cancel)
            }
        }
    }
}

#if os(macOS)
extension WebGameView: NSViewRepresentable {
    func makeNSView(context: Context) -> WKWebView { makeWebView(context.coordinator) }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator() }
}
#else
extension WebGameView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView { makeWebView(context.coordinator) }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator() }
}
#endif
