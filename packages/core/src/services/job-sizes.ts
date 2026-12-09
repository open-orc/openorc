import { settings, type Db } from "@openorc/db";
import { z } from "zod";
import type { JobSizes } from "./job-room.js";

const KEY = "jobs.sizes";
/** Jobs whose size is kept; the one that ran longest ago goes first. */
const KEPT = 100;
const Sizes = z.record(z.string(), z.number().positive());

/** What each heavy job held when it last ran on this computer, kept so a fresh start still tells a lint from a small test. */
export function rememberedJobSizes(db: Db): JobSizes {
  // Written by an older build or damaged, the record is dropped rather than trusted.
  const all = (): Record<string, number> => {
    try {
      return Sizes.parse(JSON.parse(settings.get(db, KEY) ?? "{}"));
    } catch {
      return {};
    }
  };
  return {
    get: (job) => all()[job],
    set: (job, bytes) => {
      const others = Object.entries(all()).filter(([key]) => key !== job);
      settings.set(db, KEY, JSON.stringify(Object.fromEntries([...others.slice(-(KEPT - 1)), [job, bytes]])));
    },
  };
}
