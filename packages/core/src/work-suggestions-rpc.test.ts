import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { settings, threads } from "@openorc/db";
import { commitAll, git } from "@openorc/git";
import type { CorePush, Project, Thread } from "@openorc/protocol";
import { OpenOrc } from "./openorc.js";
import { rpcClient } from "./rpc-test-client.js";
import type { Completion } from "./services/text-generation.js";
import { SUGGESTER } from "./services/work-suggestion-prompt.js";

let root: string;
let core: OpenOrc;
let project: Project;
let thread: Thread;
const pushed: CorePush[] = [];
const call = rpcClient(() => core);
const complete = vi.fn<OpenOrc["textGeneration"]["complete"]>();
const suggestion = {
  title: "Fix the send retry",
  reason: "The issue is open and no thread or pull request takes it on.",
  why: "The send has failed after a retry since the issue was opened, and the one commit that touched it did not close it. Every failure loses a message, and nobody is working on it now.",
  evidence: ["[#45]", "[H1]", "[C1]"],
  prompt: "Find why the send fails after a retry, fix it, and show a test that proves it.",
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "openorc-suggestions-rpc-")));
  const checkout = join(root, "checkout");
  await mkdir(checkout, { recursive: true });
  await git(checkout, ["init", "-q", "-b", "main"]);
  await git(checkout, ["config", "user.email", "fixture@example.invalid"]);
  await git(checkout, ["config", "user.name", "Fixture"]);
  await writeFile(join(checkout, "send.ts"), "export const retries = 1;\n");
  await commitAll(checkout, "Retry the send once");
  pushed.length = 0;
  core = await OpenOrc.create({ dataDir: join(root, "data"), ephemeral: true, transport: { push: (message) => pushed.push(message) } });
  settings.set(core.db, "extraction.provider", "off");
  project = await core.projects.import(checkout);
  thread = threads.insert(core.db, { projectId: project.id, title: "Phone send", agent: "codex", model: null, mode: "act", permissionMode: "trusted" });
  complete.mockReset();
  vi.spyOn(core.textGeneration, "complete").mockImplementation(complete);
  vi.spyOn(core.pullRequests, "list").mockResolvedValue([]);
  vi.spyOn(core.pullRequests, "openIssues").mockResolvedValue([
    { number: 45, title: "Send fails after a retry", url: "https://github.com/acme/app/issues/45", labels: ["bug"], updatedAt: Date.UTC(2026, 0, 1) },
  ]);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await core.close();
  await rm(root, { recursive: true, force: true });
});

it("answers a refresh at once, works the project out behind it, then lists what it kept until it is dismissed", async () => {
  let answer!: (completion: Completion) => void;
  complete.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  expect(await call("suggestions.list", { projectId: project.id })).toEqual([]);

  expect(await call("suggestions.refresh", { projectId: project.id })).toBeNull();

  await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
  const request = complete.mock.calls[0]![0];
  expect(request).toMatchObject({ agent: "codex", system: SUGGESTER });
  expect(request.prompt).toContain("## Threads active this week\n- [H1] Phone send\n");
  expect(request.prompt).toContain("## Open issues\n- [#45] Send fails after a retry (labels: bug; changed 2026-01-01)\n");
  expect(request.prompt).toContain("## Latest commits, the newest first\n- [C1] Retry the send once\n");
  expect(await call("suggestions.list", {})).toEqual([]);

  answer({ kind: "answered", text: JSON.stringify({ suggestions: [suggestion] }), model: { provider: "codex", label: "Example" } });
  await vi.waitFor(() => expect(pushed).toContainEqual({ type: "invalidate", keys: ["suggestions"] }));
  const kept = await call("suggestions.list", {});
  const evidence = [
    { kind: "issue", label: "#45", title: "Send fails after a retry", detail: "bug", opens: { what: "page", url: "https://github.com/acme/app/issues/45" } },
    { kind: "thread", label: null, title: "Phone send", detail: "", opens: { what: "thread", threadId: thread.id } },
    { kind: "commit", label: expect.stringMatching(/^[0-9a-f]{7}$/), title: "Retry the send once", detail: "", opens: null },
  ];
  expect(kept).toEqual([{ ...suggestion, evidence, id: expect.any(String), projectId: project.id, generatedAt: expect.any(Number) }]);
  expect(await call("suggestions.list", { projectId: project.id })).toEqual(kept);

  pushed.length = 0;
  expect(await call("suggestions.dismiss", { id: kept[0]!.id })).toBeNull();
  expect(pushed).toContainEqual({ type: "invalidate", keys: ["suggestions"] });
  expect(await call("suggestions.list", { projectId: project.id })).toEqual([]);
  expect(complete).toHaveBeenCalledTimes(1);
});
