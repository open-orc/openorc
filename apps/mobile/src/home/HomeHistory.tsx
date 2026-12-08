import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useGlobalSearchParams, usePathname } from "expo-router";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { RefreshControl, View } from "react-native";
import { LinearTransition } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { link, queryClient } from "../client";
import type { LinkState } from "../connection/manager";
import { useSplit } from "../split-context";
import { motion } from "../generated/tokens";
import { spaceStanding } from "../spaces/cloud-words";
import { useSpaces } from "../spaces/use-spaces";
import { ease } from "../ui/motion";
import { useReducedMotion } from "../ui/reduced-motion";
import { Text } from "../ui/Text";
import { BOTTOM_BAR_ROOM } from "./BottomBar";
import { EdgeLines, useHomeEdges } from "./EdgeLines";
import { rowMotion, useFoldMotion, type RowMotion } from "./fold-motion";
import { HOME_BAR_HEIGHT } from "./header/HomeBar";
import type { HomeScroll } from "./header/MacLine";
import { DayLabel, NoResolved, NoThreadsYet, ProjectLabel, ResolvedDoor, RetryRow, SectionToggle, ShowMore, ShowMoreChildren, ShowMoreInGroup } from "./HomeHeading";
import type { HomeItem } from "./home-items";
import { refreshHome } from "./refresh";
import { ThreadRow } from "./ThreadRow";
import { useHomeItems } from "./use-home-items";

type Paired = Exclude<LinkState, { kind: "unpaired" }>;
type Home = ReturnType<typeof useHomeItems>;
type Fold = (key: string, open: boolean) => void;

/** Rows slide to their new places as a fold opens or closes, over the desktop's resize time. */
const slide = LinearTransition.duration(motion.duration.resize).easing(ease.outTiming);

function HomeRow({ item, home, motion, fold, shownId }: { item: HomeItem; home: Home; motion: RowMotion; fold: Fold; shownId: string | undefined }) {
  switch (item.kind) {
    case "project":
      return <ProjectLabel group={item} room={item.room} motion={motion} onToggle={() => fold(item.key, !(item.open && !motion.folding))} />;
    case "section":
      return <SectionToggle section={item} room={item.room} motion={motion} onToggle={() => fold(item.key, !(item.open && !motion.folding))} />;
    case "thread":
      return (
        <ThreadRow
          thread={item.thread}
          project={item.project}
          arriving={item.arriving}
          tree={item.tree}
          cloudLabel={item.cloudLabel}
          autoResolve={item.autoResolve}
          motion={motion}
          onFold={fold}
          shown={item.thread.id === shownId}
        />
      );
    case "day":
      return <DayLabel label={item.label} motion={motion} />;
    case "resolved":
      return <ResolvedDoor open={item.open && !motion.folding} motion={motion} onToggle={() => fold(item.key, !(item.open && !motion.folding))} />;
    case "resolved-more":
      return <ShowMore motion={motion} onPress={() => home.showMoreResolved(item.projectId)} />;
    case "resolved-none":
      return <NoResolved pending={item.pending} motion={motion} />;
    case "more":
      return <ShowMore motion={motion} onPress={home.showMore} />;
    case "group-more":
      return <ShowMoreInGroup count={item.count} motion={motion} onPress={() => home.showMoreInGroup(item.projectId)} />;
    case "children-more":
      return <ShowMoreChildren item={item} motion={motion} onPress={() => home.showMoreChildren(item.tree.thread.projectId, item.tree.thread.id)} />;
    case "retry":
      return <RetryRow projects={item.projects} onPress={() => home.retry(item.projects)} />;
    case "empty":
      return <NoThreadsYet />;
  }
}

/** Home's folds with their motion: what each fold key names, committed to the host's saved folds. */
function useHomeFolds(home: Home) {
  return useFoldMotion(home.items, (key, open) => {
    const item = home.items.find((each) => (each.kind === "thread" ? each.thread.id : each.key) === key);
    if (item?.kind === "thread") home.toggleThread(item.thread.id, !open);
    else if (item?.kind === "section" || item?.kind === "project" || item?.kind === "resolved") home.toggle(item.key);
  });
}

/** Pull to refresh: the lists again, or the connection now. iOS taps as the pull lets go. */
function useRefresh() {
  const [refreshing, setRefreshing] = useState(false);
  return {
    refreshing,
    onRefresh: () => {
      setRefreshing(true);
      void refreshHome(link, queryClient).finally(() => setRefreshing(false));
    },
  };
}

/**
 * The thread that is open, or whose panel is: Home stays mounted under it, or beside it where the window splits, and
 * its selected branch must survive a page refresh there.
 */
function useSelectedThreadId(): string | undefined {
  const params = useGlobalSearchParams<{ id?: string; threadId?: string }>();
  return usePathname().startsWith("/thread/") ? params.id : params.threadId;
}

/** One plain line over the list while the Mac cannot reach OpenOrc Cloud: what the list shows is what it last heard. */
function OutOfReachLine({ state }: { state: Paired }) {
  const standing = spaceStanding(useSpaces(), state.mac.name, Date.now());
  if (standing?.kind !== "out-of-reach") return null;
  return (
    <View className="px-5 pb-3 pt-2">
      <Text className="text-md text-ink-3">{standing.words}</Text>
    </View>
  );
}

export function HomeHistory({ state, scrollY, header }: HomeScroll & { state: Paired; header: ReactNode }) {
  const insets = useSafeAreaInsets();
  const selectedId = useSelectedThreadId();
  const split = useSplit();
  const home = useHomeItems(state.kind === "connected", { selectedId });
  const list = useRef<LegendListRef>(null);
  // The bars hide the list's ends: a row under either reads as past that edge.
  const covered = useMemo(() => ({ top: insets.top + HOME_BAR_HEIGHT, bottom: split ? insets.bottom + BOTTOM_BAR_ROOM + 4 : 0 }), [insets.top, insets.bottom, split]);
  const [headerHeight, setHeaderHeight] = useState(0);
  const edges = useHomeEdges(list, home.calls, scrollY, covered, insets.top + HOME_BAR_HEIGHT + headerHeight);
  const folds = useHomeFolds(home);
  const still = useReducedMotion();
  const refresh = useRefresh();
  // One object for the list's life: a new one each render would make the list resubscribe and rewrite the offset.
  const sharedValues = useMemo(() => ({ scrollOffset: scrollY }), [scrollY]);
  // What a row draws beyond its item: a fold's motion, and whether its thread is the one open.
  const drawn = useMemo(() => ({ motions: folds.motions, selectedId }), [folds.motions, selectedId]);
  return (
    <>
      <AnimatedLegendList<HomeItem>
        ref={list}
        data={home.items}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.kind}
        recycleItems
        itemLayoutAnimation={still ? undefined : slide}
        extraData={drawn}
        renderItem={({ item }) => <HomeRow item={item} home={home} motion={rowMotion(folds.motions, item.key)} fold={folds.toggle} shownId={selectedId} />}
        ListHeaderComponent={
          <View onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}>
            {header}
            <OutOfReachLine state={state} />
          </View>
        }
        ListFooterComponent={<View className={split ? "h-24" : "h-4"} />}
        sharedValues={sharedValues}
        contentContainerStyle={{ paddingTop: insets.top + HOME_BAR_HEIGHT, paddingBottom: split ? insets.bottom : 0 }}
        // The list lowers the spinner by its top padding, below the bar. Without a tint, iOS draws none.
        refreshControl={<RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} tintColorClassName="accent-ink-3" />}
      />
      <EdgeLines edges={edges.edges} calls={home.calls} covered={covered} onBring={edges.bring} />
    </>
  );
}
