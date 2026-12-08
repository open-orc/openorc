import type { ComputerEngineCall, ComputerEngineReply, ComputerStep } from "@openorc/protocol";

type StepOf<K extends ComputerStep["step"]> = Extract<ComputerStep, { step: K }>;
/** The menu step is two engine calls, a search and a click, so the service runs it itself. */
export type PlainStep = Exclude<ComputerStep, { step: "menu" }>;

/** Turns an agent's ref into the engine's. */
type Refs = (ref: string) => string;

const clickTools = { 1: "click", 2: "double-click", 3: "triple-click" } as const;

/** Each step as the engine call that carries it out. `real` marks the ones only the real pointer can do. */
const calls: { [K in PlainStep["step"]]: (step: StepOf<K>, ref: Refs) => ComputerEngineCall } = {
  click: (step, ref) => {
    if (step.button === "right") return { tool: "right-click", args: { ref_id: ref(step.ref) } };
    const count = (step.count ?? 1) as 1 | 2 | 3;
    return { tool: clickTools[count], args: { ref_id: ref(step.ref) }, real: count > 1 };
  },
  type: (step, ref) => ({ tool: "type", args: { ref_id: ref(step.ref), text: step.text } }),
  set: (step, ref) => ({ tool: "set-value", args: { ref_id: ref(step.ref), value: step.value } }),
  select: (step, ref) => ({ tool: "select", args: { ref_id: ref(step.ref), value: step.value } }),
  check: (step, ref) => ({ tool: step.on ? "check" : "uncheck", args: { ref_id: ref(step.ref) } }),
  expand: (step, ref) => ({ tool: step.open ? "expand" : "collapse", args: { ref_id: ref(step.ref) } }),
  scroll: (step, ref) => ({ tool: "scroll", args: { ref_id: ref(step.ref), direction: step.direction, ...(step.amount ? { amount: step.amount } : {}) } }),
  press: (step) => ({ tool: "press", args: { combo: step.keys, ...(step.app ? { app: step.app } : {}) } }),
  // Bringing an app forward takes the keyboard, which only real input may do.
  open: (step) => ({ tool: "launch", args: { app: step.app, ...(step.args?.length ? { args: step.args } : {}), ...(step.front ? { activate: true } : {}) }, ...(step.front ? { real: true } : {}) }),
  close: (step) => ({ tool: "close-app", args: { app: step.app } }),
  wait: (step) => ({ tool: "wait", args: { text: step.text, timeout: step.timeout ?? 5000, ...(step.app ? { app: step.app } : {}) } }),
  drag: (step, ref) => ({ tool: "drag", args: { from: ref(step.from), to: ref(step.to) }, real: true }),
  point: (step) => ({ tool: "mouse-click", args: { xy: `${step.x},${step.y}`, button: step.button ?? "left", count: step.count ?? 1 }, real: true }),
};

export function engineCall(step: PlainStep, ref: Refs): ComputerEngineCall {
  return (calls[step.step] as (step: PlainStep, ref: Refs) => ComputerEngineCall)(step, ref);
}

const quoted = (text: string): string => `"${text.length > 60 ? `${text.slice(0, 60)}…` : text}"`;

/** A step in a few words, for the line that says how it went. */
const labels: { [K in ComputerStep["step"]]: (step: StepOf<K>) => string } = {
  click: (step) => `${step.button === "right" ? "right-click" : ["click", "click", "double-click", "triple-click"][step.count ?? 1]} ${step.ref}`,
  type: (step) => `type ${quoted(step.text)} into ${step.ref}`,
  set: (step) => `set ${step.ref} to ${quoted(step.value)}`,
  select: (step) => `select ${quoted(step.value)} in ${step.ref}`,
  check: (step) => `${step.on ? "check" : "uncheck"} ${step.ref}`,
  expand: (step) => `${step.open ? "expand" : "collapse"} ${step.ref}`,
  scroll: (step) => `scroll ${step.ref} ${step.direction}`,
  press: (step) => `press ${step.keys}${step.app ? ` in ${step.app}` : ""}`,
  menu: (step) => `menu ${step.path.join(" > ")} in ${step.app}`,
  open: (step) => `open ${step.app}${step.front ? " in front" : ""}`,
  close: (step) => `close ${step.app}`,
  wait: (step) => `wait for ${quoted(step.text)}`,
  drag: (step) => `drag ${step.from} to ${step.to}`,
  point: (step) => `click at ${step.x},${step.y}`,
};

export function stepLabel(step: ComputerStep): string {
  return (labels[step.step] as (step: ComputerStep) => string)(step);
}

/** The refs a step names, which say where it acted. */
export function stepRefs(step: ComputerStep): string[] {
  if ("ref" in step) return [step.ref];
  return step.step === "drag" ? [step.from, step.to] : [];
}

/** Codes that mean the quiet way cannot do this, though the real pointer and keyboard can. */
const NEEDS_REAL_INPUT = new Set(["POLICY_DENIED", "ACTION_FAILED", "ACTION_NOT_SUPPORTED"]);

/** Whether a refused step reached nothing and is worth one more try with the real pointer and keyboard. */
export function shouldUseRealInput(call: ComputerEngineCall, reply: ComputerEngineReply): boolean {
  return !call.real && !reply.ok && reply.error?.disposition?.delivery === "not_delivered" && NEEDS_REAL_INPUT.has(reply.error.code);
}

interface ActionData {
  disposition?: { delivery?: string };
  post_state?: { value?: string | null };
  found?: boolean;
  /** What the engine saw change while the step ran. */
  details?: { witness_diff?: string[] };
  /** A sheet, menu or popover that was open over the window as the step ran. It may have closed since. */
  surfaces?: EngineSurface[];
}

export interface EngineSurface {
  type: string;
  title?: string;
}

/** What was open over a step's window as it ran: where to look for a menu or popover the window's own read does not hold. */
export function openSurfaces(reply: ComputerEngineReply): EngineSurface[] {
  return (reply.ok && (reply.data as ActionData | undefined)?.surfaces) || [];
}

/** What to do about a failure, where the engine's own code says. Its suggestions name its own commands, so they are not passed on. */
const ADVICE: Record<string, string> = {
  STALE_REF: "That control changed or is gone. Look again and use a new ref.",
  SNAPSHOT_NOT_FOUND: "That control changed or is gone. Look again and use a new ref.",
  AMBIGUOUS_TARGET: "Several controls or windows match. Look again and name one.",
  APP_NOT_FOUND: "apps lists what is running, and the open step starts an app.",
  PERM_DENIED: "The system has not allowed this yet. Ask the person to allow it in OpenOrc's Settings, under Computer use.",
  WINDOW_NOT_FOUND: "A window that is closed, minimized, on another desktop or in full screen cannot be read. The open step with front set brings the app forward.",
};

/** Why an engine call failed, in words for the agent. */
export function engineProblem(error: ComputerEngineReply["error"]): string {
  if (!error) return "The computer did not answer.";
  const advice = ADVICE[error.code];
  return advice ? `${error.message}. ${advice}` : error.message;
}

/** How a step went, in the engine's own evidence: confirmed, only sent, or why it failed. */
export function stepOutcome(reply: ComputerEngineReply): string {
  if (!reply.ok) return `failed: ${engineProblem(reply.error)}`;
  const data = (reply.data ?? {}) as ActionData;
  if (data.found) return "seen";
  const value = data.post_state?.value;
  // Sent with nothing seen to change is the one outcome that is not known to have worked.
  const unseen = data.disposition?.delivery === "delivered_unverified" && !data.details?.witness_diff?.length;
  return `${unseen ? "sent, not confirmed" : "done"}${typeof value === "string" ? `, value now ${quoted(value)}` : ""}`;
}
