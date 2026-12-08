import { z } from "zod";

/** The JSON schema of an object with exactly these properties, all required. Codex holds its reply to one. */
export const strict = (properties: Record<string, object>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });

/** The house voice has no em dashes; a model writes them anyway, so they become commas. */
const undashed = (text: string) => text.replace(/\s*\u2014\s*/g, ", ");

/** Words a model wrote, trimmed, from `min` to `max` characters long. */
export const said = (min: number, max: number) => z.string().trim().min(min).max(max).transform(undashed);

/** A list whose malformed items drop out one by one, so one bad item never costs the rest of the answer. */
export const each = <T extends z.ZodType>(item: T) =>
  z.array(z.unknown()).transform((list) =>
    list.flatMap((value) => {
      const parsed = item.safeParse(value);
      return parsed.success ? [parsed.data as z.output<T>] : [];
    }),
  );

/**
 * The JSON inside a reply, past any code fence or sentence the model put around it. The outermost braces step past a
 * fence on their own, so a fenced code sample inside the answer keeps its fences.
 */
export function json(raw: string): unknown {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}
