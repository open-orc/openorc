import { settings as storedSettings, type Db } from "@openorc/db";
import { COMPUTER_QUERY_KEYS, ComputerSettings, type ComputerCommand, type ComputerEngine, type ComputerPermission, type ComputerResult, type ComputerStatus } from "@openorc/protocol";
import { Desk } from "./desk.js";
import { ComputerWork } from "./work.js";

const SETTINGS_KEY = "computer.settings";
/** The surface of calls no conversation makes: the Settings page reading what the system allows. */
const SETTINGS_SURFACE = "app";
export const COMPUTER_OFF = "Computer use is off. The user can turn it on in Settings, Computer use.";
const TURN_STOPPED = "The turn was stopped.";

interface ComputerServiceOptions {
  db: Db;
  /** Absent where the core has no desktop to operate. */
  engine?: ComputerEngine;
  invalidate: (keys: string[]) => void;
}

type EngineStatus = { permissions?: Record<string, { state?: string }> };

/** The engine's permission rows as Settings shows them. One it cannot tell either way is left out. */
function permissionsOf(status: EngineStatus): ComputerPermission[] {
  return Object.entries(status.permissions ?? {}).flatMap(([name, { state }]) =>
    state === "unknown" || !state ? [] : [{ name, state: state === "granted" ? ("granted" as const) : ("denied" as const) }],
  );
}

/** Computer use as the core holds it: the switch, what the system allows, and each conversation's work with the engine. */
export class ComputerService {
  private readonly desks = new Map<string, Desk>();

  constructor(private readonly options: ComputerServiceOptions) {}

  /** Whether this build can operate the computer it runs on. */
  get supported(): boolean {
    return Boolean(this.options.engine);
  }

  settings(): ComputerSettings {
    const raw = storedSettings.get(this.options.db, SETTINGS_KEY);
    try {
      return raw ? ComputerSettings.parse(JSON.parse(raw)) : { enabled: false };
    } catch {
      return { enabled: false };
    }
  }

  /** Whether an agent's call would run now. */
  available(): boolean {
    return this.supported && this.settings().enabled;
  }

  setSettings(patch: Partial<ComputerSettings>): Promise<ComputerStatus> {
    storedSettings.set(this.options.db, SETTINGS_KEY, JSON.stringify(ComputerSettings.parse({ ...this.settings(), ...patch })));
    this.options.invalidate([...COMPUTER_QUERY_KEYS]);
    return this.status();
  }

  async status(): Promise<ComputerStatus> {
    const settings = this.settings();
    const engine = this.options.engine;
    if (!engine) return { settings, supported: false, permissions: [], problem: null };
    try {
      const reply = await engine(SETTINGS_SURFACE, { tool: "status", args: {} });
      // The app answers this where it carries no engine for the system it runs on.
      if (reply.error?.code === "NO_ENGINE") return { settings, supported: false, permissions: [], problem: null };
      if (!reply.ok) return { settings, supported: true, permissions: [], problem: reply.error?.message ?? "The engine did not answer." };
      return { settings, supported: true, permissions: permissionsOf(reply.data as EngineStatus), problem: null };
    } catch (error) {
      return { settings, supported: true, permissions: [], problem: error instanceof Error ? error.message : String(error) };
    }
  }

  async requestPermissions(): Promise<ComputerStatus> {
    await this.options.engine?.(SETTINGS_SURFACE, { tool: "permissions", args: { request: true } });
    this.options.invalidate([...COMPUTER_QUERY_KEYS]);
    return this.status();
  }

  /**
   * Runs one command for a conversation. Before each thing the engine is asked, the switch is read and `stopped` is
   * asked whether the turn that sent the command still wants it. So turning the switch off, or stopping the turn, ends
   * a command at its next step, part way through a run of steps too: that step fails and says why.
   */
  run(surface: string, command: ComputerCommand, stopped: () => boolean = () => false): Promise<ComputerResult> {
    const engine = this.options.engine;
    if (!engine) throw new Error("This build cannot operate the computer it runs on.");
    if (!this.settings().enabled) throw new Error(COMPUTER_OFF);
    let desk = this.desks.get(surface);
    if (!desk) {
      desk = new Desk();
      this.desks.set(surface, desk);
    }
    const refusal = (): string | null => {
      if (!this.settings().enabled) return COMPUTER_OFF;
      return stopped() ? TURN_STOPPED : null;
    };
    const work = new ComputerWork(async (call) => {
      const why = refusal();
      return why ? { ok: false, error: { code: "STOPPED", message: why } } : engine(surface, call);
    }, desk);
    return work.run(command);
  }
}
