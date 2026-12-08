import { useRef, useState } from "react";
import type { ResolveAllPreview } from "@openorc/protocol";
import { useRpc, useRpcMutation } from "../lib/client";
import { leaveAllResolved } from "../lib/leave-resolved";
import { useUi, type ResolveAllTarget } from "../lib/ui";
import { Button, Dialog } from "./ui";

/** What the confirm says will go, and that none of it is lost. */
function goingWords(count: number): string {
  if (count === 1) return "1 thread goes to Resolved. It can be reopened there.";
  return `${count} threads go to Resolved. Any of them can be reopened there.`;
}

/** What the confirm says of the older threads Resolved holds already by their age, which are put there with the rest. */
function agedWords(count: number): string {
  return count === 1 ? "1 older one already in Resolved by its age is kept there." : `${count} older ones already in Resolved by their age are kept there.`;
}

/** What the confirm says stays, and why. */
function stayingWords(count: number): string {
  return count === 1 ? "1 that is working or waiting on you stays in the list." : `${count} that are working or waiting on you stay in the list.`;
}

/** What the confirm says of the project's threads on OpenOrc Cloud, which only this Mac's threads going leaves as they are. */
function cloudWords(count: number): string {
  return count === 1 ? "1 on OpenOrc Cloud stays in the list." : `${count} on OpenOrc Cloud stay in the list.`;
}

/** The confirm's own words: how many go, once they are counted. */
function confirmWords(count: number | null): string {
  if (count === null) return "Resolve threads";
  return count === 1 ? "Resolve 1 thread" : `Resolve ${count} threads`;
}

/**
 * The count in words: what goes, or that nothing does, then what Resolved holds already and what stays, each only when
 * there is some. The older ones are named only beside threads that go, as nothing else is resolved.
 */
function CountWords({ count: { ids, aged, staying, cloud = 0 } }: { count: ResolveAllPreview }) {
  const nothing = cloud ? "There is nothing on this Mac to resolve." : "There is nothing here to resolve.";
  return (
    <div className="mb-4 grid gap-2 text-base text-ink-2">
      <p>{ids.length ? goingWords(ids.length) : nothing}</p>
      {ids.length && aged.length ? <p>{agedWords(aged.length)}</p> : null}
      {staying ? <p>{stayingWords(staying)}</p> : null}
      {cloud ? <p>{cloudWords(cloud)}</p> : null}
    </div>
  );
}

/**
 * The confirm for Resolve all threads in a project's menu. It is opened from the store and drawn by the app, so the
 * menu closing leaves it open.
 */
export function ResolveAllDialog() {
  const target = useUi((state) => state.resolveAll);
  return target ? <ResolveAllContent key={target.projectId} target={target} /> : null;
}

/**
 * Asks the core which of the project's threads would go, those past "Show N more" too, and how many stay because they
 * are working or wait on the person. Confirming sends the ids it showed, so what was counted is what goes.
 */
function ResolveAllContent({ target: { projectId, name } }: { target: ResolveAllTarget }) {
  // Counted afresh each time it opens: what is working changes by the minute. An answer from an earlier open is not
  // this count, so none is kept once it closes, and until one comes after it opened, it is still counting.
  const preview = useRpc("threads.resolveAllPreview", { projectId }, { staleTime: 0, gcTime: 0 });
  const count = preview.isFetchedAfterMount ? preview.data : undefined;
  const resolve = useRpcMutation("threads.resolveAll");
  const [failure, setFailure] = useState<string | null>(null);
  const inFlight = useRef(false);
  const close = () => useUi.getState().setResolveAll(null);
  const ids = count?.ids ?? [];
  const run = async () => {
    if (inFlight.current || !count?.ids.length) return;
    inFlight.current = true;
    setFailure(null);
    try {
      // The older ones Resolved holds by their age go with them, so they stay there whatever the project's choices.
      const result = await resolve.mutateAsync({ projectId, ids: [...count.ids, ...count.aged] });
      close();
      leaveAllResolved(result, projectId);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      inFlight.current = false;
    }
  };
  const countFailure = preview.isFetchedAfterMount ? (preview.error?.message ?? null) : null;
  const error = failure ?? countFailure;
  const nothing = Boolean(count) && !ids.length;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())} title={`Resolve threads in ${name}?`}>
      {count || countFailure ? null : (
        <p role="status" className="text-sm text-ink-3 mb-3">
          Counting threads…
        </p>
      )}
      {count ? <CountWords count={count} /> : null}
      {error ? (
        <div role="alert" className="text-sm text-bad mb-3 break-words">
          {error}
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        {nothing ? (
          <Button onClick={close}>Close</Button>
        ) : (
          <>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" disabled={!ids.length || resolve.isPending} onClick={() => void run()}>
              {resolve.isPending ? "Resolving…" : confirmWords(count ? ids.length : null)}
            </Button>
          </>
        )}
      </div>
    </Dialog>
  );
}
