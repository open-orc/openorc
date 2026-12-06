import { useMemo } from "react";
import { defaultRehypePlugins, type Components, type StreamdownProps } from "streamdown";
import { isPullRequestMediaUrl } from "@openorc/protocol";
import { RichText } from "./RichText";
import { useThreadMedia } from "./ThreadImages";
import { useRpc } from "../lib/client";
import { attachmentLinks } from "../lib/pull-request-text";

const steps: NonNullable<StreamdownProps["rehypePlugins"]> = [...Object.values(defaultRehypePlugins), attachmentLinks];

/**
 * A picture or a film from a pull request's text. One on GitHub is fetched by the core and shown in place: a standalone
 * picture opens in the image viewer, a film plays where it stands. One from anywhere else is never loaded, since its address
 * could watch who opens it: it is a link to itself under its own words, or, inside a link, that link's words.
 */
function PullMedia({ projectId, src, alt, linked }: { projectId: string; src: string; alt: string; linked: boolean }) {
  const onGitHub = isPullRequestMediaUrl(src);
  const media = useRpc("pulls.media", { projectId, url: src }, { enabled: onGitHub, staleTime: Infinity, retry: false });
  const { openImage } = useThreadMedia();
  if (!onGitHub || media.error) {
    const words = alt || (onGitHub ? "Attachment" : "Image");
    if (linked) return <span data-tip={media.error?.message}>{words}</span>;
    return (
      <a href={src} target="_blank" rel="noreferrer" data-tip={media.error?.message}>
        {words}
      </a>
    );
  }
  if (!media.data) return <span className="pull-media-loading" role="img" aria-label={alt || "Loading attachment"} />;
  if (media.data.kind === "video") return <video className="pull-media" controls preload="metadata" src={media.data.url} aria-label={alt || "Video"} />;
  const { url } = media.data;
  const label = alt || "Image";
  const image = <img className="pull-media" src={url} alt={label} loading="lazy" />;
  if (linked) return image;
  return (
    <button type="button" className="pull-media-open" aria-label={`View image: ${label}`} onClick={() => openImage({ src: url, label, path: null })}>
      {image}
    </button>
  );
}

/** What someone wrote on a pull request, set as a reply is, with GitHub's pictures and films shown in place. */
export function PullRequestText({ projectId, children }: { projectId: string; children: string }) {
  const components = useMemo<Components>(
    () => ({
      img: (props) => (
        <PullMedia
          key={String(props.src)}
          projectId={projectId}
          src={typeof props.src === "string" ? props.src : ""}
          alt={typeof props.alt === "string" ? props.alt : ""}
          linked={"data-linked" in props}
        />
      ),
    }),
    [projectId],
  );
  return (
    <div className="pull-text text-prose text-ink prose-chat">
      <RichText components={components} rehypePlugins={steps}>
        {children}
      </RichText>
    </div>
  );
}
