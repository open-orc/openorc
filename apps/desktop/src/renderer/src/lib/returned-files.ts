import { readDraft, writeDraft } from "./drafts";

/** Where a cloud composer's draft keeps the paths of sent files on their way back into it. */
export const returnedFilesKey = (draftKey: string) => `${draftKey}.returned`;

/** Writes sent files' paths with a cloud composer's draft, which restores them now if it shows, else when it next does. */
export function keepReturnedFiles(draftKey: string, paths: readonly string[], requireSave = false): void {
  if (!paths.length) return;
  const key = returnedFilesKey(draftKey);
  const kept = readDraft(key, { paths: [] as string[] }).paths;
  if (!writeDraft(key, { paths: [...kept, ...paths.filter((path) => !kept.includes(path))] }) && requireSave) throw new Error("The draft’s attachments couldn’t be saved on this device.");
  window.dispatchEvent(new CustomEvent("openorc:returned-files", { detail: key }));
}
