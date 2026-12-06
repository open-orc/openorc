import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@openorc/protocol";
import { Db } from "./database.js";
import { conversation, forkViews, runView } from "./fork-views.js";
import { LedgerWriter, listEvents } from "./ledger.js";
import { projects, runs, threads } from "./repos.js";
import { rewinds } from "./rewinds.js";
import { transcriptPage } from "./transcript-page.js";

const say = (runId: string, ts: number, role: "user" | "assistant", text: string): AgentEvent => ({ type: "message.completed", runId, ts, messageId: `${role}-${text}`, role, text });
const turn = (runId: string, ts: number): AgentEvent => ({ type: "turn.completed", runId, ts, turnId: `turn-${ts}`, status: "success", durationMs: 1 });
const notice = (runId: string, ts: number): AgentEvent => ({ type: "message.completed", runId, ts, messageId: `notice-${ts}`, role: "system", text: "Usage is high" });
const started = (runId: string, ts: number): AgentEvent => ({ type: "turn.started", runId, ts, turnId: `turn-${ts}` });
/** A message OpenOrc sends Claude, as another conversation's is. */
const sent = (runId: string, ts: number, text: string): AgentEvent => ({ type: "message.completed", runId, ts, messageId: `system-${text}`, role: "system", text });
/** One exchange: the user's message, the reply and the end of the turn. */
const exchange = (runId: string, ts: number, word: string) => [say(runId, ts, "user", word), say(runId, ts + 1, "assistant", `Noted ${word}`), turn(runId, ts + 2)];

function world() {
  const db = Db.memory();
  const project = projects.insert(db, { name: "demo", rootPath: "/tmp/demo", gitRemote: null, defaultBranch: "main", settings: {} });
  const writer = new LedgerWriter(db);
  const thread = (title: string, from?: { forkedFromId: string; forkedAtRunId?: string; createdAt?: number }) =>
    threads.insert(db, { projectId: project.id, title, agent: "claude", model: null, mode: "act", permissionMode: "trusted", ...from }).id;
  const run = (id: string, threadId: string, events: AgentEvent[], session = "session") => {
    if (!runs.get(db, id)) {
      runs.insert(db, { id, taskId: null, threadId, agent: "claude", model: null, mode: "act", permissionMode: "trusted" });
      runs.update(db, id, { externalSessionId: session });
    }
    for (const event of events) writer.push(event);
    writer.flush();
  };
  /** A fork made now, as `threads.fork` makes one, while Claude works in the parent's run `working` when named. */
  const fork = (parentId: string, working?: string) => {
    const id = thread("fork", { forkedFromId: parentId, forkedAtRunId: conversation(db, parentId).at(-1)?.run.id });
    forkViews.record(db, id, parentId, null, working);
    return id;
  };
  /** Everything `viewer` shows of a run, whoever said it. */
  const said = (viewer: string, runId: string) => transcriptPage(db, runId, {}, runView(db, viewer, runId)).events.flatMap((event) => (event.type === "message.completed" ? [event.text] : []));
  /** What `viewer` shows of its conversation, read page by page as a window does, and by listEvents as a handoff does. */
  const shows = (viewer: string) => {
    const pages = conversation(db, viewer).flatMap(({ run }) =>
      transcriptPage(db, run.id, {}, runView(db, viewer, run.id)).events.flatMap((event) => (event.type === "message.completed" && event.role === "user" ? [event.text] : [])),
    );
    const listed = conversation(db, viewer).flatMap(({ run }) =>
      listEvents(db, run.id, { kinds: ["message.completed"], view: runView(db, viewer, run.id) }).flatMap((event) => (event.type === "message.completed" && event.role === "user" ? [event.text] : [])),
    );
    expect(listed).toEqual(pages);
    return pages;
  };
  const rewindTo = (threadId: string, word: string) => {
    const target = rewinds.userMessage(db, threadId, `user-${word}`)!;
    return rewinds.rewind(db, { threadId, messageId: `user-${word}`, eventId: target.eventId, originalSession: "session", forkFromSession: "session", forkAt: "reply" });
  };
  return { db, thread, run, fork, shows, said, rewindTo };
}

describe("a fork", () => {
  it("keeps showing its parent's run as it was, when the parent rewinds inside it afterwards", () => {
    const { thread, run, fork, shows, rewindTo } = world();
    const parent = thread("parent");
    run("first", parent, [...exchange("first", 10, "First"), ...exchange("first", 20, "Second"), ...exchange("first", 30, "Third")]);
    const forked = fork(parent);

    rewindTo(parent, "Third");

    expect(shows(parent)).toEqual(["First", "Second"]);
    expect(shows(forked)).toEqual(["First", "Second", "Third"]);
  });

  it("keeps out what its rewound parent had left out, when the parent undoes afterwards", () => {
    const { db, thread, run, fork, shows, rewindTo } = world();
    const parent = thread("parent");
    run("first", parent, [...exchange("first", 10, "First"), ...exchange("first", 20, "Second"), ...exchange("first", 30, "Third")]);
    const rewind = rewindTo(parent, "Second");
    const forked = fork(parent);

    rewinds.switch(db, rewind.id, null);

    expect(shows(parent)).toEqual(["First", "Second", "Third"]);
    expect(shows(forked)).toEqual(["First"]);
  });

  it("keeps what its parent's undo had brought back, when the parent redoes afterwards", () => {
    const { db, thread, run, fork, shows, rewindTo } = world();
    const parent = thread("parent");
    run("first", parent, [...exchange("first", 10, "First"), ...exchange("first", 20, "Second"), ...exchange("first", 30, "Third")]);
    const rewind = rewindTo(parent, "Second");
    rewinds.switch(db, rewind.id, null);
    const forked = fork(parent);

    rewinds.switch(db, rewind.id, null);

    expect(shows(parent)).toEqual(["First"]);
    expect(shows(forked)).toEqual(["First", "Second", "Third"]);
  });

  it("leaves out what its parent says later in the run it was made at, and names the first of it as where its Claude stops", () => {
    const { db, thread, run, fork, shows } = world();
    const parent = thread("parent");
    run("first", parent, exchange("first", 10, "First"));
    const forked = fork(parent);

    run("first", parent, [...exchange("first", 20, "Later"), ...exchange("first", 30, "Even later")]);

    expect(shows(forked)).toEqual(["First"]);
    expect(forkViews.firstUnshownMessage(db, forked, "session")).toEqual({ runId: "first", messageId: "user-Later", text: "Later" });
    expect(forkViews.firstUnshownMessage(db, parent, "session")).toBeNull();
  });

  it("made while Claude answers a message shows that turn only up to the message, even once it ends, and names it as where its Claude stops", () => {
    const { db, thread, run, fork, said } = world();
    const parent = thread("parent");
    run("first", parent, [
      ...exchange("first", 10, "First"),
      notice("first", 19),
      say("first", 20, "user", "Second"),
      started("first", 21),
      say("first", 22, "assistant", "Working"),
      say("first", 23, "user", "Steer"),
    ]);
    const forked = fork(parent, "first");

    run("first", parent, [say("first", 24, "assistant", "Done"), turn("first", 25), ...exchange("first", 30, "Later")]);

    expect(said(forked, "first")).toEqual(["First", "Noted First", "Usage is high", "Second"]);
    expect(forkViews.openTurn(db, forked, "session")).toEqual({ runId: "first", prompt: { messageId: "user-Second", text: "Second" } });
    expect(forkViews.openTurn(db, forked, "other-session")).toBeNull();
  });

  it("made while Claude answers a message OpenOrc sent it shows that turn only up to the message, and names it as where its Claude stops", () => {
    const { db, thread, run, fork, said } = world();
    const parent = thread("parent");
    run("first", parent, [...exchange("first", 10, "First"), notice("first", 19), sent("first", 20, "From another conversation"), started("first", 21), say("first", 22, "assistant", "Working")]);
    const forked = fork(parent, "first");

    run("first", parent, [say("first", 23, "assistant", "Done"), turn("first", 24)]);

    expect(said(forked, "first")).toEqual(["First", "Noted First", "Usage is high", "From another conversation"]);
    expect(forkViews.openTurn(db, forked, "session")).toEqual({ runId: "first", prompt: { messageId: "system-From another conversation", text: "From another conversation" } });
  });

  it("made after OpenOrc sent Claude a message and before Claude took it up shows the run up to that message, and names it as where its Claude stops", () => {
    const { db, thread, run, fork, said } = world();
    const parent = thread("parent");
    run("first", parent, [...exchange("first", 10, "First"), sent("first", 20, "From another conversation")]);
    const forked = fork(parent, "first");

    run("first", parent, [started("first", 21), say("first", 22, "assistant", "Done"), turn("first", 23)]);

    expect(said(forked, "first")).toEqual(["First", "Noted First", "From another conversation"]);
    expect(forkViews.openTurn(db, forked, "session")).toEqual({ runId: "first", prompt: { messageId: "system-From another conversation", text: "From another conversation" } });
  });

  it("made while Claude works on a turn it took up on its own leaves that turn out", () => {
    const { db, thread, run, fork, said } = world();
    const parent = thread("parent");
    run("first", parent, [...exchange("first", 10, "First"), started("first", 20), say("first", 21, "assistant", "A task finished")]);
    const forked = fork(parent, "first");

    expect(said(forked, "first")).toEqual(["First", "Noted First"]);
    expect(transcriptPage(db, "first", {}, runView(db, forked, "first")).events.at(-1)?.type).toBe("turn.completed");
    expect(forkViews.openTurn(db, forked, "session")).toEqual({ runId: "first", prompt: null });
  });

  it("made while Claude's live run is between turns, as while a background task runs, shows all of it", () => {
    const { db, thread, run, fork, said } = world();
    const parent = thread("parent");
    run("first", parent, exchange("first", 10, "First"));
    const forked = fork(parent, "first");

    expect(said(forked, "first")).toEqual(["First", "Noted First"]);
    expect(forkViews.openTurn(db, forked, "session")).toBeNull();
  });

  it("counts only the turns it shows when a page asks for the newest few", () => {
    const { db, thread, run, fork } = world();
    const parent = thread("parent");
    run("first", parent, [...exchange("first", 10, "First"), ...exchange("first", 20, "Second")]);
    const forked = fork(parent);

    run(
      "first",
      parent,
      ["Third", "Fourth", "Fifth", "Sixth"].flatMap((word, i) => exchange("first", 30 + i * 10, word)),
    );

    const page = transcriptPage(db, "first", { turns: 4 }, runView(db, forked, "first"));
    expect(page.fromTurn).toBe(0);
    expect(page.events.flatMap((event) => (event.type === "message.completed" && event.role === "user" ? [event.text] : []))).toEqual(["First", "Second"]);
  });

  it("of a fork keeps what that fork showed of the conversation before it, not what the run says since", () => {
    const { thread, run, fork, shows, rewindTo } = world();
    const parent = thread("parent");
    run("first", parent, [...exchange("first", 10, "First"), ...exchange("first", 20, "Second")]);
    const middle = fork(parent);
    run("first", parent, exchange("first", 30, "Parent later"));
    run("middle", middle, [...exchange("middle", 40, "Middle"), ...exchange("middle", 50, "Middle again")]);
    rewindTo(middle, "Middle again");
    const last = fork(middle);

    rewindTo(parent, "Second");
    run("middle", middle, exchange("middle", 60, "Middle later"));

    expect(shows(last)).toEqual(["First", "Second", "Middle"]);
  });

  it("made before forks kept their view shows its parent's runs up to the one it was made at, as they were then", () => {
    const { thread, run, shows, rewindTo } = world();
    const parent = thread("parent");
    run("first", parent, exchange("first", 10, "First"));
    run("second", parent, exchange("second", 20, "Second"));
    // As main made a fork: the parent's last run named, and no view kept.
    const older = thread("older fork", { forkedFromId: parent, forkedAtRunId: "second", createdAt: 25 });

    run("second", parent, exchange("second", 30, "Said after the fork"));
    rewindTo(parent, "Second");
    run("third", parent, exchange("third", 40, "On the parent's new branch"));

    expect(shows(parent)).toEqual(["First", "On the parent's new branch"]);
    expect(shows(older)).toEqual(["First", "Second"]);
  });

  it("is not what a task's thread is: that follows its creator's conversation as the creator shows it now", () => {
    const { thread, run, shows, rewindTo } = world();
    const creator = thread("creator");
    run("first", creator, [...exchange("first", 10, "First"), ...exchange("first", 20, "Second")]);
    const task = thread("task", { forkedFromId: creator });

    rewindTo(creator, "Second");
    run("later", creator, exchange("later", 30, "Later"));

    expect(shows(task)).toEqual(["First", "Later"]);
  });
});
