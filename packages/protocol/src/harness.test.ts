import { describe, expect, it } from "vitest";
import { forkUnavailable } from "./harness.js";

describe("forkUnavailable", () => {
  it("lets Claude fork while it works, and every other agent that forks only between turns", () => {
    expect(forkUnavailable("claude", true)).toBeNull();
    expect(forkUnavailable("claude")).toBeNull();
    for (const [agent, name] of [
      ["codex", "Codex"],
      ["pi", "Pi"],
      ["opencode", "OpenCode"],
      ["omp", "Oh My Pi"],
    ] as const) {
      expect(forkUnavailable(agent, true)).toBe(`Wait for ${name} to finish before forking.`);
      expect(forkUnavailable(agent)).toBeNull();
    }
  });

  it("refuses an agent that can't fork, working or not, and leaves an agent it doesn't know to its caller", () => {
    for (const working of [false, true]) {
      expect(forkUnavailable("cursor", working)).toBe("Cursor does not support forking conversations. Start a new conversation instead.");
      expect(forkUnavailable("someone-else", working)).toBeNull();
    }
  });
});
