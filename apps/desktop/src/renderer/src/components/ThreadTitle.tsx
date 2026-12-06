import { renamedTitle } from "@openorc/client";
import { useCallback, useEffect, useRef, useState } from "react";

export type RenameEnd = "Enter" | "Escape" | "blur";

/** The thread's name stays in the window toolbar, beside its navigation. */
export function ThreadTitle({ title, editing, onEditingChange, onSave }: { title: string; editing: boolean; onEditingChange: (value: boolean) => void; onSave: (title: string) => void }) {
  return (
    <h1 className="thread-rail-title" aria-label={title}>
      {editing ? (
        <ThreadTitleInput title={title} onFinish={() => onEditingChange(false)} onSave={onSave} />
      ) : (
        <button type="button" onClick={() => onEditingChange(true)} data-tip={title} aria-label="Rename thread">
          {title}
        </button>
      )}
    </h1>
  );
}

/**
 * The field a rename types into, in the header and in a sidebar row: Enter or leaving it saves, Escape drops the edit.
 * What it saves is measured against the title it opened with, so a title that changed underneath an untouched field is
 * not written back over. A right click stays the field's own, where a row would open its thread's menu and end the edit.
 */
export function ThreadTitleInput({
  title,
  onFinish,
  onSave,
  saveOnUnmount = false,
}: {
  title: string;
  onFinish: (reason: RenameEnd) => void;
  onSave: (title: string) => void;
  saveOnUnmount?: boolean;
}) {
  // A single-line text input drops CR and LF. Keep the value the person first saw for the whole edit.
  const [opened] = useState(() => title.replace(/[\r\n]/g, ""));
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const save = useCallback(
    (value: string) => {
      if (value === opened) return;
      const next = renamedTitle(opened, value);
      if (next) onSave(next);
    },
    [opened, onSave],
  );
  useEffect(() => {
    const field = input.current;
    if (!saveOnUnmount || !field) return;
    return () => {
      // A regrouped row loses its field without a blur. StrictMode replays cleanup with the field still attached.
      if (!field.isConnected && !finished.current) save(field.value);
    };
  }, [saveOnUnmount, save]);
  const finish = (reason: RenameEnd, value: string) => {
    if (finished.current) return;
    finished.current = true;
    if (reason !== "Escape") save(value);
    onFinish(reason);
  };
  return (
    <input
      ref={input}
      autoFocus
      aria-label="Thread title"
      defaultValue={opened}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => finish("blur", event.currentTarget.value)}
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
        event.preventDefault();
        event.stopPropagation();
        finish(event.key, event.currentTarget.value);
      }}
    />
  );
}
