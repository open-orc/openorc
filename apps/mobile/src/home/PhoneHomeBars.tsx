import { router } from "expo-router";
import { Keyboard, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { endDemo } from "../client";
import { showsDemo, type LinkState } from "../connection/manager";
import { useShares } from "../connection/use-shares";
import { ChevronLeft, Laptop, PanelLeft, Plus, Search, Settings, SlidersHorizontal, X } from "../generated/icons";
import { SpaceMark } from "../spaces/SpaceMark";
import type { SpaceStanding } from "../spaces/cloud-words";
import { spaceName, type PhoneSpaces } from "../spaces/use-spaces";
import { LinkDot } from "../ui/LinkDot";
import { Text } from "../ui/Text";
import { useMacLine } from "./header/MacLine";
import { GlassKey, PhoneSearchKey, PhoneTabs, type PhoneSection } from "./PhoneControls";
import type { PhoneNavigation } from "./phone-navigation";
import { UpdateReady } from "./UpdateReady";

interface SpaceProps {
  state: Exclude<LinkState, { kind: "unpaired" }>;
  account: PhoneSpaces;
}
interface HeaderProps extends SpaceProps {
  navigation: PhoneNavigation;
}

export function newPhoneThread() {
  Keyboard.dismiss();
  router.push("/new");
}

function SpaceKey({ account, state }: SpaceProps) {
  const line = useMacLine(state);
  if (account.state !== "ready") {
    return (
      <GlassKey wide label={line.label} onPress={() => router.push("/connection")}>
        <Laptop size={17} />
        <Text numberOfLines={1} className="shrink text-md">
          {line.trouble ? (line.status ?? state.mac.name) : state.mac.name}
        </Text>
      </GlassKey>
    );
  }
  return (
    <GlassKey wide label={`Choose space, ${spaceName(account.current)}`} onPress={() => router.push("/space")}>
      <SpaceMark space={account.current} size={17} />
      <Text numberOfLines={1} className="shrink text-md">
        {spaceName(account.current)}
      </Text>
    </GlassKey>
  );
}

function TrailingKey({ navigation, state, account }: HeaderProps) {
  const { section, editing, back } = navigation;
  const canMakeOrcling = useShares("orcling-edits") === true;
  if (editing && section === "home")
    return (
      <GlassKey wide label="Done writing" onPress={Keyboard.dismiss}>
        <Text className="text-md">Done</Text>
      </GlassKey>
    );
  if (section === "home" && showsDemo(state))
    return (
      <GlassKey wide label="Skip demo" onPress={endDemo}>
        <Text className="text-md">Skip demo</Text>
      </GlassKey>
    );
  if (section === "history")
    return (
      <GlassKey label="Close history" onPress={back}>
        <X size={20} />
      </GlassKey>
    );
  if (section === "more")
    return (
      <GlassKey label="Settings" onPress={() => router.push("/settings")}>
        <Settings size={21} />
      </GlassKey>
    );
  if (section === "tasks")
    return (
      <GlassKey label="New task" onPress={() => router.push("/new-task")}>
        <Plus size={21} />
      </GlassKey>
    );
  if (section === "orclings" && canMakeOrcling)
    return (
      <GlassKey label="New Orcling" onPress={() => router.push("/orcling-new")}>
        <Plus size={21} />
      </GlassKey>
    );
  return <SpaceKey account={account} state={state} />;
}

function LeadingKey({ navigation, state, account }: HeaderProps) {
  if (navigation.section === "history") return <SpaceKey account={account} state={state} />;
  if (navigation.subpage)
    return (
      <GlassKey label="Back" onPress={navigation.back}>
        <ChevronLeft size={20} />
      </GlassKey>
    );
  return (
    <GlassKey label="Open history" onPress={navigation.openHistory}>
      <PanelLeft size={20} />
    </GlassKey>
  );
}

const headings: Partial<Record<PhoneSection, string>> = { projects: "Projects", tasks: "Tasks" };

export function PhoneHeader({ closed, ...props }: HeaderProps & { closed: boolean }) {
  const { top } = useSafeAreaInsets();
  const heading = headings[props.navigation.section];
  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 top-0 z-20 bg-bg px-5" style={{ paddingTop: top }}>
      <View className="min-h-14 flex-row items-center justify-between gap-3">
        {closed ? (
          <GlassKey label="Settings" onPress={() => router.push("/settings")}>
            <Settings size={20} />
          </GlassKey>
        ) : (
          <LeadingKey {...props} />
        )}
        {heading && !closed ? (
          <Text accessibilityRole="header" numberOfLines={1} className="flex-1 text-lg">
            {heading}
          </Text>
        ) : null}
        {closed ? <SpaceKey state={props.state} account={props.account} /> : <TrailingKey {...props} />}
      </View>
    </View>
  );
}

function HistoryActions({ search }: { search: () => void }) {
  return (
    <View className="flex-row items-center justify-between px-6 pb-2">
      <GlassKey wide label="New thread" onPress={newPhoneThread}>
        <Plus size={19} />
        <Text className="text-md">New thread</Text>
      </GlassKey>
      <View className="flex-row gap-2">
        <GlassKey label="Search threads" onPress={search}>
          <Search size={20} />
        </GlassKey>
        <GlassKey label="Filter threads" onPress={() => router.push("/filter")}>
          <SlidersHorizontal size={19} />
        </GlassKey>
      </View>
    </View>
  );
}

/**
 * Over Home's tabs, what stands between a person and their work: the Mac this phone cannot reach, else the cloud that
 * Mac cannot. Signed in, the header names their space in the Mac's place, so the Mac is named here, and the line opens
 * the connection sheet. Its name shortens first, and what is wrong stays whole.
 */
function HomeTrouble({ state, account, standing }: SpaceProps & { standing: SpaceStanding }) {
  const line = useMacLine(state);
  if (account.state === "ready" && line.trouble && line.status)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={line.label}
        onPress={() => router.push("/connection")}
        hitSlop={8}
        className="flex-row items-center justify-center gap-1.5 px-5 active:opacity-60"
      >
        <LinkDot tone={line.tone} />
        <Text numberOfLines={1} className="shrink text-sm text-ink-3">
          {line.name}
        </Text>
        <Text className="text-sm text-ink-2">{line.status}</Text>
      </Pressable>
    );
  return standing?.kind === "out-of-reach" ? <Text className="px-5 text-center text-sm text-ink-3">{standing.words}</Text> : null;
}

export function PhoneFooter({ navigation, standing, unread, ...space }: SpaceProps & { navigation: PhoneNavigation; standing: SpaceStanding; unread: number }) {
  const { bottom } = useSafeAreaInsets();
  const { section, tab, middle, editing, subpage, search, choose } = navigation;
  if (section === "search" || (section === "home" && editing)) return null;
  return (
    <View className="gap-1" style={{ paddingBottom: bottom }}>
      <View className="items-center">
        <UpdateReady />
      </View>
      {section === "home" ? <HomeTrouble {...space} standing={standing} /> : null}
      {section === "history" ? <HistoryActions search={search} /> : null}
      {section === "more" ? <PhoneSearchKey onPress={search} /> : null}
      {subpage ? null : <PhoneTabs selected={tab} middle={middle} onSelect={choose} unread={unread} />}
    </View>
  );
}
