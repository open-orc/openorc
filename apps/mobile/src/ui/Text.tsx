import { Text as NativeText, type TextProps } from "react-native";
import { useSplit } from "../split-context";
import { cn } from "./cn";

/** How far interface text grows with the reader's text size, so rows, pills and bars keep their shape. */
const CHROME_SCALE = 1.4;

/**
 * Compact windows use the platform face. Interface text has a scale limit while prose grows to the reader’s chosen size.
 */
export function Text({ className, prose = false, ...props }: TextProps & { prose?: boolean }) {
  const split = useSplit();
  return <NativeText maxFontSizeMultiplier={prose ? 0 : CHROME_SCALE} className={cn(split ? "font-sans" : "font-native", "text-base text-ink", className)} {...props} />;
}
