import { useLayout } from "../lib/layout";
import { Section, Toggle } from "./settings-shared";

/** Saved on this computer with the layout, not with the account's settings. */
export function PanelSettingsSection() {
  const agentsOpenPanel = useLayout((layout) => layout.agentsOpenPanel);
  const linksInPreview = useLayout((layout) => layout.linksInPreview);
  const click = window.openorc.platform === "darwin" ? "⌘-click" : "Ctrl-click";
  return (
    <Section title="Panel">
      <Toggle
        label="Agents open the panel"
        hint="When an agent opens a preview or a device, or writes a plan."
        checked={agentsOpenPanel}
        disabled={false}
        onChange={(open) => useLayout.getState().setAgentsOpenPanel(open)}
      />
      <Toggle
        label="Open links in built-in browser"
        hint={`Links open in the Preview instead of your default browser. ${click} opens one in your default browser.`}
        checked={linksInPreview}
        disabled={false}
        onChange={(on) => useLayout.getState().setLinksInPreview(on)}
      />
    </Section>
  );
}
