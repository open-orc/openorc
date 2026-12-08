import { clipboard, dialog, shell, type BrowserWindow, type MenuItemConstructorOptions, type WebContents } from "electron";
import { hasBrowserContext, isAllowedPaneUrl, openBrowserLink } from "./browser-pane";
import { chromeExecutable, openChromeIncognito } from "@openorc/agents/chrome-incognito";

const isWebLink = (url: string): boolean => url !== "about:blank" && isAllowedPaneUrl(url);

export function linkMenuItems(window: BrowserWindow, url: string): MenuItemConstructorOptions[] {
  if (!isWebLink(url)) return [];
  const chrome = chromeExecutable();
  return [
    ...(hasBrowserContext(window)
      ? [
          {
            label: "Open in sidebar",
            click: () => {
              openBrowserLink(window, url);
            },
          },
        ]
      : []),
    {
      label: "Open in default browser",
      click: () => {
        void shell.openExternal(url);
      },
    },
    ...(chrome
      ? [
          {
            label: "Open in Chrome Incognito",
            click: () => {
              void openChromeIncognito(chrome, url).catch((error: unknown) => {
                if (!window.isDestroyed())
                  void dialog.showMessageBox(window, { type: "error", message: "Could not open Chrome Incognito", detail: error instanceof Error ? error.message : "Please try again." });
              });
            },
          },
        ]
      : []),
    { type: "separator" },
    { label: "Copy link address", click: () => clipboard.writeText(url) },
  ];
}

/**
 * Keep untrusted pages out of the app renderer, including target=_blank links. A plain click opens in Preview while the
 * window's setting allows it; ⌘/Ctrl-click and middle-click arrive as background tabs and open the default browser.
 */
export function installLinkNavigation(window: BrowserWindow, isAppOrigin: (url: string) => boolean): void {
  const contents: WebContents = window.webContents;
  let preview = true;
  contents.ipc.on("links:preview", (_event, on: unknown) => {
    if (typeof on === "boolean") preview = on;
  });
  contents.ipc.on("links:open", (_event, url: unknown) => {
    if (typeof url === "string") open(url, true);
  });
  const open = (url: string, plain: boolean) => {
    if (isWebLink(url) && !(preview && plain && openBrowserLink(window, url))) void shell.openExternal(url);
  };
  contents.setWindowOpenHandler(({ url, disposition }) => {
    open(url, disposition === "default" || disposition === "foreground-tab");
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (isAppOrigin(url)) return;
    event.preventDefault();
    open(url, true);
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
}
