import type { ReactNode } from "react";
import { Expand, PanelIcon, Shrink } from "./icons";
import { IconButton, Tooltip } from "./ui";
import { cn } from "../lib/cn";
import { useLayout, type PanelSide } from "../lib/layout";
import { PanelSideSwitch } from "./PanelSideSwitch";
import { WindowCorner } from "./WindowCorner";
import { cornerInset, type HeaderCorner } from "../lib/navigation-column";

/**
 * The panel's row on the window's chrome line, at the top of its plane: the first group's tabs and the plus that
 * adds a New tab page (`children`), then the side switch while docked on the left, where the panel is the middle column,
 * then expand and hide. It lines up with the thread header beside it and pads
 * past whichever native window controls it shares the line with. Hide shows only while the panel
 * covers the thread header and its panel toggle: expanded, or floating over a narrow work row.
 * Docked on the left it is the window's first header, so the window corner moves here while the
 * sidebar is hidden.
 */
export function PanelHeader({
  side,
  expanded,
  sidebarOpen,
  corner,
  windowsControls,
  children,
}: {
  side: PanelSide;
  expanded: boolean;
  sidebarOpen: boolean;
  /** What holds the window's corner beside the panel's header when it comes first: see useWindowCorner. */
  corner: HeaderCorner;
  windowsControls: boolean;
  children: ReactNode;
}) {
  const left = side === "left";
  const outerLeft = left || expanded;
  const outerRight = !left || expanded;
  return (
    <header
      data-traffic-clearance={corner === "lights" || undefined}
      data-panel-group-header=""
      // The tabs line up with the page under them, and step past the traffic lights or the Windows controls at the window's edges.
      className={cn("panel-header drag-region px-2.5", outerLeft && corner && cornerInset[corner], outerRight && windowsControls && "pr-controls")}
    >
      {left ? <WindowCorner sidebarOpen={sidebarOpen} /> : null}
      {children}
      <span className="flex-1" />
      {expanded ? null : <PanelSideSwitch docked="left" />}
      <Tooltip label={expanded ? "Collapse panel" : "Expand panel"}>
        <IconButton aria-label={expanded ? "Collapse panel" : "Expand panel"} aria-pressed={expanded} className="no-drag" onClick={() => useLayout.getState().setPanelExpanded(!expanded)}>
          {expanded ? <Shrink size={15} /> : <Expand size={15} />}
        </IconButton>
      </Tooltip>
      <Tooltip label="Hide panel">
        <IconButton aria-label="Hide panel" className="panel-hide no-drag" onClick={() => useLayout.getState().setPanel(false)}>
          <PanelIcon side={side} size={16} />
        </IconButton>
      </Tooltip>
    </header>
  );
}
