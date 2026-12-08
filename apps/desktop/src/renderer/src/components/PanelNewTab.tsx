import { useState } from "react";
import { hostedPanelControl, pageHost } from "@openorc/client";
import { ChevronRight, Globe } from "./icons";
import { arrangeTools, panelTools, sharedTool, tabsFor, toolCount, type PanelContext } from "./panel-tools";
import type { PanelTab } from "../lib/layout";
import { cn } from "../lib/cn";
import { useToolFacts } from "../lib/panel-tool-facts";
import { useHostedCapabilities } from "../hooks/useHostedCapabilities";
import { HostedControlReason } from "./HostedControlReason";

/**
 * One tool's row: its glyph and name, then what it holds, beside the name in the third ink. A tool a cloud thread's
 * server holds back stays, disabled, with its reason on demand.
 */
function ToolRow({ tool, count, reason, onOpen }: { tool: PanelTab; count: string | null; reason: string | null; onOpen: () => void }) {
  const { icon: Icon, label } = panelTools[tool];
  if (reason)
    return (
      <HostedControlReason label={label} reason={reason}>
        <button className="panel-tool-shortcut w-full disabled:text-ink-4! disabled:pointer-events-none" disabled>
          <Icon size={18} />
          <span>{label}</span>
        </button>
      </HostedControlReason>
    );
  return (
    <button className="panel-tool-shortcut" onClick={onOpen}>
      <Icon size={18} />
      <span className="min-w-0 truncate">{label}</span>
      {count ? <span className="shrink-0 text-ink-3 tabular">{count}</span> : null}
    </button>
  );
}

/**
 * A blank tab's page: the tools this context offers, then the pages visited lately. A thread's page leads with the
 * tools always at hand and the ones it has something in, and keeps the rest under More. Each row's glyph is 18px, a
 * size over its name and in the name's own ink, as the sidebar's screens are.
 */
export function PanelNewTab({ context, onTool, onNavigate, recentUrls }: { context: PanelContext; onTool: (tool: PanelTab) => void; onNavigate: (url: string) => void; recentUrls: string[] }) {
  const availability = useHostedCapabilities(context.kind === "thread" ? context.thread : null);
  const tools = tabsFor(context);
  const facts = useToolFacts(context, tools);
  const { shown, more } = arrangeTools(tools, facts);
  const [moreOpen, setMoreOpen] = useState(false);
  const row = (tool: PanelTab) => {
    const control = sharedTool(tool) ? hostedPanelControl(tool) : null;
    return <ToolRow key={tool} tool={tool} count={toolCount(tool, facts)} reason={control ? availability.reason(control) : null} onOpen={() => onTool(tool)} />;
  };
  return (
    <div className="panel-new-tab">
      <section aria-labelledby="panel-tools-heading">
        <h2 id="panel-tools-heading">Tools</h2>
        <div className="panel-tool-grid">{shown.map(row)}</div>
        {more.length > 0 ? (
          <div className="panel-tool-grid mt-0.5">
            <button type="button" className="panel-tool-more" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>
              <span className="grid size-4.5 shrink-0 place-items-center">
                <ChevronRight size={14} className={cn("transition-transform", moreOpen && "rotate-90")} />
              </span>
              <span>More</span>
            </button>
            {moreOpen ? more.map(row) : null}
          </div>
        ) : null}
      </section>
      {recentUrls.length > 0 ? (
        <section aria-labelledby="panel-recent-heading">
          <h2 id="panel-recent-heading">Recent pages</h2>
          <div className="panel-tool-grid">
            {recentUrls.map((url) => (
              <button key={url} className="panel-recent-page" data-tip={url} onClick={() => onNavigate(url)}>
                <Globe size={18} />
                <span>{pageHost(url)}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
