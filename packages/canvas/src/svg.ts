const idAttribute = /(\s)id\s*=\s*(["'])(.*?)\2/g;
/** url(#id), bare or quoted, with quotes written as entities too, as attributes often hold them. */
const urlReference = /url\(\s*((?:["']|&quot;)?)#([^"'&)\s]+)\1\s*\)/g;
const hrefReference = /(\s(?:xlink:)?href\s*=\s*)(["'])#(.*?)\2/g;
const idListReference = /(\saria-(?:labelledby|describedby)\s*=\s*)(["'])(.*?)\2/g;
/** The suffix a layer id leaves on an id it scoped. */
const scopeSuffix = /-[0-9A-Za-z]{16}$/;

/**
 * SVG markup whose ids, and the references to them, end in a layer's id. Ids are global to a page, so copies of one SVG
 * that share a mask or gradient id all draw from the first copy, and break when it is hidden. An id scoped before is
 * scoped again rather than growing.
 */
export function scopeSvgIds(markup: string, nodeId: string): string {
  const ids = new Set([...markup.matchAll(idAttribute)].map((match) => match[3]!));
  if (!ids.size) return markup;
  const scoped = (id: string) => (ids.has(id) ? `${id.replace(scopeSuffix, "")}-${nodeId}` : id);
  return markup
    .replace(idAttribute, (_, space: string, quote: string, id: string) => `${space}id=${quote}${scoped(id)}${quote}`)
    .replace(urlReference, (_, quote: string, id: string) => `url(${quote}#${scoped(id)}${quote})`)
    .replace(hrefReference, (_, start: string, quote: string, id: string) => `${start}${quote}#${scoped(id)}${quote}`)
    .replace(idListReference, (_, start: string, quote: string, list: string) => `${start}${quote}${list.replace(/\S+/g, scoped)}${quote}`);
}
