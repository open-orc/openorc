/** The name the user gave an attachment: its stored file name, less the id that makes it unique. */
export function attachmentName(path: string): string {
  const stored = path.split(/[\\/]/).pop() ?? path;
  return /^[a-f0-9-]{36}-/.test(stored) ? stored.slice(37) : stored;
}
