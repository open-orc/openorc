import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { Keyboard, Pressable, ScrollView, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronDown } from "../generated/icons";
import type { ProjectChoice } from "../projects";
import { Text } from "../ui/Text";
import { NewThreadPainting } from "./NewThreadPainting";
import { useColors } from "../ui/mode";
import { projectReach, useMacReach } from "./project-reach";
import { cn } from "../ui/cn";

export interface HomeStart {
  onEditing: (editing: boolean) => void;
  suggestion: ReactNode;
}

export function PhoneStart({
  composerId,
  project,
  disabled,
  editing,
  painted,
  home,
  composer,
}: {
  composerId: string;
  project: ProjectChoice;
  disabled: boolean;
  editing: boolean;
  painted: boolean;
  home?: HomeStart;
  composer: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const keyboard = useReanimatedKeyboardAnimation();
  const colors = useColors();
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const halo = painted ? { textShadowColor: colors.bg, textShadowRadius: 12, textShadowOffset: { width: 0, height: 1 } } : undefined;
  const away = projectReach(project, useMacReach());
  const rest = home ? 0 : insets.bottom;
  const floor = useAnimatedStyle(() => ({ paddingBottom: Math.max(-keyboard.height.value, rest) }));
  return (
    <View className="flex-1 bg-bg" onLayout={painted ? ({ nativeEvent }) => setRoom(nativeEvent.layout) : undefined}>
      {painted && room ? <NewThreadPainting card={room} /> : null}
      <Animated.View style={floor} className="flex-1">
        <ScrollView keyboardShouldPersistTaps="handled" alwaysBounceVertical={false} contentContainerClassName="grow justify-center px-6 py-3">
          <Text accessibilityRole="header" style={halo} className="text-center text-[19px] leading-[25px]">
            What should we work on?
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[`Project, ${project.name}`, away].filter(Boolean).join(", ")}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => {
              Keyboard.dismiss();
              router.push({ pathname: "/project", params: { composerId } });
            }}
            hitSlop={{ top: 6, bottom: 6 }}
            className="min-h-8 max-w-full flex-row items-center justify-center gap-1.5 self-center px-2 active:opacity-60"
          >
            <Text numberOfLines={2} style={halo} className="shrink text-center text-[17px] leading-[22px] text-ink-3">
              in {project.name}
            </Text>
            <ChevronDown size={13} className="text-ink-3" />
          </Pressable>
          {editing ? null : home?.suggestion}
        </ScrollView>
        <View className={cn("pb-2", editing ? "px-3" : "px-6")}>{composer}</View>
      </Animated.View>
    </View>
  );
}
