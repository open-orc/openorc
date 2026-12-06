import { mkdtemp, readdir, readFile, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SignedFileUrl } from "@openorc/protocol";
import { PullRequestMediaService } from "./pull-request-media.js";

const ATTACHMENT = "https://github.com/user-attachments/assets/39560b5b-9e00-40c6-b053-605c3ef2d242";
const STORED = "https://objects.example.com/39560b5b?signature=1";

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

async function media(answers: Record<string, () => Response>) {
  const folder = await mkdtemp(path.join(tmpdir(), "pull-media-"));
  folders.push(folder);
  const asked: { url: string; authorization: string | null }[] = [];
  const fetch = vi.fn(async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    const url = String(input);
    asked.push({ url, authorization: new Headers(init?.headers).get("authorization") });
    return answers[url]?.() ?? new Response(null, { status: 404 });
  });
  const token = vi.fn(async () => "gho_secret");
  const service = new PullRequestMediaService({ folder, token, fetch, viewerUrl: (file, version) => `viewer:${path.basename(file)}?v=${version}` as SignedFileUrl });
  return { service, folder, asked, token };
}

const redirect = () => new Response(null, { status: 302, headers: { location: STORED } });
const png = () => new Response("png bytes", { headers: { "content-type": "image/png" } });

describe("PullRequestMediaService", () => {
  it("fetches an attachment once, with the token for github.com alone, and keeps it as a file", async () => {
    const { service, folder, asked, token } = await media({ [ATTACHMENT]: redirect, [STORED]: png });
    const first = await service.get({ projectId: "p", url: ATTACHMENT });
    const again = await service.get({ projectId: "p", url: ATTACHMENT });
    expect(first.kind).toBe("image");
    expect(first.url).toMatch(/^viewer:[0-9a-f]{32}\.png\?v=/);
    expect(again).toEqual(first);
    expect(asked).toEqual([
      { url: ATTACHMENT, authorization: "token gho_secret" },
      { url: STORED, authorization: null },
    ]);
    expect(token).toHaveBeenCalledTimes(1);
    const [kept] = await readdir(folder);
    expect(await readFile(path.join(folder, kept!), "utf8")).toBe("png bytes");
  });

  it("names a kept file by its real path, the one the file viewer serves, when the folder is behind a link", async () => {
    const real = await mkdtemp(path.join(tmpdir(), "pull-media-"));
    const linked = `${real}-linked`;
    folders.push(real, linked);
    await symlink(real, linked);
    const service = new PullRequestMediaService({ folder: linked, token: async () => "gho_secret", fetch: async () => png(), viewerUrl: (file) => file as SignedFileUrl });
    const fetched = await service.get({ projectId: "p", url: ATTACHMENT });
    const kept = await service.get({ projectId: "p", url: ATTACHMENT });
    expect(path.dirname(fetched.url)).toBe(await realpath(real));
    expect(kept).toEqual(fetched);
  });

  it("says a film is a video", async () => {
    const { service } = await media({ [ATTACHMENT]: () => new Response("film", { headers: { "content-type": "video/mp4" } }) });
    expect(await service.get({ projectId: "p", url: ATTACHMENT })).toMatchObject({ kind: "video" });
  });

  it("never asks an address that isn't GitHub's", async () => {
    const { service, asked } = await media({});
    const elsewhere = [
      "https://example.com/pixel.png",
      "http://127.0.0.1:8080/secret.png",
      "https://github.com/acme/app/settings",
      "https://github.com/user-attachments/assets/../../settings/tokens",
      "https://github.com@example.com/user-attachments/assets/1",
      "https://example.com/.githubusercontent.com/1.png",
    ];
    for (const url of elsewhere) {
      await expect(service.get({ projectId: "p", url })).rejects.toThrow("Only pictures and videos on GitHub");
    }
    expect(asked).toEqual([]);
  });

  it("keeps nothing that isn't a picture or a video, or that GitHub refuses", async () => {
    const { service, folder } = await media({ [ATTACHMENT]: () => new Response("<html>", { headers: { "content-type": "text/html" } }) });
    await expect(service.get({ projectId: "p", url: ATTACHMENT })).rejects.toThrow("isn’t a picture or a video");
    await expect(service.get({ projectId: "p", url: `${ATTACHMENT}0` })).rejects.toThrow("no such attachment");
    expect(await readdir(folder)).toEqual([]);
  });
});
