import type { SpacesStatus, ThreadSummary } from "@openorc/protocol";

type Status = Extract<SpacesStatus, { state: "ready" }>;
export const localPhoneKey = (mac: string | null, thread: string) => [mac ?? "none", thread].map((part) => encodeURIComponent(part).replaceAll(".", "%2E")).join(".");
const hosted = "online:";

/** An unknown cloud author never opens the Mac-and-thread draft, including one from an older phone build. */
export function phoneScope(mac: string | null, threadId: string, owner: ThreadSummary["owner"], status?: SpacesStatus, session?: number) {
  if (owner?.brain !== "hosted") return localPhoneKey(mac, threadId);
  if (status?.state !== "ready") return null;
  if (!status.originId && !owner.member && session !== undefined) return "session:" + JSON.stringify([mac, session, status.userId, threadId]);
  if (!status.originId || !owner.member || !belongs(status, owner.member.accountId, owner.member.spaceId)) return null;
  return hosted + JSON.stringify([status.originId, status.userId, owner.member.spaceId, mac, threadId]);
}

function belongs(status: Status, account: string, space: string) {
  return status.userId === account && (status.personalSpaceId === space || status.spaces.some((row) => row.id === space));
}

export function senderOf(scope: string) {
  return scope.startsWith(hosted) ? JSON.stringify((JSON.parse(scope.slice(hosted.length)) as string[]).slice(0, 3)) : undefined;
}

export function departed(scope: string, status: SpacesStatus, mac?: string | null) {
  if (scope.startsWith("session:")) {
    const [paired, , account] = JSON.parse(scope.slice("session:".length)) as [string | null, number, string];
    return (mac === undefined || mac === paired) && (status.state === "signed-out" || (status.state === "ready" && (status.userId !== account || !!status.originId)));
  }
  if (!scope.startsWith(hosted)) return false;
  const [origin, account, space, paired] = JSON.parse(scope.slice(hosted.length)) as [string, string, string, string | null];
  if (mac !== undefined && paired !== mac) return false;
  if (status.state === "signed-out") return true;
  return status.state === "ready" && status.reach === "live" && status.originId && (origin !== status.originId || !belongs(status, account, space));
}
