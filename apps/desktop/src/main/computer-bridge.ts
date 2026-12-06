import { computerEngineTools, type ComputerEngine, type ComputerEngineCall, type ComputerEngineReply } from "@openorc/protocol";

/** What the core is told where the app carries no engine for the system it runs on. */
export const NO_ENGINE: ComputerEngineReply = { ok: false, error: { code: "NO_ENGINE", message: "This build has no computer engine for this system." } };

const SURFACE = /^(app|(thread|task):[A-Za-z0-9_-]+)$/;
const tools = new Set<string>(computerEngineTools);

function callOf(value: unknown): ComputerEngineCall | null {
  if (!value || typeof value !== "object") return null;
  const { tool, args, real } = value as { tool?: unknown; args?: unknown; real?: unknown };
  if (typeof tool !== "string" || !tools.has(tool) || !args || typeof args !== "object" || Array.isArray(args)) return null;
  return { tool: tool as ComputerEngineCall["tool"], args: args as Record<string, unknown>, ...(real === true ? { real: true } : {}) };
}

/** Only the core process owns this channel; renderers cannot reach the engine. */
export function installComputerBridge(child: { on(event: "message", listener: (message: unknown) => void): unknown; postMessage(message: unknown): void }, engine: ComputerEngine | null): void {
  child.on("message", (message: unknown) => {
    if (!message || typeof message !== "object") return;
    const request = message as { type?: unknown; id?: unknown; surface?: unknown; call?: unknown };
    if (request.type !== "computer.call" || !Number.isSafeInteger(request.id)) return;
    const respond = (reply: ComputerEngineReply) => {
      try {
        child.postMessage({ type: "computer.result", id: request.id, reply });
      } catch {
        /* Core exited. */
      }
    };
    const call = callOf(request.call);
    if (typeof request.surface !== "string" || !SURFACE.test(request.surface) || !call) {
      respond({ ok: false, error: { code: "INVALID", message: "Invalid computer call." } });
      return;
    }
    if (!engine) {
      respond(NO_ENGINE);
      return;
    }
    void engine(request.surface, call).then(respond, (error: unknown) => respond({ ok: false, error: { code: "ENGINE", message: error instanceof Error ? error.message : String(error) } }));
  });
}
