import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { app, nativeImage } from "electron";
import { ComputerEngineHost, engineBinary, engineEnvironment, windowFrame } from "./computer-engine";

/** The longest side of a picture an agent is sent. A model reads no more detail than this. */
const LONGEST_SIDE = 1568;
const QUALITY = 85;

/** The folder the engine's package keeps its programs in. Packaged, they sit outside the archive, since a program cannot be run from inside it. */
function engineFolder(): string | null {
  if (app.isPackaged) return join(process.resourcesPath, "app.asar.unpacked", "node_modules", "agent-desktop", "bin");
  try {
    return join(dirname(createRequire(import.meta.url).resolve("agent-desktop/package.json")), "bin");
  } catch {
    return null;
  }
}

/**
 * A capture as an agent is sent it: the window without its shadow, at the size of the screen's own points so a spot in
 * the picture is a spot in the window, and smaller still when that is more than a model reads.
 */
function shrink(png: Buffer, scale: number) {
  const whole = nativeImage.createFromBuffer(png);
  const { width, height } = whole.getSize();
  const frame = windowFrame(whole.toBitmap(), width, height);
  const image = frame.width < width || frame.height < height ? whole.crop(frame) : whole;
  const factor = Math.min(1 / Math.max(scale, 1), LONGEST_SIDE / Math.max(frame.width, frame.height));
  const sized = factor < 1 ? image.resize({ width: Math.max(1, Math.round(frame.width * factor)), quality: "good" }) : image;
  return { data: sized.toJPEG(QUALITY).toString("base64"), mimeType: "image/jpeg", ...sized.getSize() };
}

/** The engine for this system, or null where the app carries none. */
export function createComputerEngine(): ComputerEngineHost | null {
  const home = join(app.getPath("userData"), "computer");
  // Main holds the profile lock. Any sessions here belong to a previous launch.
  try {
    rmSync(join(home, "sessions"), { recursive: true, force: true });
  } catch (error) {
    console.error("[computer] Could not clear previous sessions", error);
    return null;
  }
  const folder = engineFolder();
  const binary = folder ? engineBinary(folder) : null;
  if (!binary) return null;
  return new ComputerEngineHost({ binary, home, env: engineEnvironment(binary), shrink });
}
