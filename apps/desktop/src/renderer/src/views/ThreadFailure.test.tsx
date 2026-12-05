import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThreadFailure } from "./ThreadFailure";

vi.hoisted(() => Object.assign(window, { openorc: { platform: "darwin", onFullscreen: () => () => {} } }));
vi.mock("../components/ThreadTabs", () => ({ ThreadTabs: () => <div>Thread tabs</div> }));
afterEach(cleanup);

const failure = { message: "Cannot read properties of undefined (reading 'owner')", details: "Where: thread", retry: vi.fn() };

it("keeps a split pane's Close pane, so a thread that always fails can be closed", () => {
  const close = vi.fn();
  render(<ThreadFailure failure={failure} first={false} last onClose={close} />);
  expect(screen.getByText("Could not show this thread")).toBeTruthy();
  expect(screen.getByText(failure.message)).toBeTruthy();
  expect(screen.queryByText("Thread tabs")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close pane" }));
  expect(close).toHaveBeenCalledOnce();
});

it("keeps the work column's tabs in the first pane, where a lone thread is closed", () => {
  render(<ThreadFailure failure={failure} first last />);
  expect(screen.getByText("Thread tabs")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Close pane" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(failure.retry).toHaveBeenCalledOnce();
});
