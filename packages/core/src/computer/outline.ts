/** A control as the engine reports it. */
export interface EngineNode {
  role?: string;
  name?: string | null;
  value?: string | null;
  description?: string | null;
  states?: string[];
  ref_id?: string;
  children?: EngineNode[];
  /** Set where the engine stopped reading: how many controls sit inside. */
  children_count?: number;
}

/** One control as the agent reads it. `key` is the line without its ref, long text cut short. */
export interface OutlineLine {
  depth: number;
  ref: string | null;
  key: string;
  /** Its own name and value in full: where `expect` looks, and what tells apart two long values that are cut to the same line. */
  words: string;
}

const VALUE_LIMIT = 160;
/** States that say nothing an agent acts on. */
const QUIET_STATES = new Set(["enabled", "visible", "focusable"]);

const flat = (text: string): string => text.replace(/\s+/g, " ").trim();
const clip = (text: string): string => {
  const whole = flat(text);
  return whole.length > VALUE_LIMIT ? `${whole.slice(0, VALUE_LIMIT)}…` : whole;
};

/** `c12` for the engine's `@snapshot:e12`, with the short name this conversation gave that snapshot. */
export function shortRef(engineRef: string, alias: string): string {
  const number = /:e(\d+)$/.exec(engineRef)?.[1];
  return number ? `${alias}${number}` : engineRef;
}

function lineKey(node: EngineNode): string {
  const label = node.name || node.description;
  const states = (node.states ?? []).filter((state) => !QUIET_STATES.has(state));
  return [
    node.role ?? "control",
    label ? ` "${clip(label)}"` : "",
    // Plain text often gives its words as both its name and its value.
    node.value && node.value !== label ? ` = "${clip(node.value)}"` : "",
    states.length ? ` (${states.join(", ")})` : "",
    node.children_count ? ` (${node.children_count} inside, look under it)` : "",
  ].join("");
}

function lineWords(node: EngineNode): string {
  return [node.name || node.description, node.value].flatMap((part) => (part ? flat(part) : [])).join(" ");
}

/** Scrollbars and hidden controls only add lines, and a scrollbar's value changes with every scroll. */
function isNoise(node: EngineNode): boolean {
  return node.role === "scrollbar" || (node.states ?? []).includes("hidden");
}

/** A container with no ref and no name is only structure: its controls are listed at its own depth. */
function isStructure(node: EngineNode): boolean {
  return !node.ref_id && !node.name && !node.description && !node.value && !node.children_count;
}

/** The engine's tree as lines, one per control or piece of text, indented by depth. */
export function outlineOf(tree: EngineNode, alias: string): OutlineLine[] {
  const lines: OutlineLine[] = [];
  const visit = (node: EngineNode, depth: number): void => {
    if (isNoise(node)) return;
    const structure = isStructure(node);
    if (!structure) lines.push({ depth, ref: node.ref_id ? shortRef(node.ref_id, alias) : null, key: lineKey(node), words: lineWords(node) });
    for (const child of node.children ?? []) visit(child, structure ? depth : depth + 1);
  };
  visit(tree, 0);
  return lines;
}

/** Only what can be acted on, each control still under the named groups it sits in. Plain text and pictures are left out. */
export function actionableLines(lines: OutlineLine[]): OutlineLine[] {
  const kept: OutlineLine[] = [];
  /** The groups above the current line that no control has needed yet. */
  let above: OutlineLine[] = [];
  for (const line of lines) {
    above = above.filter((group) => group.depth < line.depth);
    if (!line.ref) above.push(line);
    else {
      kept.push(...above, line);
      above = [];
    }
  }
  return kept;
}

/** Whether a window's controls hold some text in their names or values, in any case. A control's kind and state are not its text. */
export function holdsText(lines: OutlineLine[], text: string): boolean {
  const wanted = flat(text).toLowerCase();
  return lines.some((line) => line.words.toLowerCase().includes(wanted));
}

export function renderLine(line: OutlineLine): string {
  return `${"  ".repeat(line.depth)}${line.ref ? `[${line.ref}] ` : ""}${line.key}`;
}

export function renderOutline(lines: OutlineLine[]): string {
  return lines.map(renderLine).join("\n");
}

/** What makes two lines the same control in the same state: the line as read, and its words past where the line cuts them. */
const sameAs = (line: OutlineLine): string => `${line.key}\n${line.words}`;

function countLines(lines: OutlineLine[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(sameAs(line), (counts.get(sameAs(line)) ?? 0) + 1);
  return counts;
}

/** Lines of `lines` beyond how many times `other` holds the same control. */
function beyond(lines: OutlineLine[], other: OutlineLine[]): OutlineLine[] {
  const left = countLines(other);
  return lines.filter((line) => {
    const remaining = left.get(sameAs(line)) ?? 0;
    left.set(sameAs(line), remaining - 1);
    return remaining <= 0;
  });
}

/** What a second look shows that the first did not, and what it no longer shows. A changed value is one of each. */
export function changedLines(before: OutlineLine[], after: OutlineLine[]): { added: OutlineLine[]; removed: OutlineLine[] } {
  return { added: beyond(after, before), removed: beyond(before, after) };
}
