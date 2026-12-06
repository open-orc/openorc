import type { OutlineLine } from "./outline.js";

/** The app and window a look read, or a step acted in. */
export interface Target {
  app: string;
  window?: string;
}

const targetKey = (target: Target): string => `${target.app}\n${target.window ?? ""}`;

/** How many looks a conversation keeps short names for. Older refs are answered with "look again". */
const KEPT_LOOKS = 40;

/** `a`, `b` … `z`, `aa`, `ab` …: the short name of a conversation's nth look. */
function aliasFor(index: number): string {
  let name = "";
  for (let n = index; n >= 0; n = Math.floor(n / 26) - 1) name = String.fromCharCode(97 + (n % 26)) + name;
  return name;
}

/**
 * What one conversation has seen of the computer: the short name of each look, which gives its refs, and the last
 * outline of each window, which the next look is compared with.
 */
export class Desk {
  private readonly looks = new Map<string, { id: string; target: Target }>();
  private readonly aliases = new Map<string, string>();
  private readonly outlines = new Map<string, OutlineLine[]>();
  private count = 0;

  /** The short name for an engine snapshot, the same one each time it comes back. */
  alias(snapshotId: string, target: Target): string {
    const known = this.aliases.get(snapshotId);
    if (known) return known;
    const alias = aliasFor(this.count++);
    this.looks.set(alias, { id: snapshotId, target });
    this.aliases.set(snapshotId, alias);
    if (this.looks.size > KEPT_LOOKS) this.forgetOldest();
    return alias;
  }

  /** The engine's ref for one an agent sent: its own `@snapshot:eN`, or a short one such as `c12`. */
  engineRef(ref: string): string {
    if (ref.startsWith("@")) return ref;
    const match = /^([a-z]+)(\d+)$/.exec(ref);
    const look = match ? this.looks.get(match[1]!) : undefined;
    if (!match || !look) throw new Error(`No look gave the ref ${ref}. Look at the app again and use a ref from that result.`);
    return `@${look.id}:e${match[2]}`;
  }

  /** Where a ref's control is, when a look of this conversation gave it. */
  targetOf(ref: string): Target | null {
    const alias = ref.startsWith("@") ? this.aliases.get(/^@([^:]+):/.exec(ref)?.[1] ?? "") : /^([a-z]+)\d+$/.exec(ref)?.[1];
    return (alias ? this.looks.get(alias)?.target : null) ?? null;
  }

  lastOutline(target: Target): OutlineLine[] | null {
    return this.outlines.get(targetKey(target)) ?? null;
  }

  keepOutline(target: Target, lines: OutlineLine[]): void {
    this.outlines.set(targetKey(target), lines);
  }

  private forgetOldest(): void {
    const [alias, look] = this.looks.entries().next().value!;
    this.looks.delete(alias);
    this.aliases.delete(look.id);
  }
}
