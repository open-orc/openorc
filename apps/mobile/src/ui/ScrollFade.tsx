import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useColors } from "./mode";

/** Points over which content fades into the ground at a pinned edge. */
export const FADE = 16;

/** The transcript fades out over the first 32 pt of a pinned footer and stays behind its controls. */
export function FootFade({ height }: { height?: number }) {
  const ground = useColors().bg;
  return (
    <View pointerEvents="none" className="absolute inset-x-0 bottom-0" style={height === undefined ? StyleSheet.absoluteFill : { height }}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="foot-fade" gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={0} y2={FADE * 2}>
            <Stop offset={0} stopColor={ground} stopOpacity={0} />
            <Stop offset={1} stopColor={ground} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#foot-fade)" />
      </Svg>
    </View>
  );
}
