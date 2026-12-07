/*
 * Lamps (styles/lamps.css): the lights of a sheet of glass. A sheet's lamps are read from what it shows now, so a lamp
 * keeps its place over its label at every width, and moves when the sheet brings another label in front.
 */

/** A label a sheet lights. */
export interface Lit {
  /** The words the lamp lies over. */
  label: Element;
  /** The strip that scrolls the label sideways, if one does. A lamp marks a label that is wholly on show. */
  strip?: Element | null;
  /** What keeps the lamp, where one lamp moves between labels: a row of tabs keeps one, over the tab in front. */
  holder?: Element;
  /** The full lamp of a thread in front, or the small one of a card. */
  strength: "full" | "pilot";
  /** The lamp breathes while its thread works. */
  working: boolean;
}

const piece = (name: string) => {
  const element = document.createElement("span");
  element.className = name;
  return element;
};

const words = document.createRange();
/** A label's words, from the first of its parts on show to the last. A part a scene has put away has no place. */
function extent(label: Element) {
  const parts = [...label.children].filter((part) => part.getClientRects().length);
  if (!parts.length) words.selectNodeContents(label);
  return {
    left: (parts[0] ?? words).getBoundingClientRect().left,
    right: (parts.at(-1) ?? words).getBoundingClientRect().right,
  };
}

/**
 * Gives a sheet its lamps, and returns the function that reads them again. `lit` lists what the sheet lights now. The
 * sheet and its set keep one box, so a lamp's place is a share of that box's width.
 */
export function lightLamps(sheet: HTMLElement, lit: () => Lit[]): () => void {
  const set = sheet.parentElement!;
  const rooms = [set.querySelector(":scope > .lamp-air")!, sheet.querySelector(":scope > .lamp-glass")!];
  const lamps = new Map<Element, HTMLElement[]>();
  const lampOf = ({ label, holder = label }: Lit) => {
    const kept = lamps.get(holder);
    if (kept) return kept;
    const lamp = rooms.map((room) => {
      const part = room.appendChild(piece("lamp"));
      part.append(piece("lamp-pilot"), piece("lamp-full"));
      return part;
    });
    lamps.set(holder, lamp);
    return lamp;
  };
  const read = () => {
    const frame = set.getBoundingClientRect();
    if (!frame.width) return;
    const on = new Set<HTMLElement[]>();
    lit().forEach((each, index) => {
      const { left, right } = extent(each.label);
      const strip = each.strip?.getBoundingClientRect() ?? frame;
      if (right - left < 1 || left < Math.max(frame.left, strip.left) - 0.5 || right > Math.min(frame.right, strip.right) + 0.5) return;
      const lamp = lampOf(each);
      on.add(lamp);
      for (const part of lamp) {
        part.style.setProperty("--lamp-x", `${((((left + right) / 2 - frame.left) / frame.width) * 100).toFixed(3)}%`);
        part.style.setProperty("--lamp-length", `${(right - left).toFixed(2)}px`);
        part.style.setProperty("--lamp-index", String(index));
        part.dataset.strength = each.strength;
        part.toggleAttribute("data-working", each.working);
      }
    });
    for (const lamp of lamps.values()) if (!on.has(lamp)) for (const part of lamp) part.dataset.strength = "none";
  };
  new ResizeObserver(read).observe(set);
  void document.fonts.ready.then(read);
  read();

  // Lamps are lit once their sheet has been seen in the dark, and rest while it is out of sight or the room is light.
  let seen = false;
  const switchLamps = () => set.toggleAttribute("data-lit", seen && document.documentElement.dataset.theme === "dark");
  new IntersectionObserver(
    ([entry]) => {
      seen ||= entry.isIntersecting;
      set.toggleAttribute("data-inview", entry.isIntersecting);
      switchLamps();
    },
    { rootMargin: "0px 0px -12% 0px" },
  ).observe(set);
  new MutationObserver(switchLamps).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return read;
}
