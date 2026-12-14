import { Suspense, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useVisited } from "../lib/use-visited";
import { changeHunks, type DiffRow, type EditObject } from "@openorc/client";
import { DiffExcerpt } from "./code-editor";
import { DiffRows } from "./DiffRows";
import { MoreLines } from "./MoreLines";

/** Rows a diff shows before it fades; a fold that would hide only a few shows them instead. */
const ROWS = 9;
const SLACK = 3;

/** The first `count` rows of a diff's hunks. */
function firstRows(hunks: DiffRow[][], count: number): DiffRow[][] {
  const kept: DiffRow[][] = [];
  let left = count;
  for (const hunk of hunks) {
    if (left <= 0) break;
    kept.push(hunk.slice(0, left));
    left -= hunk.length;
  }
  return kept;
}

/**
 * What an edit changed, as a diff in the file's own colors: a long one shows its first lines and fades into a line that
 * opens the rest. Opened, the box grows to its last row; folded again, it clips back to where the first ones end, its
 * rows all still drawn, so nothing moves inside it as it folds.
 */
export function WorkDiff({ edit }: { edit: EditObject }) {
  const hunks = useMemo(() => changeHunks(edit.changes), [edit.changes]);
  const total = hunks.reduce((sum, hunk) => sum + hunk.length, 0);
  const [all, setAll] = useState(false);
  const folds = total > ROWS + SLACK;
  const seen = useVisited(all);
  const sliced = folds && !seen;
  const shown = useMemo(() => (sliced ? firstRows(hunks, ROWS) : hunks), [hunks, sliced]);
  const box = useRef<HTMLDivElement>(null);
  // Where the first rows end, read while they alone are drawn: the height the box folds back to.
  const [cut, setCut] = useState<number | null>(null);
  useLayoutEffect(() => {
    const rows = sliced ? box.current?.querySelector(".work-diff-rows") : null;
    if (rows) setCut(rows.getBoundingClientRect().height);
  }, [sliced, shown]);
  if (!total) return null;
  return (
    <div ref={box} className="work-diff" data-folded={(folds && !all) || undefined} style={cut === null ? undefined : ({ "--diff-cut": `${cut}px` } as CSSProperties)}>
      <Suspense fallback={<DiffRows hunks={shown} />}>
        <DiffExcerpt hunks={shown} path={edit.chip.path ?? edit.chip.label} />
      </Suspense>
      {folds ? (
        <MoreLines expanded={all} opened="Show less" onPress={() => setAll(!all)}>
          {total - ROWS} more lines
        </MoreLines>
      ) : null}
    </div>
  );
}
