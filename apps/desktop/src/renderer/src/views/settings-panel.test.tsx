import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { OpenOrcApi } from "../../../shared/types";
import { useLayout } from "../lib/layout";
import { PanelSettingsSection } from "./settings-panel";

function show(platform: string) {
  window.openorc = { platform } as unknown as OpenOrcApi;
  render(<PanelSettingsSection />);
  return screen.getByRole("switch", { name: /Open links in built-in browser/ }) as HTMLInputElement;
}
const bridge = window.openorc;
afterEach(() => {
  cleanup();
  useLayout.getState().setLinksInPreview(true);
  localStorage.clear();
  window.openorc = bridge;
});

it("opens links in the built-in browser by default and turns that off on this computer", () => {
  const toggle = show("darwin");
  expect(toggle.checked).toBe(true);
  expect(screen.getByText("Links open in the Preview instead of your default browser. ⌘-click opens one in your default browser.")).toBeTruthy();
  fireEvent.click(toggle);
  expect(toggle.checked).toBe(false);
  expect(useLayout.getState().linksInPreview).toBe(false);
  expect(JSON.parse(localStorage.getItem("openorc.layout")!)).toMatchObject({ linksInPreview: false });
});

it("names Ctrl-click on Windows and Linux", () => {
  show("win32");
  expect(screen.getByText("Links open in the Preview instead of your default browser. Ctrl-click opens one in your default browser.")).toBeTruthy();
  cleanup();
  show("linux");
  expect(screen.getByText(/Ctrl-click opens one in your default browser/)).toBeTruthy();
});
