import { expect, it } from "vitest";
import { toolCallPresentation } from "./tool-presentation.js";

const NAME = "mcp__openorc_0123456789abcdef0123456789abcdef__computer";
const words = (input: unknown) => {
  const { verb, object } = toolCallPresentation(NAME, input);
  return `${verb} ${object}`.trim();
};

it("words each computer call as what was done", () => {
  expect(words({ action: "apps" })).toBe("Listed the open apps");
  expect(words({ action: "look", app: "Notes" })).toBe("Looked at Notes");
  expect(words({ action: "look", app: "Notes", find: "Send" })).toBe("Searched Notes Send");
  expect(words({ action: "look", app: "Notes", menu: true })).toBe("Read the menus of Notes");
  expect(words({ action: "screenshot" })).toBe("Took a screenshot of the screen");
  expect(words({ action: "do", steps: [{ step: "menu", app: "Notes", path: ["File", "Save…"] }] })).toBe("Chose File > Save…");
  expect(
    words({
      action: "do",
      steps: [
        { step: "open", app: "Notes" },
        { step: "click", ref: "a1", count: 2 },
        { step: "press", keys: "cmd+s" },
      ],
    }),
  ).toBe("Opened Notes and 2 more steps");
  expect(
    words({
      action: "do",
      steps: [
        { step: "click", ref: "a1", button: "right" },
        { step: "type", ref: "a1", text: "x" },
      ],
    }),
  ).toBe("Right-clicked and 1 more step");
  expect(words({ action: "do" })).toBe("Used the computer");
});

it("names the app in the verb, which heads a step on its own", () => {
  expect(toolCallPresentation(NAME, { action: "look", app: "Notes" }).verb).toBe("Looked at Notes");
  expect(toolCallPresentation(NAME, { action: "screenshot", app: "Notes" }).verb).toBe("Took a screenshot of Notes");
  expect(toolCallPresentation(NAME, { action: "look", app: "Notes", find: "Send" }).verb).toBe("Searched Notes");
});
