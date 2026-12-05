import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { QuotableMessages } from "./QuotableMessages";

vi.mock("../lib/browser-preview", () => ({ CoversPreview: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function BrokenTranscript(): never {
  throw new Error("Cannot read properties of undefined (reading 'events')");
}

it("keeps a transcript that cannot be drawn to its own place, so the composer and its draft stay", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(
    <div>
      <QuotableMessages onQuote={() => {}}>
        <BrokenTranscript />
      </QuotableMessages>
      <textarea aria-label="Message" defaultValue="A draft in progress" />
    </div>,
  );
  expect(screen.getByText("Could not show this conversation")).toBeTruthy();
  expect(screen.getByText("Cannot read properties of undefined (reading 'events')")).toBeTruthy();
  expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("A draft in progress");
});
