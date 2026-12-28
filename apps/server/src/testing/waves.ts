/** How many are under way at once: well under the connections of a pool. */
const WAVE = 5;

/**
 * Makes `count` of something a few at a time. What one person makes waits for the row of that
 * person, each with a connection of the pool in hand, so on a busy machine the last of fifty at
 * once waits longer than the pool lets it.
 */
export async function inWaves(count: number, make: () => Promise<unknown>): Promise<void> {
  for (let left = count; left > 0; left -= WAVE) {
    await Promise.all(Array.from({ length: Math.min(WAVE, left) }, make));
  }
}
