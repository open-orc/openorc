/*
 * What a picture of the app does in a window narrower than its work (home.css): a strip that scrolls sideways fades the
 * ends with more beyond them, a thread cut at its top edge fades there, and a row of threads follows the scene.
 */

/** Says which ends of a strip that scrolls sideways have more beyond them, in data-more, so those ends can fade. */
export function markEnds(strip: HTMLElement, moved?: () => void) {
  const read = () => {
    const more = [strip.scrollLeft > 1 && "start", strip.scrollLeft < strip.scrollWidth - strip.clientWidth - 1 && "end"].filter(Boolean).join(" ");
    if (strip.dataset.more !== more) strip.dataset.more = more;
    moved?.();
  };
  strip.addEventListener("scroll", read, { passive: true });
  new ResizeObserver(read).observe(strip);
}

/** Says when more of a thread lies above its top edge, in data-above, so that edge can fade where a line may be cut. */
export function markAbove(picture: HTMLElement) {
  for (const thread of picture.querySelectorAll<HTMLElement>(".hs-transcript")) {
    const lines = thread.firstElementChild as HTMLElement | null;
    if (!lines) continue;
    const watch = new ResizeObserver(() => thread.toggleAttribute("data-above", lines.offsetHeight > thread.clientHeight + 1));
    watch.observe(thread);
    watch.observe(lines);
  }
}

/**
 * On a narrow screen a scene's threads keep their width and their row scrolls sideways, as the app's does. The view
 * follows each message to the thread it reaches, the way the app brings the thread in front into view, and goes back to
 * the first thread when the scene starts over. Once the reader moves the row, it is theirs until then. A replay goes
 * back by itself; the function returned goes back for a scene started over another way.
 */
export function followThreads(scene: HTMLElement, moved: () => void) {
  const row = scene.querySelector<HTMLElement>(".hs-panes[data-split]");
  if (!row) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let glide = 0;
  let held = false;
  // Where the view last put the row. The row is the reader's once it stands anywhere else.
  let put = row.scrollLeft;
  const place = (left: number) => {
    row.scrollLeft = left;
    put = row.scrollLeft;
  };
  markEnds(row, () => {
    if (row.clientWidth && Math.abs(row.scrollLeft - put) > 1) {
      cancelAnimationFrame(glide);
      held = true;
    }
    moved();
  });
  // The shortest move that brings a thread wholly into view.
  const bring = (pane: Element) => {
    cancelAnimationFrame(glide);
    const view = row.getBoundingClientRect();
    const box = pane.getBoundingClientRect();
    const from = row.scrollLeft;
    put = from;
    const by = box.left < view.left ? box.left - view.left : Math.max(0, box.right - view.right);
    if (!by) return;
    if (still.matches) return void place(from + by);
    const began = performance.now();
    const step = (now: number) => {
      const part = Math.min(1, (now - began) / 700);
      place(from + by * (part < 0.5 ? 4 * part ** 3 : 1 - (-2 * part + 2) ** 3 / 2));
      if (part < 1) glide = requestAnimationFrame(step);
    };
    glide = requestAnimationFrame(step);
  };
  for (const flight of scene.querySelectorAll<HTMLElement>(".hs-flight")) {
    const pane = scene.querySelector(`[data-anchor="${flight.dataset.to}"]`)?.closest(".hs-pane");
    if (pane) new MutationObserver(() => flight.hidden || held || bring(pane)).observe(flight, { attributes: true, attributeFilter: ["hidden"] });
  }
  const first = () => {
    held = false;
    bring(row.querySelector(`[data-pane="${scene.dataset.view}"]`) ?? row.firstElementChild!);
  };
  new MutationObserver(() => scene.hasAttribute("data-fading") && first()).observe(scene, { attributes: true, attributeFilter: ["data-fading"] });
  return first;
}
