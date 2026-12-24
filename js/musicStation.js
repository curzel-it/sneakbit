// The one station the game plays: which genres, how long a song, and which song
// comes next. Pure, so the Node tests and tools/musicOpener.mjs can import it.

const MIX = Object.freeze({ chiptune: 11, tavern: 2, celtic: 2, boss: 2, synthwave: 2, futurefunk: 1 });

/** The list musicbox draws a song's genre from: each genre repeated by its share. */
export const GENRES = Object.freeze(Object.entries(MIX).flatMap(([genre, share]) => Array(share).fill(genre)));

/** @type {number[]} */
export const LENGTH = [120, 180];

export const OPENER_SEED = "sneakbit-4";

const MIX_ID = `${GENRES.join(",")}|${LENGTH.join("-")}`;

/** The song after `playing` in a launch's session, numbered from the one it opened with. @param {string} session @param {string} playing */
export function songAfter(session, playing) {
  const track = playing.startsWith(`${session}:`) ? Number(playing.slice(session.length + 1)) || 0 : 0;
  return `${session}:${track + 1}`;
}

/** What to store so the next launch can start on this song at once. @param {{seed: string, levels: string}} song @param {string} engine */
export function packSong({ seed, levels }, engine) {
  return JSON.stringify({ seed, levels, engine, mix: MIX_ID });
}

/**
 * A stored song, only while the musicbox and the mix that measured it are unchanged.
 * @param {string | null} text @param {string} engine
 * @returns {{seed: string, levels: string} | null}
 */
export function unpackSong(text, engine) {
  try {
    const kept = JSON.parse(text ?? "null");
    if (kept?.engine !== engine || kept?.mix !== MIX_ID) return null;
    return typeof kept.seed === "string" && typeof kept.levels === "string" ? { seed: kept.seed, levels: kept.levels } : null;
  } catch {
    return null;
  }
}
