import { expect, it } from "vitest";
import { rpcParams } from "./rpc.js";

const preview = rpcParams["threads.resolveAllPreview"];
const resolveAll = rpcParams["threads.resolveAll"];

it("counts a project's threads by its id, and takes nothing else", () => {
  expect(preview.parse({ projectId: "p1" })).toEqual({ projectId: "p1" });
  expect(preview.safeParse({}).success).toBe(false);
  expect(preview.safeParse({ projectId: "" }).success).toBe(false);
  expect(preview.safeParse({ projectId: "p1", spaceId: "s1" }).success).toBe(false);
});

it("resolves the ids the person was shown in a project, and takes nothing else", () => {
  expect(resolveAll.parse({ projectId: "p1", ids: ["t1", "t2"] })).toEqual({ projectId: "p1", ids: ["t1", "t2"] });
  expect(resolveAll.parse({ projectId: "p1", ids: [] })).toEqual({ projectId: "p1", ids: [] });
  expect(resolveAll.safeParse({ projectId: "p1" }).success).toBe(false);
  expect(resolveAll.safeParse({ projectId: "p1", ids: [""] }).success).toBe(false);
  expect(resolveAll.safeParse({ projectId: "p1", ids: "t1" }).success).toBe(false);
  expect(resolveAll.safeParse({ ids: ["t1"] }).success).toBe(false);
  expect(resolveAll.safeParse({ projectId: "p1", ids: ["t1"], everything: true }).success).toBe(false);
});
