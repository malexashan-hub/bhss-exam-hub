/** Rush flag: a submission averaging under RUSH_SECONDS_PER_ANSWER per answered question (with at least RUSH_MIN_ANSWERS answers) alerts the Director. */
export const RUSH_MIN_ANSWERS = 10;
export const RUSH_SECONDS_PER_ANSWER = 15;
export const WATERMARK_MOVE_MS = 15_000;

export function isRushSubmission(answered: number, elapsedSeconds: number): boolean {
  return answered >= RUSH_MIN_ANSWERS && elapsedSeconds >= 0 && elapsedSeconds < answered * RUSH_SECONDS_PER_ANSWER;
}

/** Where the moving watermark sits (percent of the card) for a student at a given tick; stays inside the card. */
export function watermarkSpot(seed: string, tick: number): { x: number; y: number } {
  let h = 2166136261;
  for (const c of `${seed}:${tick}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return { x: 4 + (h % 56), y: 6 + ((h >>> 8) % 76) };
}
