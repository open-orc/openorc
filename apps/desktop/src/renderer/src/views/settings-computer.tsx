import type { ComputerPermission, ComputerSettings as ComputerSettingsValue } from "@openorc/protocol";
import { Button } from "../components/ui";
import { queryClient, useRpc, useRpcMutation } from "../lib/client";
import { LoadError, SaveStatus, saveState, Section, SettingRow, Status, Toggle } from "./settings-shared";

/** The operating system's own names for what it asks a person to allow. */
const PERMISSION_NAMES: Record<string, string> = { accessibility: "Accessibility", screen_recording: "Screen Recording", automation: "Automation" };
const UNSUPPORTED = "This version of OpenOrc cannot operate this computer.";

const permissionName = (name: string): string => PERMISSION_NAMES[name] ?? name.replaceAll("_", " ");

/** What the operating system allows OpenOrc, and a way to ask it for the rest. It shows its own prompts. */
function Permissions({ permissions, asking, ask }: { permissions: ComputerPermission[]; asking: boolean; ask: () => void }) {
  if (permissions.length === 0) return null;
  const missing = permissions.some((permission) => permission.state !== "granted");
  return (
    <Section
      title="Permissions"
      actions={
        missing ? (
          <Button size="sm" disabled={asking} onClick={ask}>
            {asking ? "Asking…" : "Allow"}
          </Button>
        ) : null
      }
    >
      {permissions.map((permission) => (
        <SettingRow key={permission.name} label={permissionName(permission.name)}>
          <Status ok={permission.state === "granted"}>{permission.state === "granted" ? "Allowed" : "Not allowed"}</Status>
        </SettingRow>
      ))}
    </Section>
  );
}

/** The switch for computer use, saved by the core, and what the operating system allows. */
export function ComputerSettings({ active }: { active: boolean }) {
  const save = useRpcMutation("computer.settings.set");
  const request = useRpcMutation("computer.permissions.request");
  // A permission is granted in the system's own settings, so the page asks again while one is missing.
  const status = useRpc("computer.status", {}, { enabled: active, refetchInterval: (query) => (query.state.data?.permissions.some((permission) => permission.state !== "granted") ? 2_000 : false) });
  const data = status.data;
  const value: Partial<ComputerSettingsValue> = { ...data?.settings, ...(save.isPending ? save.variables : null) };
  const keep = (result: NonNullable<typeof data>) => queryClient.setQueryData(["computer.status", {}], result);
  const commit = (patch: Partial<ComputerSettingsValue>) => save.mutate(patch, { onSuccess: keep });
  const unsupported = data?.supported === false;
  return (
    <>
      {status.isError && <LoadError retry={() => void status.refetch()} />}
      <Section title="Access">
        <Toggle
          label="Computer use"
          hint={unsupported ? UNSUPPORTED : undefined}
          checked={value.enabled ?? false}
          disabled={!data || save.isPending || unsupported}
          onChange={(enabled) => commit({ enabled })}
        />
        {data?.problem ? (
          <p role="alert" className="settings-note text-bad">
            {data.problem}
          </p>
        ) : null}
      </Section>
      <Permissions permissions={data?.permissions ?? []} asking={request.isPending} ask={() => request.mutate({}, { onSuccess: keep })} />
      <SaveStatus
        status={saveState(save)}
        retry={() => {
          if (save.variables) commit(save.variables);
        }}
      />
    </>
  );
}
