import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isPullRequestMediaUrl, type PullRequestMedia, type SignedFileUrl } from "@openorc/protocol";

/** What GitHub serves a picture or a film as, by the extension its file is kept under: the file viewer serves by extension. */
const KEPT_AS: Record<string, { kind: PullRequestMedia["kind"]; extension: string }> = {
  "image/png": { kind: "image", extension: "png" },
  "image/jpeg": { kind: "image", extension: "jpg" },
  "image/gif": { kind: "image", extension: "gif" },
  "image/webp": { kind: "image", extension: "webp" },
  "image/avif": { kind: "image", extension: "avif" },
  "image/svg+xml": { kind: "image", extension: "svg" },
  "video/mp4": { kind: "video", extension: "mp4" },
  "video/quicktime": { kind: "video", extension: "mov" },
  "video/webm": { kind: "video", extension: "webm" },
};
const KIND_OF = new Map(Object.values(KEPT_AS).map(({ kind, extension }) => [extension, kind]));

/** GitHub takes attachments up to 100 MB. */
const LARGEST = 100 * 1024 * 1024;
/** How much the folder holds before its oldest files go. */
const KEPT_BYTES = 1024 * 1024 * 1024;
const MOST_REDIRECTS = 4;
/** As long as the pull request pages keep the token they ask GitHub with: after `gh auth switch`, the new account's is used within this long. */
const TOKEN_KEPT_MS = 10_000;

type Kept = { file: string; kind: PullRequestMedia["kind"] };

export interface PullRequestMediaOptions {
  /** Where fetched attachments are kept. */
  folder: string;
  /** The person's GitHub token for a project's repository, or null when gh is signed out. */
  token(projectId: string): Promise<string | null>;
  viewerUrl(absolutePath: string, version: string): SignedFileUrl;
  fetch?: typeof globalThis.fetch;
}

/**
 * The pictures and films in a pull request's text. GitHub serves an attachment through a link that lasts minutes, and a
 * private repository's only to its people, so each is fetched once with the person's own sign-in and kept as a file,
 * which the window loads as it loads any file it shows.
 */
export class PullRequestMediaService {
  private readonly fetching = new Map<string, Promise<Kept>>();
  private readonly tokens = new Map<string, { at: number; token: Promise<string | null> }>();

  constructor(private readonly options: PullRequestMediaOptions) {}

  async get({ projectId, url }: { projectId: string; url: string }): Promise<PullRequestMedia> {
    // Read as an address before it is judged, so dots in its path can't walk it to another page of GitHub.
    const address = URL.canParse(url) ? new URL(url).href : "";
    if (!isPullRequestMediaUrl(address)) throw new Error("Only pictures and videos on GitHub can be shown here.");
    const name = createHash("sha256").update(address).digest("hex").slice(0, 32);
    let fetching = this.fetching.get(name);
    if (!fetching) {
      fetching = this.kept(name).then((kept) => kept ?? this.fetch(projectId, address, name));
      this.fetching.set(name, fetching);
      void fetching.finally(() => this.fetching.delete(name)).catch(() => undefined);
    }
    const { file, kind } = await fetching;
    // The file viewer serves a file by its real path alone, and the data folder may be behind a link.
    return { kind, url: this.options.viewerUrl(await realpath(file), name) };
  }

  /** The file an attachment was kept in by an earlier fetch. */
  private async kept(name: string): Promise<Kept | null> {
    const names = await readdir(this.options.folder).catch(() => []);
    const found = names.find((entry) => entry.startsWith(`${name}.`));
    const kind = found ? KIND_OF.get(path.extname(found).slice(1)) : undefined;
    return found && kind ? { file: path.join(this.options.folder, found), kind } : null;
  }

  private async fetch(projectId: string, url: string, name: string): Promise<Kept> {
    const response = await this.open(projectId, url);
    const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const kept = KEPT_AS[type];
    if (!response.ok || !response.body || !kept || Number(response.headers.get("content-length") ?? 0) > LARGEST) {
      await response.body?.cancel();
      if (!response.ok) throw new Error(response.status === 404 ? "GitHub has no such attachment, or it isn’t yours to see." : `GitHub answered ${response.status}.`);
      throw new Error(kept ? "This attachment is too large to show here." : "This attachment isn’t a picture or a video.");
    }
    await mkdir(this.options.folder, { recursive: true });
    const file = path.join(this.options.folder, `${name}.${kept.extension}`);
    const partial = path.join(this.options.folder, `${randomUUID()}.part`);
    try {
      await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), capped(LARGEST), createWriteStream(partial));
      await rename(partial, file);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    void this.prune(file);
    return { file, kind: kept.kind };
  }

  /**
   * The attachment's bytes. github.com answers with a redirect to where they are; the token goes to github.com alone
   * and never to where it points.
   */
  private async open(projectId: string, url: string): Promise<Response> {
    const fetch = this.options.fetch ?? globalThis.fetch;
    let at = new URL(url);
    for (let hop = 0; ; hop++) {
      const token = at.hostname === "github.com" ? await this.token(projectId) : null;
      const response = await fetch(at, { redirect: "manual", headers: token ? { Authorization: `token ${token}` } : {} });
      const next = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
      if (!next) return response;
      await response.body?.cancel();
      at = new URL(next, at);
      if (at.protocol !== "https:" || hop === MOST_REDIRECTS) throw new Error("GitHub sent this attachment somewhere it can’t be read from.");
    }
  }

  /** One read of gh's token serves a page of attachments. */
  private token(projectId: string): Promise<string | null> {
    const held = this.tokens.get(projectId);
    if (held && Date.now() - held.at < TOKEN_KEPT_MS) return held.token;
    const token = this.options.token(projectId).catch(() => null);
    this.tokens.set(projectId, { at: Date.now(), token });
    return token;
  }

  /** Lets the oldest files go once the folder is over its size, never the one just kept. */
  private async prune(latest: string): Promise<void> {
    const names = await readdir(this.options.folder).catch(() => []);
    const files = (
      await Promise.all(
        names.map(async (entry) => {
          const file = path.join(this.options.folder, entry);
          const info = await stat(file).catch(() => null);
          return info?.isFile() ? { file, size: info.size, at: info.mtimeMs } : null;
        }),
      )
    ).filter((entry) => entry !== null);
    let total = files.reduce((sum, entry) => sum + entry.size, 0);
    for (const entry of files.sort((a, b) => a.at - b.at)) {
      if (total <= KEPT_BYTES) return;
      if (entry.file === latest) continue;
      await rm(entry.file, { force: true });
      total -= entry.size;
    }
  }
}

/** The media service as the app runs it: files under the data folder, the token gh holds, URLs the file viewer serves. */
export function pullRequestMedia(
  dataDir: string,
  pullRequests: { token(projectId: string): Promise<string | null> },
  files: { viewerUrl(absolutePath: string, version: string): SignedFileUrl },
): PullRequestMediaService {
  return new PullRequestMediaService({
    folder: path.join(dataDir, "pull-media"),
    token: (projectId) => pullRequests.token(projectId),
    viewerUrl: (file, version) => files.viewerUrl(file, version),
  });
}

/** Passes bytes through until there are more than `limit` of them. */
function capped(limit: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      seen += chunk.length;
      done(seen > limit ? new Error("This attachment is too large to show here.") : null, chunk);
    },
  });
}
