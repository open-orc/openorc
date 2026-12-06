import { renamedTitle } from "@openorc/client";
import { useRef, useState } from "react";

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
export function ThreadTitleInput({ title, onFinish, onSave }: { title: string; onFinish: () => void; onSave: (title: string) => void }) {
  const [opened] = useState(title);
  const [value, setValue] = useState(title);
  const finished = useRef(false);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const next = renamedTitle(opened, value);
    if (save && next) onSave(next);
    onFinish();
  };
  return (
    <input
      autoFocus
      aria-label="Thread title"
      value={value}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(true)}
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
        event.preventDefault();
        event.stopPropagation();
        finish(event.key === "Enter");
      }}
    />
  );
}
