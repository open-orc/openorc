import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HarnessId, ProviderUsage } from "@openorc/protocol";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { UsageRecovery } from "../components/UsageRecovery";
import { useRouter } from "../lib/router";
import { Settings } from "./Settings";

vi.mock("../lib/rpc", () => ({ core: { call: () => new Promise<never>(() => {}), onReady: vi.fn(), onPush: () => () => {} } }));
vi.mock("../components/TopBar", () => ({ TopBar: () => null }));
vi.mock(import("../lib/settings-sections"), async (original) => {
  const sections = await original();
  return { ...sections, settingsSections: sections.settingsSections.filter(({ id }) => id === "usage") };
});

const scrollIntoView = vi.fn();
const originalScroll = Element.prototype.scrollIntoView;
beforeAll(() => {
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterAll(() => {
  Element.prototype.scrollIntoView = originalScroll;
});
afterEach(() => {
  cleanup();
  scrollIntoView.mockClear();
});

function RecoveryOrSettings({ provider }: { provider: HarnessId }) {
  const route = useRouter((state) => state.route);
  return route.view === "settings" ? <Settings route={route} /> : <UsageRecovery provider={provider} lead="Usage limit reached." />;
}

function openRecovery(provider: HarnessId, enabledHarnesses: HarnessId[] = ["claude", "cursor"]) {
  useRouter.setState({ route: { view: "thread", threadId: "quota-thread" }, history: [], future: [] });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(["app.settings.get", {}], { enabledHarnesses });
  render(
    <QueryClientProvider client={client}>
      <RecoveryOrSettings provider={provider} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Manage usage" }));
  return client;
}

function setManagedAccounts(client: QueryClient, count: number) {
  const accounts = [
    { id: "claude-cli", name: "Existing CLI login", enabled: false },
    ...Array.from({ length: count }, (_, i) => ({ id: `managed-${i + 1}`, name: `Account ${i + 1}`, enabled: true })),
  ];
  act(() => {
    client.setQueryData(["claude.accounts.list", {}], { accounts });
  });
}

function finishReport(client: QueryClient) {
  const report: ProviderUsage = {
    provider: "claude",
    status: "disconnected",
    source: "Fixture",
    plan: null,
    context: "Signed out",
    windows: [],
    credits: [],
    localRuns: null,
    accountUrl: "",
    checkedAt: Date.now(),
    refreshedAt: null,
    message: null,
  };
  act(() => {
    client.setQueryData(["providers.usage", { provider: "claude", claudeAccountId: "managed-1" }], report);
  });
}

it("keeps Cursor in view as six Claude accounts and their reports arrive", async () => {
  const client = openRecovery("cursor");
  const cursor = screen.getByRole("button", { name: "Open Cursor usage" });
  expect(document.activeElement).toBe(cursor);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  setManagedAccounts(client, 6);
  await screen.findByText("Claude · Account 6");
  scrollIntoView.mockClear();
  finishReport(client);
  await screen.findByText("Not signed in");
  expect(scrollIntoView.mock.contexts).toContain(cursor);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  expect(document.activeElement).toBe(cursor);
});

it("transfers focus from the disabled CLI login to its same-height managed replacement", async () => {
  const client = openRecovery("claude");
  const cli = screen.getByText("Claude · Existing CLI login").closest("tr");
  expect(document.activeElement).toBe(cli);
  setManagedAccounts(client, 1);
  const managed = (await screen.findByText("Claude · Account 1")).closest("tr");
  expect(cli?.isConnected).toBe(false);
  expect(document.activeElement).toBe(managed);
  finishReport(client);
  await screen.findByText("Not signed in");
  expect(document.activeElement).toBe(managed);
});

it.each([
  ["Home", (element: HTMLElement) => fireEvent.keyDown(element, { key: "Home" })],
  ["Tab", (element: HTMLElement) => fireEvent.keyDown(element, { key: "Tab" })],
  ["typing", (element: HTMLElement) => fireEvent.input(element)],
  ["a wheel scroll", (element: HTMLElement) => fireEvent.wheel(element)],
  ["a pointer press", (element: HTMLElement) => fireEvent.pointerDown(element)],
] as const)("keeps the person's scroll position after %s while reports are pending", async (_action, takeOver) => {
  const client = openRecovery("cursor");
  const cursor = screen.getByRole("button", { name: "Open Cursor usage" });
  setManagedAccounts(client, 6);
  await screen.findByText("Claude · Account 6");
  expect(document.activeElement).toBe(cursor);
  takeOver(cursor);
  scrollIntoView.mockClear();
  finishReport(client);
  await screen.findByText("Not signed in");
  expect(scrollIntoView).not.toHaveBeenCalled();
});

it("preserves deliberate focus on another control when the Claude row is replaced", async () => {
  const client = openRecovery("claude");
  const other = screen.getByRole("radio", { name: "Cost" });
  other.focus();
  setManagedAccounts(client, 1);
  await screen.findByText("Claude · Account 1");
  expect(document.activeElement).toBe(other);
});

it("leaves focus alone when the provider disappears and follows its replacement if it returns", async () => {
  const client = openRecovery("claude");
  const cli = screen.getByText("Claude · Existing CLI login");
  setManagedAccounts(client, 0);
  await waitFor(() => expect(cli.isConnected).toBe(false));
  expect(document.activeElement).toBe(document.body);
  setManagedAccounts(client, 1);
  const managed = (await screen.findByText("Claude · Account 1")).closest("tr");
  expect(document.activeElement).toBe(managed);
});

it("does not select another provider when the requested one is absent", () => {
  openRecovery("cursor", ["claude"]);
  expect(screen.queryByRole("button", { name: "Open Cursor usage" })).toBeNull();
  expect(document.activeElement).toBe(document.body);
  expect(scrollIntoView).not.toHaveBeenCalled();
});
