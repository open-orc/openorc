import { isPullRequestMediaUrl } from "@openorc/protocol";

type TextNode = { type?: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: TextNode[] };

/** The address a link shows as its own words, when it is one of GitHub's attachments: how a film is written on GitHub. */
function bareAttachment(node: TextNode): string | null {
  const href = node.tagName === "a" ? node.properties?.["href"] : null;
  const [only, ...rest] = node.children ?? [];
  return typeof href === "string" && rest.length === 0 && only?.type === "text" && only.value === href && isPullRequestMediaUrl(href) ? href : null;
}

function showAttachments(node: TextNode, linked: boolean): void {
  for (const child of node.children ?? []) {
    const src = bareAttachment(child);
    if (src) {
      child.tagName = "img";
      child.properties = { src, alt: "" };
      child.children = [];
    } else if (child.tagName === "img") {
      if (linked) child.properties = { ...child.properties, dataLinked: "" };
    } else {
      showAttachments(child, linked || child.tagName === "a");
    }
  }
}

/**
 * GitHub shows an attachment's bare address as the picture or the film itself. This step makes each one a picture
 * node, which the page then draws as what it turns out to be. A picture inside a link is marked `data-linked`, so the
 * page never draws it as a link of its own.
 */
export const attachmentLinks = () => (tree: TextNode) => showAttachments(tree, false);
