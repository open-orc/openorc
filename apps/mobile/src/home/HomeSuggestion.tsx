import { NEEDS_YOU_PAGE } from "@openorc/client";
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { useRpc } from "../client";
import { ChevronRight, History, ShieldQuestion } from "../generated/icons";
import { Text } from "../ui/Text";
import { hiddenIn, useHomeFilter } from "./filter";
import { homeSuggestion } from "./home-suggestion";
import { useListScope } from "./use-home-items";

export function HomeSuggestion({ onHistory }: { onHistory: () => void }) {
  const { scope, key } = useListScope();
  const hidden = hiddenIn(useHomeFilter(), key);
  const listed = { ...scope.asks, filter: "active" as const, orderBy: "activity" as const, excludeSubagents: true };
  const waiting = useRpc("threads.list", { ...listed, ...("spaceId" in scope.asks && { ownership: "everyone" as const }), needsYou: true, limit: NEEDS_YOU_PAGE }, { refetchInterval: 60_000 });
  const recent = useRpc("threads.list", { ...listed, ...("spaceId" in scope.asks && { ownership: "mine" as const }), limit: 12 });
  const inbox = useRpc("inbox.list", {}, { enabled: Boolean(waiting.data?.some((thread) => thread.activity === "waiting")) });
  const visible = ({ projectId }: { projectId: string }) => scope.names.has(projectId) && !hidden.includes(scope.groupOf.get(projectId) ?? projectId);
  const card = homeSuggestion((waiting.data ?? []).filter(visible), (recent.data ?? []).filter(visible), inbox.data?.items ?? [], Date.now());
  if (!card) return null;
  const { thread, label, detail } = card;
  const Glyph = card.waiting ? ShieldQuestion : History;
  const title = detail?.trim() || thread.title;
  const subtitle = [scope.names.get(thread.projectId), label].filter(Boolean).join(" · ");
  return (
    <View className="mt-5 gap-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, subtitle].filter(Boolean).join(", ")}
        onPress={() => router.push({ pathname: "/thread/[id]", params: { id: thread.id } })}
        className="min-h-[60px] flex-row items-center gap-3 rounded-[22px] bg-surface-2 px-3.5 py-2.5 active:bg-surface-3"
      >
        <View className="size-[34px] items-center justify-center rounded-[11px] bg-surface-3">
          <Glyph size={19} className={card.waiting ? "text-warn" : "text-ink-3"} />
        </View>
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-lg">
            {title}
          </Text>
          <Text numberOfLines={1} className="text-sm text-ink-3">
            {subtitle}
          </Text>
        </View>
        <ChevronRight size={14} className="text-ink-4" />
      </Pressable>
      {card.waiting > 1 ? (
        <Pressable accessibilityRole="button" onPress={onHistory} className="min-h-touch justify-center self-center px-3">
          <Text className="text-sm text-ink-3">{card.waiting - 1} more waiting</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
