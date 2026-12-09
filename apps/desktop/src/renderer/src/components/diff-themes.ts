import { registerCustomTheme } from "@pierre/diffs";
import { syntaxThemes } from "../lib/syntax-colors";

for (const theme of Object.values(syntaxThemes)) registerCustomTheme(theme.name, async () => theme);

/** The app's syntax themes as every diff viewer and its highlighter name them, one for each mode. */
export const diffThemes = { light: syntaxThemes.light.name, dark: syntaxThemes.dark.name };
