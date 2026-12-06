import type { ComputerService } from "../computer/service.js";
import type { Handlers } from "./types.js";

type ComputerMethod = "computer.status" | "computer.settings.set" | "computer.permissions.request";

export function createComputerHandlers({ computer }: { computer: ComputerService }): Pick<Handlers, ComputerMethod> {
  return {
    "computer.status": () => computer.status(),
    "computer.settings.set": (patch) => computer.setSettings(patch),
    "computer.permissions.request": () => computer.requestPermissions(),
  };
}
