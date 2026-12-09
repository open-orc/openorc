import { useCallback, type RefObject } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { CoversPreview } from "../lib/browser-preview";
import { currentPage, newPanelSession, sessionTabs, usePanelSessions, type PanelPage, type PanelSession, type TabDrop, type TabGroup } from "../lib/panel-tabs";
import type { LiftTab } from "../lib/use-tab-reorder";
import { pageIcon, tabLabel } from "./panel-tools";

/** The share of a group's body, at its top and at its foot, where a carried tab splits the group rather than joining it. */
const EDGE = 0.3;
/** The gap a carried tab would go into in a strip: a line this tall, in the middle of the strip. */
const CARET = 20;

type Zone = "into" | "above" | "below";

/** Where a carried tab would land, as its group shows it: the part of the group it would take, and in a strip the gap it would go into. */
interface Landing {
  group: string;
  zone: Zone;
  caret: { x: number; top: number } | null;
  drop: TabDrop;
}

const useCarry = create<{ scope: string | null; page: PanelPage | null; point: { x: number; y: number } | null; landing: Landing | null }>(() => ({
  scope: null,
  page: null,
  point: null,
  landing: null,
}));

const sameLanding = (a: Landing | null, b: Landing | null) => a?.group === b?.group && a?.zone === b?.zone && a?.caret?.x === b?.caret?.x;

/** The gap in a group's strip nearest the pointer: ahead of the first tab whose middle is past it, else last. */
function gap(section: HTMLElement, header: DOMRect, id: string, x: number): { beforeId: string | null; caret: Landing["caret"] } {
  const box = section.getBoundingClientRect();
  const tabs = [...section.querySelectorAll<HTMLElement>("[data-panel-group-header] [data-tab]:not([data-leaving])")].filter((node) => node.dataset.tab !== id);
  const next = tabs.find((node) => {
    const rect = node.getBoundingClientRect();
    return x < rect.left + rect.width / 2;
  });
  const strip = section.querySelector("[data-panel-group-header] [role='tablist']")?.getBoundingClientRect();
  const edge = next ? next.getBoundingClientRect().left : (tabs.at(-1)?.getBoundingClientRect().right ?? strip?.left ?? header.left);
  return { beforeId: next?.dataset.tab ?? null, caret: { x: edge - box.left, top: header.top - box.top + (header.height - CARET) / 2 } };
}

/** Over a strip the tab joins that group where the pointer is; over a group's top or foot it splits the group, if each half would keep its floor. */
function landingIn(section: HTMLElement, group: TabGroup, id: string, x: number, y: number): Landing | null {
  const box = section.getBoundingClientRect();
  const header = section.querySelector("[data-panel-group-header]")?.getBoundingClientRect();
  if (!header) return null;
  const own = group.tabs.some((tab) => tab.id === id);
  const alone = own && group.tabs.length === 1;
  if (y < header.bottom) {
    const { beforeId, caret } = gap(section, header, id, x);
    return alone ? null : { group: group.id, zone: "into", caret, drop: { group: group.id, beforeId } };
  }
  const share = (y - header.bottom) / Math.max(1, box.bottom - header.bottom);
  const room = !alone && box.height >= 2 * (parseFloat(getComputedStyle(section).minHeight) || 0);
  if (room && share < EDGE) return { group: group.id, zone: "above", caret: null, drop: { beside: group.id, side: "above" } };
  if (room && share > 1 - EDGE) return { group: group.id, zone: "below", caret: null, drop: { beside: group.id, side: "below" } };
  return own ? null : { group: group.id, zone: "into", caret: null, drop: { group: group.id, beforeId: null } };
}

function landingAt(stack: HTMLElement, session: PanelSession, id: string, x: number, y: number): Landing | null {
  const bounds = stack.getBoundingClientRect();
  if (x < bounds.left || x > bounds.right) return null;
  for (const section of stack.querySelectorAll<HTMLElement>("[data-panel-group]")) {
    const box = section.getBoundingClientRect();
    if (y < box.top || y >= box.bottom) continue;
    const group = session.groups.find((each) => each.id === section.dataset.panelGroup);
    return group ? landingIn(section, group, id, x, y) : null;
  }
  return null;
}

/** Follows a tab carried out of its strip until it is let go: into the group or split it lands on, or back where it was on Escape or off the panel. */
function carryTab(scope: string, stack: HTMLElement, tab: HTMLElement, start: PointerEvent): void {
  const id = tab.dataset.tab ?? "";
  const session = () => usePanelSessions.getState().sessions[scope] ?? newPanelSession(scope);
  const carried = sessionTabs(session()).find((each) => each.id === id);
  if (!carried) return;
  const track = (event: PointerEvent) => {
    if (event.pointerId !== start.pointerId) return;
    const landing = landingAt(stack, session(), id, event.clientX, event.clientY);
    useCarry.setState((now) => ({ point: { x: event.clientX, y: event.clientY }, landing: sameLanding(now.landing, landing) ? now.landing : landing }));
  };
  const finish = (commit: boolean) => {
    window.removeEventListener("pointermove", track);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", escape, true);
    delete tab.dataset.lifted;
    const { landing } = useCarry.getState();
    useCarry.setState({ scope: null, page: null, point: null, landing: null });
    if (commit && landing) usePanelSessions.getState().moveTab(scope, id, landing.drop);
    // The release still clicks whatever is under the pointer; a drop is not a click on it.
    const swallow = (event: MouseEvent) => event.stopPropagation();
    window.addEventListener("click", swallow, true);
    setTimeout(() => window.removeEventListener("click", swallow, true));
  };
  const up = (event: PointerEvent) => event.pointerId === start.pointerId && finish(true);
  const cancel = (event: PointerEvent) => event.pointerId === start.pointerId && finish(false);
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish(false);
  };
  window.addEventListener("pointermove", track);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", escape, true);
  tab.dataset.lifted = "";
  useCarry.setState({ scope, page: currentPage(carried) });
  track(start);
}

/** Lets a panel's tabs leave their strips for another group of its stack, or a new one. */
export function useTabLift(scope: string, stack: RefObject<HTMLElement | null>): LiftTab {
  return useCallback(
    (tab, event) => {
      if (stack.current) carryTab(scope, stack.current, tab, event);
    },
    [scope, stack],
  );
}

/** The part of a group a carried tab would take, and in its strip the gap it would go into. */
export function TabLanding({ group }: { group: string }) {
  const landing = useCarry((s) => (s.landing?.group === group ? s.landing : null));
  if (!landing) return null;
  return (
    <>
      <div className="panel-drop" data-zone={landing.zone} aria-hidden="true" />
      {landing.caret ? <span className="panel-drop-caret" style={{ left: landing.caret.x, top: landing.caret.top }} aria-hidden="true" /> : null}
    </>
  );
}

/**
 * The carried tab under the pointer, over a layer that keeps the pointer from what lies beneath until it is let go.
 * A preview's page stands in as a still meanwhile, so the landing shows over it too.
 */
export function CarriedTab({ scope }: { scope: string }) {
  const page = useCarry((s) => (s.scope === scope ? s.page : null));
  const point = useCarry((s) => s.point);
  if (!page || !point) return null;
  const Icon = pageIcon(page);
  return createPortal(
    <div className="tab-carry" aria-hidden="true">
      <CoversPreview />
      <div className="tab-carry-chip" style={{ left: point.x, top: point.y }}>
        <Icon size={16} />
        <span className="tab-carry-title">{tabLabel(page)}</span>
      </div>
    </div>,
    document.body,
  );
}
