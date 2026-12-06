import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

afterEach(cleanup);

function RecoveryOrSettings() {
  const route = useRouter((state) => state.route);
  return route.view === "settings" ? <Settings route={route} /> : <UsageRecovery provider="cursor" lead="Usage limit reached." />;
}

it("scrolls to and focuses the Cursor usage link after Manage usage", async () => {
  useRouter.setState({ route: { view: "thread", threadId: "cursor-thread" }, history: [], future: [] });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const accounts = Array.from({ length: 6 }, (_, i) => ({ id: `claude-${i}`, name: `Work ${i + 1}`, enabled: true }));
  client.setQueryData(["app.settings.get", {}], { enabledHarnesses: ["claude", "cursor"] });
  client.setQueryData(["claude.accounts.list", {}], { accounts });
  render(
    <QueryClientProvider client={client}>
      <RecoveryOrSettings />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Manage usage" }));
  expect(screen.getByText("Claude · Work 6")).toBeTruthy();
  const cursor = screen.getByRole("button", { name: "Open Cursor usage" });
  cursor.scrollIntoView = vi.fn();
  await waitFor(() => expect(cursor.scrollIntoView).toHaveBeenCalledWith({ block: "start" }));
  expect(document.activeElement).toBe(cursor);
});
