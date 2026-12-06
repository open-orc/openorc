import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PullRequestText } from "./PullRequestText";
import { ThreadMedia } from "./ThreadImages";

const ATTACHMENT = "https://github.com/user-attachments/assets/39560b5b-9e00-40c6-b053-605c3ef2d242";
const BADGE = "https://ci.example.com/badge.svg";
const RUN = "https://ci.example.com/runs/7";

type Answer = { data?: { kind: "image" | "video"; url: string }; error?: Error };
const answers = vi.hoisted(() => ({ asked: [] as string[], give: (): Answer => ({}) }));
vi.mock("../lib/client", () => ({
  useRpc: (_method: string, { url }: { url: string }, { enabled }: { enabled: boolean }) => {
    if (!enabled) return {};
    answers.asked.push(url);
    return answers.give();
  },
}));

afterEach(() => {
  cleanup();
  answers.asked = [];
  answers.give = () => ({});
});

/** The page's links, each with its words and whether it sits inside another link. */
async function links(text: string) {
  const { container } = render(<PullRequestText projectId="project">{text}</PullRequestText>);
  await waitFor(() => expect(container.querySelector(".pull-text > div")?.firstChild).toBeTruthy());
  const found = [...container.querySelectorAll("a")].map((link) => ({ href: link.getAttribute("href"), words: link.textContent, nested: link.parentElement!.closest("a") !== null }));
  return { container, found };
}

it("never loads a picture from elsewhere: it is a link to itself, under its own words or as Image", async () => {
  const named = await links(`Screenshot: ![The board](https://i.imgur.com/abc.png) end`);
  expect(named.found).toEqual([{ href: "https://i.imgur.com/abc.png", words: "The board", nested: false }]);
  cleanup();
  const bare = await links(`Screenshot: ![](https://i.imgur.com/abc.png) end`);
  expect(bare.found).toEqual([{ href: "https://i.imgur.com/abc.png", words: "Image", nested: false }]);
  expect(bare.container.querySelector("img")).toBeNull();
  expect(answers.asked).toEqual([]);
});

it("makes a picture from elsewhere inside a link that link's words, never a link inside a link", async () => {
  const named = await links(`[![Build status](${BADGE})](${RUN})`);
  expect(named.found).toEqual([{ href: RUN, words: "Build status", nested: false }]);
  cleanup();
  const bare = await links(`before [![](${BADGE})](${RUN}) after`);
  expect(bare.found).toEqual([{ href: RUN, words: "Image", nested: false }]);
});

it("shows GitHub's picture from where the core keeps it", async () => {
  answers.give = () => ({ data: { kind: "image", url: "openorc-file://kept.png" } });
  const { container } = await links(`![The board](${ATTACHMENT})`);
  expect(answers.asked).toContain(ATTACHMENT);
  expect(container.querySelector("button[aria-label='View image: The board'] img")?.getAttribute("src")).toBe("openorc-file://kept.png");
});

it("follows a loaded image's link and opens the viewer only for a standalone image", async () => {
  answers.give = () => ({ data: { kind: "image", url: "openorc-file://kept.png" } });
  render(
    <ThreadMedia scopeKey="pull">
      <PullRequestText projectId="project">{`[![Build status](${ATTACHMENT})](#build-run)\n\n![The board](${ATTACHMENT})`}</PullRequestText>
    </ThreadMedia>,
  );
  const link = await screen.findByRole("link", { name: "Build status" });
  expect(link.getAttribute("href")).toBe("#build-run");
  expect(fireEvent.click(within(link).getByRole("img", { name: "Build status" }))).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(within(link).queryByRole("button")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "View image: The board" }));
  expect(await screen.findByRole("dialog", { name: "The board" })).toBeTruthy();
});

it("shows an attachment written as its bare address as the film it is", async () => {
  answers.give = () => ({ data: { kind: "video", url: "openorc-file://kept.mp4" } });
  const { container, found } = await links(`A walk through:\n\n${ATTACHMENT}\n`);
  expect(container.querySelector("video")?.getAttribute("src")).toBe("openorc-file://kept.mp4");
  expect(found).toEqual([]);
});

it("leaves a link to a picture GitHub would not give, and plain words where that is inside a link", async () => {
  answers.give = () => ({ error: new Error("GitHub answered 404.") });
  const alone = await links(`![](${ATTACHMENT})`);
  expect(alone.found).toEqual([{ href: ATTACHMENT, words: "Attachment", nested: false }]);
  cleanup();
  const linked = await links(`[![The board](${ATTACHMENT})](${RUN})`);
  expect(linked.found).toEqual([{ href: RUN, words: "The board", nested: false }]);
});
