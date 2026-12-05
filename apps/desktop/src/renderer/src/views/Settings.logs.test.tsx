import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LogsRow } from "./Settings";

vi.mock("../lib/rpc", () => ({ core: { call: vi.fn(), onReady: vi.fn(), onPush: () => () => {} } }));
vi.mock("../lib/browser-preview", () => ({ CoversPreview: () => null }));
vi.mock("../components/TopBar", () => ({ TopBar: () => null }));
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "openorc");
});

it("shows the log main keeps, from Data", () => {
  const revealLog = vi.fn();
  Object.assign(window, { openorc: { platform: "darwin", revealLog } });
  render(<LogsRow />);
  expect(screen.getByText("Logs")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show log" }));
  expect(revealLog).toHaveBeenCalledOnce();
});

it("offers no Show log where main cannot show one, as in the design preview", () => {
  Object.assign(window, { openorc: { platform: "darwin" } });
  const { container } = render(<LogsRow />);
  expect(container.childElementCount).toBe(0);
});
