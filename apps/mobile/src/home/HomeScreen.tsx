import { RNHostView } from "@expo/ui/swift-ui";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLinkState, whatsNew } from "../client";
import { useHomeDestinations } from "./use-home-destinations";
import { ChatList } from "../chat/ChatList";
import type { LinkState } from "../connection/manager";
import { Plus } from "../generated/icons";
import { useListOpen, useSplit } from "../layout";
import { reportFirstFrame } from "../startup";
import { usePerfAutoOpen } from "../thread/PerfProbe";
import { useColors } from "../ui/mode";
import { OpenOrcMark } from "../ui/OpenOrcMark";
import { Measure } from "../ui/pane";
import { FootFade } from "../ui/ScrollFade";
import { swipes } from "../ui/swipe";
import { Text } from "../ui/Text";
import { BOTTOM_BAR_ROOM, BottomBar, NewMenu, type HomeTab } from "./BottomBar";
import { useNewAction } from "./new-action";
import { TabLayers } from "./TabLayers";
import { HOME_BAR_HEIGHT, HomeBar } from "./header/HomeBar";
import { Unpaired } from "./Unpaired";
import { CloudOutOfReach } from "../spaces/cloud-reach";
import { spaceStanding } from "../spaces/cloud-words";
import { useHomeKey } from "./home-key";
import { HomeHistory } from "./HomeHistory";
import { PhoneHome } from "./PhoneHome";
import { UpdateReady } from "./UpdateReady";
import { useOrclingFaces } from "../orclings/face-row";
import { byRecent, needsYou } from "../orclings/orcling-chats";
import { OrclingFaces } from "../orclings/OrclingFaces";
import { OrclingList } from "../orclings/OrclingList";
import { TaskList } from "../tasks/TaskList";

type Paired = Exclude<LinkState, { kind: "unpaired" }>;
/** Home's foot: the tabs with their action, or, for a Mac too old for Orclings and task lists, New alone: a thread at a tap, or its menu. */
function HomeFoot({
  tabs,
  tab,
  onTab,
  badge,
  action,
  onNew,
}: {
  tabs: HomeTab[];
  tab: HomeTab;
  onTab: (tab: HomeTab) => void;
  badge: number;
  action: ReturnType<typeof useNewAction>;
  onNew: () => void;
}) {
  if (tabs.length > 1) return <BottomBar tab={tab} tabs={tabs} onTab={onTab} badge={badge} action={action} />;
  if (action.kind === "menu")
    return (
      <View className="mb-2">
        <NewMenu action={action}>
          <RNHostView matchContents>
            <NewPill label={action.label} />
          </RNHostView>
        </NewMenu>
      </View>
    );
  return (
    <Pressable accessibilityRole="button" onPress={onNew} className="mb-2 active:opacity-80">
      <NewPill label="New thread" />
    </Pressable>
  );
}

/** The ink pill a Home with no tabs starts things from. */
function NewPill({ label }: { label: string }) {
  return (
    <View className="h-12 flex-row items-center gap-2 rounded-full bg-accent pl-5 pr-6">
      <Plus size={18} className="text-accent-fg" />
      <Text className="text-lg text-accent-fg">{label}</Text>
    </View>
  );
}

/** A space shut to the person: its one sentence where the list would be, and nothing to start or filter. */
function ClosedSpace({ words }: { words: string }) {
  return (
    <View className="flex-1 items-center justify-center px-10" style={{ paddingTop: HOME_BAR_HEIGHT }}>
      <Text accessibilityRole="header" className="text-center text-lg text-ink-3">
        {words}
      </Text>
    </View>
  );
}

/** The bar and the 8 under it, and the fade above it that rows pass into. */
const PILL_ROOM = BOTTOM_BAR_ROOM + 32;

/**
 * A paired Mac's threads by project on the tile ground, under the pinned bar, with New thread as the screen's
 * one ink pill; a two-finger double tap starts one. Where the list has scrolled lives here, so a Mac shown again after
 * none starts at the top.
 */
function PairedHome({ state }: { state: Paired }) {
  const insets = useSafeAreaInsets();
  const scrollY = useSharedValue(0);
  const scroll = useMemo(() => ({ scrollY }), [scrollY]);
  // Over Home, once a launch: the steps on what the update brought, when they are due.
  useEffect(() => {
    if (whatsNew.take()) router.push("/whats-new");
  }, []);
  const { account, own, orclings, chatLease, tabs } = useHomeDestinations();
  const faces = useOrclingFaces();
  const split = useSplit();
  const [chosen, setTab] = useState<HomeTab>("threads");
  // A Mac too old for Orclings and task lists keeps Home as it was: threads alone, under the New thread pill.
  const tab = tabs.includes(chosen) ? chosen : "threads";
  const open = useListOpen();
  const newThread = useCallback(() => open("/new"), [open]);
  const newTask = useCallback(() => open("/new-task"), [open]);
  const action = useNewAction(tab, { newThread, newTask });
  const homeKey = useHomeKey(state.mac.id, account);
  const standing = spaceStanding(account, state.mac.name, Date.now());
  const closed = standing?.kind === "closed";
  if (!split) {
    return <PhoneHome key={homeKey} state={state} account={account} standing={standing} tabs={tabs} orclings={orclings.chats} chatLease={chatLease} />;
  }
  return (
    <Measure className="flex-1 bg-bg" onMagicTap={closed ? undefined : newThread} onTouchStart={swipes.touched}>
      <View pointerEvents="box-none" className="absolute inset-x-0 bottom-0 z-10 items-center" style={{ paddingBottom: insets.bottom }}>
        <FootFade height={insets.bottom + PILL_ROOM} />
        <UpdateReady />
        {closed ? null : <HomeFoot tabs={tabs} tab={tab} onTab={setTab} badge={faces ? 0 : orclings.chats.filter(needsYou).length} action={action} onNew={newThread} />}
      </View>
      {/* The bar over the status bar's room, so rows scroll under it. */}
      <View className="absolute inset-x-0 top-0 z-10 bg-bg" style={{ paddingTop: insets.top }}>
        <HomeBar state={state} scroll={scroll} tab={tab} listed={!closed} />
      </View>
      {closed ? (
        <ClosedSpace words={standing.words} />
      ) : (
        <CloudOutOfReach.Provider value={standing?.kind === "out-of-reach"}>
          <TabLayers
            tab={tab}
            render={(each) => {
              if (each === "orclings") return <OrclingList chats={byRecent(orclings.chats)} top={HOME_BAR_HEIGHT} bottom={PILL_ROOM} shown={tab === "orclings"} />;
              if (each === "tasks") return <TaskList top={HOME_BAR_HEIGHT} bottom={PILL_ROOM} />;
              if (each === "chat" && chatLease) return <ChatList lease={chatLease} top={HOME_BAR_HEIGHT} bottom={PILL_ROOM} />;
              return <HomeHistory state={state} {...scroll} header={faces && own ? <OrclingFaces chats={orclings.chats} /> : null} />;
            }}
          />
        </CloudOutOfReach.Provider>
      )}
    </Measure>
  );
}

/** What stands beside the list while nothing is open: OpenOrc's mark, quiet on the ground. */
function NothingOpen() {
  const colors = useColors();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="flex-1 items-center justify-center bg-bg">
      <OpenOrcMark size={40} color={colors["line-strong"]} working={false} />
    </View>
  );
}

/** Home's place in the stack: Home itself, or nothing open where the window shows Home beside the stack. */
export function HomeRoute() {
  return useSplit() ? <NothingOpen /> : <HomeScreen />;
}

/** Home: the shown Mac's threads, or pairing when there is none. */
export function HomeScreen() {
  const state = useLinkState();
  useEffect(reportFirstFrame, []);
  usePerfAutoOpen();
  return state.kind === "unpaired" ? <Unpaired state={state} /> : <PairedHome state={state} />;
}
