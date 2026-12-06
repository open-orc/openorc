import { isPullRequestMediaUrl } from "@openorc/protocol";
import { PersonFace } from "./PullRequestPalette";
import { useRpc } from "../lib/client";

/**
 * A person's face on a pull request's page. Their picture is on GitHub, which this window cannot reach, so the core
 * fetches and keeps it as it does an attachment, and the initial shows until it has.
 */
export function PullRequestFace({ projectId, login, picture, size }: { projectId: string; login: string; picture: string | undefined; size: number }) {
  const kept = useRpc("pulls.media", { projectId, url: picture ?? "" }, { enabled: picture !== undefined && isPullRequestMediaUrl(picture), staleTime: Infinity, retry: false });
  return <PersonFace login={login} size={size} picture={kept.data?.kind === "image" ? kept.data.url : undefined} />;
}
