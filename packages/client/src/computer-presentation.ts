type Step = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const menuPath = (step: Step): string => (Array.isArray(step["path"]) ? step["path"].filter((part) => typeof part === "string").join(" > ") : "");

/** One step of a computer call as a short phrase, in the past tense. */
const STEPS: Record<string, (step: Step) => string> = {
  click: (step) => (step["button"] === "right" ? "right-clicked" : (["clicked", "clicked", "double-clicked", "triple-clicked"][Number(step["count"] ?? 1)] ?? "clicked")),
  type: () => "typed",
  set: () => "filled a field",
  select: (step) => `chose ${text(step["value"])}`,
  check: (step) => (step["on"] === false ? "unchecked a box" : "checked a box"),
  expand: (step) => (step["open"] === false ? "collapsed a section" : "expanded a section"),
  scroll: (step) => `scrolled ${text(step["direction"])}`.trim(),
  press: (step) => `pressed ${text(step["keys"])}`,
  menu: (step) => `chose ${menuPath(step)}`,
  open: (step) => `opened ${text(step["app"])}`,
  close: (step) => `closed ${text(step["app"])}`,
  wait: (step) => `waited for "${text(step["text"])}"`,
  drag: () => "dragged",
  point: () => "clicked on the screen",
};

const sentence = (phrase: string): string => phrase.charAt(0).toUpperCase() + phrase.slice(1);

/**
 * What a call to the computer tool did, as the activity view words it. The verb names the app too, since a step named
 * after its calls is headed by their verbs alone.
 */
export function computerCall(input: Record<string, unknown>): { verb: string; object: string } {
  const app = text(input["app"]);
  const action = text(input["action"]);
  if (action === "apps") return { verb: "Listed the open apps", object: "" };
  if (action === "screenshot") return { verb: `Took a screenshot of ${app || "the screen"}`, object: "" };
  if (action === "look") {
    if (text(input["find"])) return { verb: `Searched ${app}`.trim(), object: text(input["find"]) };
    return { verb: `${input["menu"] === true ? "Read the menus of" : "Looked at"} ${app || "a window"}`, object: "" };
  }
  const steps = (Array.isArray(input["steps"]) ? input["steps"] : []).filter((step): step is Step => Boolean(step) && typeof step === "object");
  const phrases = steps.map((step) => STEPS[text(step["step"])]?.(step) ?? "used the computer");
  if (phrases.length === 0) return { verb: "Used the computer", object: "" };
  return { verb: sentence(phrases[0]!), object: phrases.length > 1 ? `and ${phrases.length - 1} more ${phrases.length === 2 ? "step" : "steps"}` : "" };
}
