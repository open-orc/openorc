/** The name OpenOrc stored an attachment under: the last part of its path, on any platform. */
export function attachmentFile(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** The name the user gave an attachment: its stored file name, less the id that makes it unique. */
export function attachmentName(path: string): string {
  const stored = attachmentFile(path);
  return /^[a-f0-9-]{36}-/.test(stored) ? stored.slice(37) : stored;
}
