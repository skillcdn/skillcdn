/** Far more than a line or a paragraph of any document: 256 KiB. */
export const LONG = 256 * 1024;

/** What `work` answers, and how long it took to answer, in milliseconds. */
export function timed<T>(work: () => T): { readonly value: T; readonly ms: number } {
  const started = Date.now();
  const value = work();
  return { value, ms: Date.now() - started };
}
