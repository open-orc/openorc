import type { ThemeRegistration } from "@pierre/diffs";

/**
 * The app's syntax palette: sky for a language's structure (keywords, tags), violet for what code names (functions,
 * types, attributes) and yellow for its values (strings, numbers). The editor, every diff and the chat's code blocks
 * read it, so a file looks the same wherever it shows. The last three color a patch's own lines.
 */
export const syntaxColors = {
  light: { comment: "#6e6e6e", structure: "#0b6b8a", name: "#7a3cc9", value: "#8a5a00", inserted: "#22863a", changed: "#e36209", invalid: "#b31d28" },
  dark: { comment: "#808080", structure: "#8ecee4", name: "#b072e6", value: "#eecd55", inserted: "#85e89d", changed: "#ffab70", invalid: "#fdaeb7" },
};

type SyntaxColors = typeof syntaxColors.dark;

/**
 * The palette as a TextMate theme, for the highlighters that read grammar scopes. `ink` is the color of plain code,
 * which also takes back what a wider rule would color: a variable inside a string, a JSON key, a CSS property.
 */
function scopeTheme(type: "light" | "dark", ink: string, ground: string, colors: SyntaxColors): ThemeRegistration & { name: string } {
  return {
    name: `openorc-${type}`,
    type,
    colors: { "editor.foreground": ink, "editor.background": ground },
    tokenColors: [
      { scope: ["comment", "punctuation.definition.comment", "string.comment"], settings: { foreground: colors.comment } },
      { scope: ["keyword", "storage", "storage.type", "entity.name.tag", "support.class.component", "markup.quote", "meta.diff.header"], settings: { foreground: colors.structure } },
      { scope: ["entity", "entity.name", "support.function", "support.class", "support.type"], settings: { foreground: colors.name } },
      {
        scope: ["string", "punctuation.definition.string", "string.regexp", "source.regexp", "constant", "entity.name.constant", "variable.language", "support.constant", "markup.inline.raw"],
        settings: { foreground: colors.value },
      },
      {
        scope: ["variable", "meta.embedded", "storage.modifier.package", "storage.modifier.import", "storage.type.java", "support.type.property-name", "meta.property-name"],
        settings: { foreground: ink },
      },
      { scope: "string.regexp constant.character.escape", settings: { foreground: colors.structure, fontStyle: "bold" } },
      { scope: ["markup.heading", "markup.heading entity.name"], settings: { foreground: colors.structure, fontStyle: "bold" } },
      { scope: ["constant.other.reference.link", "string.other.link"], settings: { foreground: colors.structure, fontStyle: "underline" } },
      { scope: "meta.diff.range", settings: { foreground: colors.name, fontStyle: "bold" } },
      { scope: ["markup.inserted", "punctuation.definition.inserted"], settings: { foreground: colors.inserted } },
      { scope: ["markup.changed", "punctuation.definition.changed"], settings: { foreground: colors.changed } },
      { scope: ["markup.deleted", "punctuation.definition.deleted", "invalid", "message.error"], settings: { foreground: colors.invalid } },
      { scope: "markup.italic", settings: { fontStyle: "italic" } },
      { scope: "markup.bold", settings: { fontStyle: "bold" } },
      { scope: "markup.underline", settings: { fontStyle: "underline" } },
      { scope: "markup.strikethrough", settings: { fontStyle: "strikethrough" } },
    ],
  };
}

/** Plain code and its ground are the default palette's `--ink` and `--bg`; each viewer paints its own ground over the theme's. */
export const syntaxThemes = {
  light: scopeTheme("light", "#0d0d0d", "#ffffff", syntaxColors.light),
  dark: scopeTheme("dark", "#e6e6e6", "#181818", syntaxColors.dark),
};
