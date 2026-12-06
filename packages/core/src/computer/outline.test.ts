import { expect, it } from "vitest";
import { actionableLines, changedLines, holdsText, outlineOf, renderOutline, type EngineNode } from "./outline.js";

const tree: EngineNode = {
  role: "window",
  name: "Notes",
  children: [
    {
      children: [
        { role: "statictext", name: "Title", value: "Title" },
        { role: "textfield", name: "Title", value: "Draft", ref_id: "@s1:e1" },
        { role: "scrollbar", value: "0.2", ref_id: "@s1:e2" },
        { role: "button", name: "Save", states: ["enabled", "disabled"], ref_id: "@s1:e3" },
      ],
    },
    { role: "group", name: "Footer", children: [{ role: "statictext", name: "Saved a minute ago" }] },
  ],
};

it("lists controls with short refs, without scrollbars or groups that are only structure", () => {
  expect(renderOutline(outlineOf(tree, "c"))).toBe(
    ['window "Notes"', '  statictext "Title"', '  [c1] textfield "Title" = "Draft"', '  [c3] button "Save" (disabled)', '  group "Footer"', '    statictext "Saved a minute ago"'].join("\n"),
  );
});

it("keeps only what can be acted on, under the groups that hold it", () => {
  expect(renderOutline(actionableLines(outlineOf(tree, "c")))).toBe(['window "Notes"', '  [c1] textfield "Title" = "Draft"', '  [c3] button "Save" (disabled)'].join("\n"));
});

it("reports a changed value as one line gone and one line new, whatever refs the second read gave", () => {
  const before = outlineOf(tree, "a");
  const changed = structuredClone(tree);
  changed.children![0]!.children![1]!.value = "Final";
  const { added, removed } = changedLines(before, outlineOf(changed, "b"));
  expect(added.map((line) => [line.ref, line.key])).toEqual([["b1", 'textfield "Title" = "Final"']]);
  expect(removed.map((line) => line.key)).toEqual(['textfield "Title" = "Draft"']);
  expect(changedLines(before, outlineOf(tree, "b"))).toEqual({ added: [], removed: [] });
});

it("finds text in plain text and values, in any case", () => {
  const lines = outlineOf(tree, "c");
  expect(holdsText(lines, "saved a MINUTE")).toBe(true);
  expect(holdsText(lines, "draft")).toBe(true);
  expect(holdsText(lines, "published")).toBe(false);
});
