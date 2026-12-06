import { router } from "expo-router";
import { useState, type ComponentType } from "react";
import { Keyboard, Pressable, ScrollView, TextInput, View } from "react-native";
import { useRpc } from "../client";
import { Check, Folder, FolderPlus, Laptop, ListChecks, People, Search } from "../generated/icons";
import { rememberedProject } from "../new-thread/drafts";
import { projectListStatus, useProjectChoices } from "../new-thread/NewThreadScreen";
import { projectIcon } from "../new-thread/project-icon";
import { useProjectAdding } from "../spaces/add-projects";
import type { IconProps } from "../ui/icon";
import { Text } from "../ui/Text";
import { hiddenIn, ownershipIn, useHomeFilter } from "./filter";
import { useListScope } from "./use-home-items";

export function PhoneMore({ projects, tasks, spaces }: { projects: () => void; tasks?: () => void; spaces: boolean }) {
  const tiles: { name: string; icon: ComponentType<IconProps>; color: string; open: () => void }[] = [
    { name: "Projects", icon: Folder, color: "text-content-ink", open: projects },
    ...(tasks ? [{ name: "Tasks", icon: ListChecks, color: "text-ok", open: tasks }] : []),
    ...(spaces ? [{ name: "Spaces", icon: People, color: "text-navigation-ink", open: () => router.push("/space") }] : []),
    { name: "Connection", icon: Laptop, color: "text-warn", open: () => router.push("/connection") },
  ];
  return (
    <ScrollView contentContainerClassName="px-5 pb-3 pt-4">
      <View className="flex-row flex-wrap justify-between gap-y-3">
        {tiles.map(({ name, icon: Icon, color, open }) => (
          <Pressable
            key={name}
            accessibilityRole="button"
            accessibilityLabel={name}
            onPress={open}
            className="min-h-[112px] w-[48.5%] items-start justify-between gap-4 rounded-[23px] bg-surface-2 p-[18px] active:bg-surface-3"
          >
            <Text className="text-[17px] leading-[22px]">{name}</Text>
            <Icon size={25} className={color} />
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

function SearchField({ value, change, label, focus = false }: { value: string; change: (value: string) => void; label: string; focus?: boolean }) {
  return (
    <View className="min-h-touch flex-row items-center gap-2 rounded-full bg-surface-2 px-3.5">
      <Search size={17} className="text-ink-3" />
      <TextInput
        autoFocus={focus}
        accessibilityLabel={label}
        placeholder={label}
        clearButtonMode="while-editing"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        value={value}
        onChangeText={change}
        className="min-h-touch min-w-0 flex-1 p-0 font-native text-lg text-ink"
        placeholderTextColorClassName="accent-ink-4"
      />
    </View>
  );
}

export function PhoneProjects({ onPick }: { onPick: (id: string) => void }) {
  const { choices, known, failed } = useProjectChoices();
  const current = rememberedProject();
  const addsTo = useProjectAdding();
  const [query, setQuery] = useState("");
  const matches = choices.filter((choice) => choice.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return (
    <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerClassName="gap-1 px-5 py-4">
      <SearchField label="Search projects" value={query} change={setQuery} />
      {addsTo ? (
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/add-projects", params: { spaceId: addsTo } })} className="min-h-touch flex-row items-center gap-3 px-3">
          <FolderPlus size={19} />
          <Text className="text-lg">Add project</Text>
        </Pressable>
      ) : null}
      {matches.map((choice) => {
        const Icon = projectIcon(choice, choice.id === current);
        return (
          <Pressable
            key={choice.id}
            accessibilityRole="button"
            accessibilityLabel={choice.name}
            onPress={() => {
              Keyboard.dismiss();
              onPick(choice.id);
            }}
            className="min-h-touch flex-row items-center gap-3 rounded-xl px-3 active:bg-surface-2"
          >
            <Icon size={18} className="text-ink-3" />
            <Text className="flex-1 text-lg">{choice.name}</Text>
            {choice.id === current ? <Check size={16} /> : null}
          </Pressable>
        );
      })}
      {!matches.length ? <Text className="py-4 text-center text-md text-ink-3">{projectListStatus(failed, known, "No projects found")}</Text> : null}
    </ScrollView>
  );
}

const PAGE = 100;

function searchStatus(failed: boolean, pending: boolean, more: boolean) {
  if (failed) return "Couldn’t load threads";
  if (pending) return "Searching…";
  return more ? "No matches in recent threads" : "No threads found";
}

/** Search the same scoped summaries the phone is allowed to list, including resolved threads and folded projects. */
export function PhoneSearch() {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const { scope, key } = useListScope();
  const filter = useHomeFilter();
  const hidden = hiddenIn(filter, key);
  const words = query.trim().toLocaleLowerCase();
  const rows = useRpc(
    "threads.list",
    { ...scope.asks, ...("spaceId" in scope.asks && { ownership: ownershipIn(filter, scope.asks.spaceId) }), filter: "all", pinnedOnly: filter.pinnedOnly, orderBy: "activity", limit: limit + 1 },
    { enabled: Boolean(words) },
  );
  const matches = rows.data?.slice(0, limit).filter((thread) => {
    const group = scope.groupOf.get(thread.projectId);
    const name = scope.names.get(thread.projectId);
    return group && name && !hidden.includes(group) && (thread.title.toLocaleLowerCase().includes(words) || name.toLocaleLowerCase().includes(words));
  });
  const more = (rows.data?.length ?? 0) > limit;
  return (
    <View className="flex-1 gap-2 px-5 pt-3">
      <SearchField label="Search threads or projects" value={query} change={setQuery} focus />
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {words
          ? matches?.map((thread) => (
              <Pressable
                key={thread.id}
                accessibilityRole="button"
                onPress={() => {
                  Keyboard.dismiss();
                  router.push({ pathname: "/thread/[id]", params: { id: thread.id } });
                }}
                className="min-h-touch justify-center rounded-xl px-3 py-2 active:bg-surface-2"
              >
                <Text numberOfLines={2} className="text-lg">
                  {thread.title}
                </Text>
                <Text className="text-sm text-ink-3">{scope.names.get(thread.projectId)}</Text>
              </Pressable>
            ))
          : null}
        {words && !matches?.length ? <Text className="py-5 text-center text-md text-ink-3">{searchStatus(rows.isError, rows.isPending, more)}</Text> : null}
        {words && more ? (
          <Pressable accessibilityRole="button" onPress={() => setLimit((count) => count + PAGE)} className="min-h-touch justify-center px-3">
            <Text>Search older threads</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}
