// musicbox, wherever the page runs. In the iOS, Mac and Android apps it is
// musicbox's native player (NativeMusic.swift, NativeMusic.kt) over the
// "musicbox" bridge; on the web and in Electron it is musicbox's wasm.
//
// The native player asks for the next song on its own thread and cannot wait
// for the page, so the page hands it the answers ahead.

const CHAIN = 8;

let app;
let web = null;
let loading = null;
let nextSong = null;
let volume = 0;
let context = null;
let seq = 0;
let heard = null;

function bridge() {
  if (app !== undefined) return app;
  const ios = globalThis.webkit?.messageHandlers?.musicbox;
  const android = globalThis.musicboxNative;
  app = null;
  if (ios) app = (msg) => Promise.resolve(ios.postMessage(msg));
  else if (android) app = async (msg) => JSON.parse(android.post(JSON.stringify(msg)));
  return app;
}

function send(msg) {
  bridge()(msg).catch((e) => console.warn("[music]", e));
}

export function isNativeEngine() {
  return !!bridge();
}

/** Web only: the AudioContext musicbox plays into. @param {() => AudioContext | null} fn */
export function useAudioContext(fn) {
  context = fn;
}

export function load() {
  if (loading) return loading;
  if (bridge()) {
    globalThis.__musicbox = (state) => {
      if (state.seq >= seq) heard = state.np;
      if (heard?.seed) answerAhead(heard.seed);
    };
    loading = Promise.resolve();
  } else {
    loading = import("../node_modules/musicbox/web/index.js").then(async (m) => {
      await m.ready();
      if (context) m.useAudioContext(context);
      web = m;
    });
  }
  return loading;
}

/** @param {{genres: readonly string[], length: number[], next: (playing: string) => string}} station */
export function tune({ genres, length, next }) {
  nextSong = next;
  if (bridge()) {
    send({ op: "genres", names: genres });
    send({ op: "length", min: length[0], max: length[1] });
    return;
  }
  web.setGenres([...genres]);
  web.setLength([...length]);
  web.setNext(next);
  web.setVolume(volume);
}

function answerAhead(from) {
  const answers = {};
  let song = from;
  for (let i = 0; i < CHAIN; i++) song = answers[song] = nextSong(song);
  send({ op: "next", answers });
}

/** Gets `seed` ready to start at once. @returns {Promise<boolean>} whether `levels` were taken */
export async function prepare(seed, levels) {
  if (bridge()) return !!(await bridge()({ op: "prepare", seed, levels }));
  return !!(await web.prepare(seed, levels));
}

export function play(seed) {
  if (!bridge()) return web.play(seed);
  answerAhead(seed);
  heard = null;
  send({ op: "play", seed, seq: ++seq });
}

export function stop() {
  if (!bridge()) return web?.stop();
  heard = null;
  send({ op: "stop", seq: ++seq });
}

export function setVolume(v) {
  if (v === volume) return;
  volume = v;
  if (bridge()) send({ op: "volume", v });
  else web?.setVolume(v);
}

/** musicbox's nowPlaying(), or null. */
export function nowPlaying() {
  return bridge() ? heard : (web?.nowPlaying() ?? null);
}
