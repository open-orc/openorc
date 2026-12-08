import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";

/**
 * The tab strip laid out by Chromium itself under the app's own tab stylesheet, and pressed with a real pointer: a
 * tab's close shows under the pointer, so the name has to end before it for a press on the name to reach the tab.
 */
const tab = (id: string, name: string, current = false) =>
  `<div class="work-tab${current ? " work-tab-current" : ""}" data-tab="${id}">
    <button type="button" role="tab" class="work-tab-face"><span class="work-tab-icon"></span><span class="work-tab-title">${name}</span></button>
    <button type="button" class="work-tab-close" aria-label="Close tab"></button>
  </div>`;

/** The strip as ThreadTabs draws it: a one-letter name, the open tab, and a name cut at a tab's widest. */
const strip = `<header><div class="work-tabs-row"><div class="work-tabs thread-tabs" role="tablist">
  ${tab("short", "A")}
  ${tab("open", "Hi", true)}
  ${tab("long", "Rewrite the onboarding so it explains workspaces before it asks for a folder")}
</div></div></header>`;

const page = `
const part = (id, selector) => document.querySelector('[data-tab="' + id + '"] ' + selector).getBoundingClientRect();
const middle = (box) => [Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)];
window.pressed = [];
for (const type of ["click", "dblclick"])
  document.addEventListener(type, (event) => {
    const on = event.target.closest(".work-tab-close") ? "close" : event.target.closest(".work-tab-face") ? "face" : "none";
    window.pressed.push(type + ":" + on + ":" + event.target.closest(".work-tab")?.dataset.tab);
  }, true);
// Each press: where, and how many clicks.
window.presses = () => {
  const long = part("long", ".work-tab-title");
  return [
    [middle(part("short", ".work-tab-title")), 1],
    [middle(part("open", ".work-tab-title")), 2],
    [[Math.floor(long.right) - 1, middle(long)[1]], 1],
    [middle(part("short", ".work-tab-close")), 1],
  ];
};
window.report = () => ({
  pressed: window.pressed,
  boxes: ["short", "open", "long"].map((id) => ({ id, nameEnd: part(id, ".work-tab-title").right, closeStart: part(id, ".work-tab-close").left })),
});
`;

const main = `
const { app, BrowserWindow } = require("electron");
app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 900, height: 200, webPreferences: { backgroundThrottling: false } });
  await win.loadFile(process.argv.at(-1));
  const run = (code) => win.webContents.executeJavaScript(code);
  const settled = () => run("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
  for (const [[x, y], clicks] of await run("window.presses()")) {
    // The pointer arrives first, as a hand does, so the tab is under it before the press.
    win.webContents.sendInputEvent({ type: "mouseMove", x, y });
    await settled();
    for (let count = 1; count <= clicks; count += 1) {
      win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: count });
      win.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: count });
    }
    await settled();
  }
  process.stdout.write(JSON.stringify(await run("window.report()")));
  app.exit(0);
});
`;

const folder = mkdtempSync(path.join(tmpdir(), "openorc-tab-click-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

// Chromium opens no window without a display, which a Linux runner has none of; macOS and Windows always have one.
const noDisplay = process.platform === "linux" && !process.env["DISPLAY"] && !process.env["WAYLAND_DISPLAY"];

it.skipIf(noDisplay)(
  "a press on a tab's name reaches the tab, never its close, however short or long the name",
  () => {
    const css = readFileSync(path.join(import.meta.dirname, "../styles/work-tabs.css"), "utf8");
    // The reset and the two sizes the tab rules read, as the app sets them.
    const html = `<!doctype html><html><head><style>
    *, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; }
    button { font: inherit; color: inherit; background: none; }
    :root { --control-sm: 28px; --text-sm: 13px; }
    body { font: 13px system-ui; }
    header { display: flex; height: 44px; }
    ${css}
  </style></head><body>${strip}<script>${page}</script></body></html>`;
    const file = path.join(folder, "page.html");
    writeFileSync(file, html);
    const entry = path.join(folder, "main.cjs");
    writeFileSync(entry, main);
    const electron = createRequire(import.meta.url)("electron") as unknown as string;
    const run = spawnSync(electron, [entry, file], { encoding: "utf8", timeout: 30_000 });
    const result = JSON.parse(run.stdout) as { pressed: string[]; boxes: { id: string; nameEnd: number; closeStart: number }[] };
    expect(result.pressed).toEqual([
      // One click on a one-letter name picks its tab.
      "click:face:short",
      // A double-click on the open tab's name is the rename gesture.
      "click:face:open",
      "click:face:open",
      "dblclick:face:open",
      // The last pixel of a name cut at the tab's widest.
      "click:face:long",
      // The close itself takes the press, so it was live under the pointer all along.
      "click:close:short",
    ]);
    for (const box of result.boxes) expect(box.nameEnd, box.id).toBeLessThanOrEqual(box.closeStart);
  },
  60_000,
);
