import { beforeEach, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({
  open: vi.fn().mockReturnValue(true),
  hasContext: vi.fn().mockReturnValue(true),
  external: vi.fn().mockResolvedValue(undefined),
  copy: vi.fn(),
  chrome: vi.fn().mockReturnValue("/chrome"),
  incognito: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("electron", () => ({ clipboard: { writeText: fake.copy }, shell: { openExternal: fake.external } }));
vi.mock("@openorc/agents/chrome-incognito", () => ({ chromeExecutable: fake.chrome, openChromeIncognito: fake.incognito }));
vi.mock("./browser-pane", () => ({
  openBrowserLink: fake.open,
  hasBrowserContext: fake.hasContext,
  isAllowedPaneUrl: (url: string) => /^https?:\/\//.test(url) && !url.includes("@"),
}));
import { installLinkNavigation, linkMenuItems } from "./link-navigation";

beforeEach(() => {
  vi.clearAllMocks();
  fake.open.mockReturnValue(true);
  fake.hasContext.mockReturnValue(true);
  fake.chrome.mockReturnValue("/chrome");
});

function host() {
  const handlers = new Map<string, (...args: any[]) => any>();
  const window = {
    webContents: {
      setWindowOpenHandler: (fn: (...args: any[]) => any) => handlers.set("open", fn),
      on: (name: string, fn: (...args: any[]) => any) => handlers.set(name, fn),
      ipc: { on: (name: string, fn: (...args: any[]) => any) => handlers.set(name, fn) },
    },
  } as unknown as Electron.BrowserWindow;
  return { window, handlers };
}

/** A window with link navigation installed, and the three ways a link click reaches main. */
function installed() {
  const { window, handlers } = host();
  installLinkNavigation(window, (url) => url.startsWith("file://"));
  return {
    window,
    setPreview: (on: unknown) => handlers.get("links:preview")!({}, on),
    navigate: (url: string) => handlers.get("will-navigate")!({ preventDefault: vi.fn() }, url),
    newWindow: (url: string, disposition: string) => handlers.get("open")!({ url, disposition }),
    openLink: (url: unknown) => handlers.get("links:open")!({}, url),
  };
}

it("offers native sidebar, incognito, external and copy actions", () => {
  const { window } = host();
  const menu = linkMenuItems(window, "https://example.com/docs");
  expect(menu.map((item) => item.label).filter(Boolean)).toEqual(["Open in sidebar", "Open in default browser", "Open in Chrome Incognito", "Copy link address"]);
  for (const item of menu) item.click?.({} as Electron.MenuItem, window, {} as Electron.KeyboardEvent);
  expect(fake.open.mock.calls).toEqual([[window, "https://example.com/docs"]]);
  expect(fake.incognito).toHaveBeenCalledWith("/chrome", "https://example.com/docs");
  expect(fake.external).toHaveBeenCalledWith("https://example.com/docs");
  expect(fake.copy).toHaveBeenCalledWith("https://example.com/docs");
  expect(linkMenuItems(window, "file:///tmp/a")).toEqual([]);
});

it("omits Chrome when unavailable and sidebar actions outside a conversation", () => {
  fake.chrome.mockReturnValue(null);
  fake.hasContext.mockReturnValue(false);
  expect(
    linkMenuItems(host().window, "https://example.com")
      .map((item) => item.label)
      .filter(Boolean),
  ).toEqual(["Open in default browser", "Copy link address"]);
});

it("routes ordinary and new-window links into Preview without navigating the app or opening the OS browser", () => {
  const { window, handlers } = host();
  installLinkNavigation(window, (url) => url.startsWith("file://"));
  expect(handlers.get("open")!({ url: "https://example.com", disposition: "foreground-tab" })).toEqual({ action: "deny" });
  const event = { preventDefault: vi.fn() };
  handlers.get("will-navigate")!(event, "https://example.com/next");
  expect(event.preventDefault).toHaveBeenCalled();
  expect(fake.open).toHaveBeenCalledWith(window, "https://example.com/next");
  expect(fake.external).not.toHaveBeenCalled();
  handlers.get("open")!({ url: "https://user:secret@example.com", disposition: "foreground-tab" });
  expect(fake.open).toHaveBeenCalledTimes(2);
  fake.open.mockReturnValue(false);
  handlers.get("open")!({ url: "https://example.com/outside-thread", disposition: "foreground-tab" });
  expect(fake.external).toHaveBeenCalledWith("https://example.com/outside-thread");
});

it("opens ⌘/Ctrl-click and middle-click links in the default browser, and every other click in Preview", () => {
  const { newWindow, window } = installed();
  expect(newWindow("https://example.com/background", "background-tab")).toEqual({ action: "deny" });
  newWindow("https://example.com/shift", "new-window");
  newWindow("https://example.com/cmd-shift", "foreground-tab");
  expect(fake.external.mock.calls).toEqual([["https://example.com/background"]]);
  expect(fake.open.mock.calls).toEqual([
    [window, "https://example.com/shift"],
    [window, "https://example.com/cmd-shift"],
  ]);
});

it("opens every link click in the default browser once the window turns Preview links off", () => {
  const { setPreview, navigate, newWindow } = installed();
  setPreview(false);
  navigate("https://example.com/plain");
  newWindow("https://example.com/blank", "foreground-tab");
  newWindow("https://example.com/default", "default");
  newWindow("https://example.com/background", "background-tab");
  expect(fake.open).not.toHaveBeenCalled();
  expect(fake.external.mock.calls).toEqual([["https://example.com/plain"], ["https://example.com/blank"], ["https://example.com/default"], ["https://example.com/background"]]);
});

it("opens the default browser where the window has no Preview, with the setting on or off", () => {
  fake.open.mockReturnValue(false);
  const { setPreview, navigate } = installed();
  navigate("https://example.com/on");
  setPreview(false);
  navigate("https://example.com/off");
  expect(fake.external.mock.calls).toEqual([["https://example.com/on"], ["https://example.com/off"]]);
});

it("keeps the setting per window and ignores a value that is not a boolean", () => {
  const off = installed();
  const on = installed();
  off.setPreview(false);
  off.setPreview("true");
  on.setPreview(0);
  on.setPreview(undefined);
  off.navigate("https://example.com/off");
  on.navigate("https://example.com/on");
  expect(fake.external.mock.calls).toEqual([["https://example.com/off"]]);
  expect(fake.open.mock.calls).toEqual([[on.window, "https://example.com/on"]]);
  off.setPreview(true);
  off.navigate("https://example.com/back-on");
  expect(fake.open).toHaveBeenLastCalledWith(off.window, "https://example.com/back-on");
});

it("still offers Preview and the default browser from the link menu with the setting off", () => {
  const { window, setPreview } = installed();
  setPreview(false);
  expect(linkMenuItems(window, "https://example.com").map((item) => item.label)).toEqual(expect.arrayContaining(["Open in sidebar", "Open in default browser"]));
});

it("opens a terminal's link as a plain click, so it follows the setting", () => {
  const { setPreview, openLink, window } = installed();
  openLink("https://example.com/terminal-on");
  openLink(42);
  setPreview(false);
  openLink("https://example.com/terminal-off");
  expect(fake.open.mock.calls).toEqual([[window, "https://example.com/terminal-on"]]);
  expect(fake.external.mock.calls).toEqual([["https://example.com/terminal-off"]]);
});
