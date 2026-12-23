//
//  SneakBitApp.swift
//  SneakBit
//
//  Created by Federico Curzel on 29/06/26.
//

import SwiftUI

@main
struct SneakBitApp: App {
    init() {
        // Without this the WKWebView's game audio is muted by the silent switch.
        AudioSession.activate()
    }

    var body: some Scene {
        #if os(macOS)
        // One window: two would be two games writing the same save.
        Window("SneakBit", id: "game") {
            ContentView()
        }
        .defaultSize(width: 1280, height: 720)
        #else
        WindowGroup {
            ContentView()
        }
        #endif
    }
}
