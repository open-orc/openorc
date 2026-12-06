import { Capsule, Host, RoundedRectangle } from "@expo/ui/swift-ui";
import { foregroundStyle, glassEffect } from "@expo/ui/swift-ui/modifiers";
import { Platform, View } from "react-native";
import { colors as defaults } from "../generated/tokens";
import { cn } from "./cn";
import { useColors, useMode, type Mode, type Palette } from "./mode";

/** A palette color at an opacity, as `#rrggbbaa`. */
const withAlpha = (hex: string, alpha: number) =>
  `${hex.slice(0, 7)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;

/** iOS draws Liquid Glass from iOS 26. */
export const liquidGlass = Platform.OS === "ios" && Number.parseInt(String(Platform.Version), 10) >= 26;

/**
 * A Liquid Glass capsule filling its parent, behind the parent's own content, refracting what scrolls under it as iOS's
 * own bars do; the `clear` variant lets more through, as a lens over content. Without Liquid Glass, `fallback`'s fill
 * stands in.
 */
export function GlassCapsule({ fallback, variant = "regular" }: { fallback: string; variant?: "regular" | "clear" }) {
  const mode = useMode();
  return (
    <View pointerEvents="none" className={cn("absolute inset-0 overflow-hidden rounded-full", !liquidGlass && fallback)}>
      {liquidGlass ? (
        <Host style={{ flex: 1 }} colorScheme={mode}>
          <Capsule modifiers={[foregroundStyle("transparent"), glassEffect({ glass: { variant }, shape: "capsule" })]} />
        </Host>
      ) : null}
    </View>
  );
}

type Tint = "painting" | "writing";

function paneTint(tint: Tint | undefined, colors: Palette, mode: Mode) {
  if (tint === "painting") return mode === "dark" ? withAlpha(colors.bg, 0.72) : withAlpha(colors.surface, 0.78);
  // Leave the system glass neutral until a custom writing-area color needs to come through.
  if (tint === "writing" && colors["composer-input"] !== defaults[mode]["composer-input"]) return withAlpha(colors["composer-input"], 0.6);
  return undefined;
}

/** Native glass with the parent's corner radius. Older iOS versions draw the system's frosted material. */
export function GlassPane({ radius, tint }: { radius: number; tint?: Tint }) {
  const mode = useMode();
  const colors = useColors();
  const color = paneTint(tint, colors, mode);
  return (
    <View pointerEvents="none" className="absolute inset-0">
      <Host style={{ flex: 1 }} colorScheme={mode}>
        <RoundedRectangle
          cornerRadius={radius}
          modifiers={
            liquidGlass
              ? [foregroundStyle("transparent"), glassEffect({ glass: { variant: "regular", ...(color && { tint: color }) }, shape: "roundedRectangle", cornerRadius: radius })]
              : [foregroundStyle({ type: "material", material: "regular" })]
          }
        />
      </Host>
      {!liquidGlass && color ? <View className="absolute inset-0" style={{ borderRadius: radius, backgroundColor: color }} /> : null}
    </View>
  );
}
