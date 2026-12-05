import { expect, it } from "vitest";
import { ThreadListParams } from "./thread-list.js";

it("lists threads by latest activity or by when they started, and nothing else", () => {
  expect(ThreadListParams.parse({ orderBy: "created" }).orderBy).toBe("created");
  expect(ThreadListParams.parse({ orderBy: "activity" }).orderBy).toBe("activity");
  expect(() => ThreadListParams.parse({ orderBy: "title" })).toThrow();
});
