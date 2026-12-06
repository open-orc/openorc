import type { OrclingChatSummary } from "@openorc/protocol";
import { router, Stack } from "expo-router";
import { useSplit } from "../split-context";
import { PanelLeft } from "../generated/icons";
import { Pressable } from "react-native";
import { Text } from "../ui/Text";
import { OrclingFace } from "./OrclingFace";

/** The Orcling's face and name, sized to sit in the bar's glass beside the back button as one pill. */
function Pill({ chat, onPress }: { chat: OrclingChatSummary; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={chat.name}
      accessibilityHint={`Opens ${chat.name}`}
      onPress={onPress}
      hitSlop={4}
      className="h-11 flex-row items-center gap-2 pl-1 pr-3.5 active:opacity-60"
    >
      <OrclingFace look={chat.look} size={30} />
      <Text numberOfLines={1} className="max-w-48 text-lg">
        {chat.name}
      </Text>
    </Pressable>
  );
}

/**
 * The face and name open the companion’s profile. Compact windows center them and lead back to history.
 */
export function OrclingHeader({ chat }: { chat: OrclingChatSummary }) {
  const split = useSplit();
  const open = () => router.push({ pathname: "/orcling", params: { id: chat.id } });
  if (!split)
    return (
      <>
        <Stack.Screen
          options={{
            headerTitle: () => (
              <Pressable accessibilityRole="button" accessibilityLabel={`About ${chat.name}`} onPress={open} className="min-w-touch items-center justify-center">
                <OrclingFace look={chat.look} size={32} />
                <Text numberOfLines={1} className="max-w-36 text-sm">
                  {chat.name}
                </Text>
              </Pressable>
            ),
            headerBackVisible: false,
          }}
        />
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open history"
              onPress={() => router.dismissTo({ pathname: "/", params: { section: "history" } })}
              className="size-touch items-center justify-center"
            >
              <PanelLeft size={20} />
            </Pressable>
          </Stack.Toolbar.View>
        </Stack.Toolbar>
      </>
    );
  return (
    <>
      {/* A custom item on the left replaces the back button unless the bar is told to keep it beside the item. */}
      <Stack.Screen options={{ headerTitle: "", headerBackVisible: true }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View>{<Pill chat={chat} onPress={open} />}</Stack.Toolbar.View>
      </Stack.Toolbar>
    </>
  );
}
