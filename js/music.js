// Background music: one continuous musicbox station, the same wherever the
// player is.
//
// On the web nothing sounds before the first keypress or tap; the desktop and
// mobile apps start on their own.

import { getSettings } from "./settings.js";
import { getNativeState } from "./nativeBridge.js";
import * as engine from "./musicEngine.js";
import { GENRES, LENGTH, packSong, songAfter, unpackSong } from "./musicStation.js";
import { OPENER, OPENER_MUSICBOX } from "./musicOpener.js";

const KEPT_KEY = "sneakbit.music.next.v1";
const KEEP_EVERY_MS = 5000;

const session = `sneakbit:${Date.now()}`;
let installed = false;
let unlocked = false;
let playing = false;
let starting = null;
let opened = null;
let last = null;
let audioContext = null;

export function installMusic() {
  installed = true;
  unlocked = engine.isNativeEngine() || getNativeState()?.platform === "electron";
  engine.useAudioContext(ensureContext);
  for (const type of ["keydown", "pointerdown", "touchend"]) window.addEventListener(type, onGesture, true);
  setInterval(keepNextSong, KEEP_EVERY_MS);
  // Loaded ahead, so the first gesture has nothing left to wait for.
  engine.load().catch((e) => console.warn("[music]", e));
  refreshMusicVolume();
}

export function refreshMusicVolume() {
  if (!installed) return;
  const volume = musicVolume();
  engine.setVolume(volume);
  if (volume === 0) {
    if (!playing) return;
    keepNextSong();
    engine.stop();
    playing = false;
  } else if (unlocked && !playing) {
    starting ??= start()
      .catch((e) => console.warn("[music]", e))
      .finally(() => { starting = null; });
  }
}

// Safari unlocks an AudioContext only from inside a gesture, so it is made and
// resumed here rather than once the engine asks for it.
function onGesture() {
  unlocked = true;
  if (!engine.isNativeEngine() && musicVolume() > 0) {
    const context = ensureContext();
    if (context?.state === "suspended") context.resume().catch(() => {});
  }
  refreshMusicVolume();
}

function ensureContext() {
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!audioContext && Ctor) audioContext = new Ctor();
  return audioContext;
}

async function start() {
  await engine.load();
  if (!opened) {
    engine.tune({ genres: GENRES, length: LENGTH, next: (seed) => songAfter(session, seed) });
    opened = await openingSong();
  }
  if (musicVolume() === 0) return;
  engine.setVolume(musicVolume());
  engine.play(last ? songAfter(session, last) : opened);
  playing = true;
}

// The song the last launch measured to come next, else the one shipped measured.
async function openingSong() {
  let stored = null;
  try { stored = localStorage.getItem(KEPT_KEY); } catch { /* ignore */ }
  const kept = unpackSong(stored, OPENER_MUSICBOX);
  if (kept && (await engine.prepare(kept.seed, kept.levels))) return kept.seed;
  await engine.prepare(OPENER.seed, OPENER.levels);
  return OPENER.seed;
}

function keepNextSong() {
  if (!playing) return;
  const now = engine.nowPlaying();
  if (now?.seed) last = now.seed;
  if (!now?.next?.levels) return;
  try { localStorage.setItem(KEPT_KEY, packSong(now.next, OPENER_MUSICBOX)); } catch { /* ignore */ }
}

function musicVolume() {
  const s = getSettings();
  if (s.muted) return 0;
  return Math.min(1, Math.max(0, s.musicVolume ?? 0.4));
}
