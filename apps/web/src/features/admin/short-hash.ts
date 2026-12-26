/** The start of a picture's hash: enough to tell it from the others and to find it in the log. */
export function shortHash(hash: string): string {
  return hash.slice(0, 12);
}
