/*
 * The home page marks the header's link of the part of the page in front, and the mark moves on as the page does
 * (global.css). The part in front is the one lying across a line a little above the middle of the screen.
 */
const nav = document.querySelector(".site-header .nav");
const places = [
  { link: nav?.querySelector('a[href="#workflow"]'), parts: ".watch" },
  { link: nav?.querySelector('a[href="#your-tools"]'), parts: ".agents-section, .setup-section" },
  { link: nav?.querySelector(".nav-changelog"), parts: ".releases-section" },
];
const across = new Set<Element>();
const reading = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) across.add(entry.target);
      else across.delete(entry.target);
    }
    for (const { link, parts } of places)
      link?.toggleAttribute(
        "data-front",
        [...across].some((section) => section.matches(parts)),
      );
  },
  { rootMargin: "-38% 0px -62% 0px" },
);
for (const { parts } of places) for (const section of document.querySelectorAll(parts)) reading.observe(section);
