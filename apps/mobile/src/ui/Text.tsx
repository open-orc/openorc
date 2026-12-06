import type { ComponentProps } from "react";
import { Text as NativeText, TextInput as NativeTextInput, type TextProps } from "react-native";
import { fonts } from "../generated/tokens";
import { useSplit } from "../split-context";
import { cn } from "./cn";

/** How far interface text grows with the reader's text size, so rows, pills and bars keep their shape. */
export const CHROME_SCALE = 1.4;

const compact = { className: "font-native", bold: { fontFamily: "System", fontWeight: "bold" } } as const;
const wide = { className: "font-sans", bold: { fontFamily: fonts.bold } } as const;

export function useTypeface() {
  return useSplit() ? wide : compact;
}

/**
 * Compact windows use the platform face. Interface text has a scale limit while prose grows to the reader’s chosen size.
 */
export function Text({ className, prose = false, ...props }: TextProps & { prose?: boolean }) {
  const face = useTypeface();
  return <NativeText maxFontSizeMultiplier={prose ? 0 : CHROME_SCALE} className={cn(face.className, "text-base text-ink", className)} {...props} />;
}

export function TextInput({ className, ...props }: ComponentProps<typeof NativeTextInput>) {
  const face = useTypeface();
  return <NativeTextInput className={cn(face.className, className)} {...props} />;
}
