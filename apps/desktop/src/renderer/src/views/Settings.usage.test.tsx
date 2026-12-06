import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UsageRecovery } from "../components/UsageRecovery";
import { useRouter } from "../lib/router";
import { Settings } from "./Settings";

vi.mock("../lib/rpc", () => ({ core: { call: () => new Promise<never>(() => {}), onReady: vi.fn(), onPush: () => () => {} } }));
vi.mock("../components/TopBar", () => ({ TopBar: () => null }));
vi.mock(import("../lib/settings-sections"), async (original) => {
  const sections = await original();
  return { ...sections, settingsSections: sections.settingsSections.filter(({ id }) => id === "usage") };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function RecoveryOrSettings() {
  const route = useRouter((state) => state.route);
  return route.view === "settings" ? <Settings route={route} /> : <UsageRecovery provider="cursor" lead="Usage limit reached." />;
}

it("focuses the Cursor usage link after Manage usage and keeps it in view as Claude accounts arrive", async () => {
  let resizeUsage = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private notify: () => void) {}
      observe(element: Element) {
        if (element.id === "settings-usage") resizeUsage = this.notify;
      }
      disconnect() {}
    },
  );
  useRouter.setState({ route: { view: "thread", threadId: "cursor-thread" }, history: [], future: [] });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const accounts = Array.from({ length: 6 }, (_, i) => ({ id: `claude-${i}`, name: `Work ${i + 1}`, enabled: true }));
  client.setQueryData(["app.settings.get", {}], { enabledHarnesses: ["claude", "cursor"] });
  render(
    <QueryClientProvider client={client}>
      <RecoveryOrSettings />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Manage usage" }));
  const cursor = screen.getByRole("button", { name: "Open Cursor usage" });
  cursor.scrollIntoView = vi.fn();
  resizeUsage();
  expect(cursor.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  expect(document.activeElement).toBe(cursor);
  act(() => {
    client.setQueryData(["claude.accounts.list", {}], { accounts });
  });
  await screen.findByText("Claude · Work 6");
  resizeUsage();
  expect(cursor.scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest" });
  expect(document.activeElement).toBe(cursor);
});
