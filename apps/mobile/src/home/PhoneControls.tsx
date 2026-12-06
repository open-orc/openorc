import { Pressable, View } from "react-native";
import type { ComponentType, ReactNode } from "react";
import { Home, LayoutGrid, Orclings, People, Search } from "../generated/icons";
import { GlassCapsule } from "../ui/Glass";
import { cn } from "../ui/cn";
import { haptic } from "../ui/haptics";
import type { IconProps } from "../ui/icon";
import { Text } from "../ui/Text";

export type PhoneTab = "home" | "orclings" | "chat" | "more";
export type PhoneSection = PhoneTab | "history" | "search" | "tasks" | "projects";
export type PhoneMiddle = "orclings" | "chat" | null;

export function GlassKey({ label, onPress, children, wide = false }: { label: string; onPress: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className={cn("min-h-touch shrink flex-row items-center justify-center gap-2 rounded-full active:opacity-70", wide ? "px-4" : "w-touch")}
    >
      <GlassCapsule fallback="bg-surface-2" />
      {children}
    </Pressable>
  );
}

const tabs: Record<PhoneTab, { label: string; glyph: ComponentType<IconProps> }> = {
  home: { label: "Home", glyph: Home },
  orclings: { label: "Orclings", glyph: Orclings },
  chat: { label: "Chat", glyph: People },
  more: { label: "More", glyph: LayoutGrid },
};

export function HistoryDestinations({ middle, onSelect }: { middle: PhoneMiddle; onSelect: (tab: PhoneTab) => void }) {
  const shown: PhoneTab[] = middle ? ["home", middle, "more"] : ["home", "more"];
  return (
    <View className="mx-5 mb-4 gap-0.5">
      {shown.map((tab) => {
        const { label, glyph: Glyph } = tabs[tab];
        return (
          <Pressable key={tab} accessibilityRole="button" onPress={() => onSelect(tab)} className="min-h-touch flex-row items-center gap-3 rounded-xl px-2 active:bg-surface-2">
            <Glyph size={20} />
            <Text className="text-lg">{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function PhoneTabs({ middle, selected, onSelect, unread = 0 }: { middle: PhoneMiddle; selected: PhoneTab; onSelect: (tab: PhoneTab) => void; unread?: number }) {
  const shown: PhoneTab[] = middle ? ["home", middle, "more"] : ["home", "more"];
  return (
    <View accessibilityRole="tablist" className="flex-row items-center justify-center gap-4 py-1">
      {shown.map((tab) => {
        const { label, glyph: Glyph } = tabs[tab];
        const marked = tab === "orclings" && unread > 0;
        return (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityLabel={marked ? `${label}, ${unread} need you` : label}
            accessibilityState={{ selected: tab === selected }}
            onPress={() => {
              if (tab !== selected) haptic.select();
              onSelect(tab);
            }}
            className={cn("h-touch w-[62px] items-center justify-center rounded-full active:bg-surface-2", tab === selected && "bg-surface-3")}
          >
            <View>
              <Glyph size={22} className={tab === selected ? "text-ink" : "text-ink-3"} />
              {marked ? <View className="absolute -right-1 -top-0.5 size-1.5 rounded-full bg-attention" /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function PhoneSearchKey({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Search threads"
      onPress={onPress}
      className="mx-6 mb-1.5 min-h-[46px] flex-row items-center justify-center rounded-full active:opacity-70"
    >
      <GlassCapsule fallback="bg-surface-2" />
      <View className="absolute left-4">
        <Search size={19} className="text-ink-3" />
      </View>
      <Text className="text-lg text-ink-3">Search threads</Text>
    </Pressable>
  );
}
