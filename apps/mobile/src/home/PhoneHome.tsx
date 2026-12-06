import type { TeamChatLease } from "@openorc/client";
import type { OrclingChatSummary } from "@openorc/protocol";
import { View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatList } from "../chat/ChatList";
import type { LinkState } from "../connection/manager";
import { rememberProject } from "../new-thread/drafts";
import { NewThreadScreen } from "../new-thread/NewThreadScreen";
import { byRecent, needsYou } from "../orclings/orcling-chats";
import { useOrclingFaces } from "../orclings/face-row";
import { OrclingFaces } from "../orclings/OrclingFaces";
import { OrclingList } from "../orclings/OrclingList";
import { CloudOutOfReach } from "../spaces/cloud-reach";
import type { SpaceStanding } from "../spaces/cloud-words";
import type { PhoneSpaces } from "../spaces/use-spaces";
import { TaskList } from "../tasks/TaskList";
import { Measure } from "../ui/pane";
import { swipes } from "../ui/swipe";
import { Text } from "../ui/Text";
import type { HomeTab } from "./BottomBar";
import { HOME_BAR_HEIGHT } from "./header/HomeBar";
import { HomeHistory } from "./HomeHistory";
import { HomeSuggestion } from "./HomeSuggestion";
import { HistoryDestinations, type PhoneSection } from "./PhoneControls";
import { newPhoneThread, PhoneFooter, PhoneHeader } from "./PhoneHomeBars";
import { PhoneMore, PhoneProjects, PhoneSearch } from "./PhoneLibrary";
import { usePhoneNavigation, type PhoneNavigation } from "./phone-navigation";
import { TabLayers } from "./TabLayers";

interface Props {
  state: Exclude<LinkState, { kind: "unpaired" }>;
  account: PhoneSpaces;
  standing: SpaceStanding;
  tabs: HomeTab[];
  orclings: OrclingChatSummary[];
  chatLease: TeamChatLease | null;
}

function HistoryPage({ state, navigation, orclings }: Pick<Props, "state" | "orclings"> & { navigation: PhoneNavigation }) {
  const scrollY = useSharedValue(0);
  const faces = useOrclingFaces() && navigation.middle === "orclings";
  return (
    <HomeHistory
      state={state}
      scrollY={scrollY}
      header={
        <>
          <HistoryDestinations middle={navigation.middle} onSelect={navigation.choose} />
          {faces ? <OrclingFaces chats={orclings} /> : null}
        </>
      }
    />
  );
}

function PhonePage({ page, navigation, state, account, tabs, orclings, chatLease }: Omit<Props, "standing"> & { page: PhoneSection; navigation: PhoneNavigation }) {
  const { top } = useSafeAreaInsets();
  const { go, section, middle } = navigation;
  const shown = section === page;
  let body;
  switch (page) {
    case "history":
      return <HistoryPage state={state} navigation={navigation} orclings={orclings} />;
    case "tasks":
      return tabs.includes("tasks") ? <TaskList top={HOME_BAR_HEIGHT} bottom={8} /> : null;
    case "orclings":
      return middle === "orclings" ? <OrclingList chats={byRecent(orclings)} top={HOME_BAR_HEIGHT} bottom={8} shown={shown} /> : null;
    case "chat":
      return middle === "chat" && chatLease ? <ChatList lease={chatLease} top={HOME_BAR_HEIGHT} bottom={8} /> : null;
    case "home":
      body = <NewThreadScreen home={{ onEditing: navigation.setEditing, suggestion: <HomeSuggestion onHistory={navigation.openHistory} /> }} />;
      break;
    case "search":
      body = <PhoneSearch />;
      break;
    case "projects":
      body = (
        <PhoneProjects
          onPick={(id) => {
            rememberProject(id);
            go("home");
          }}
        />
      );
      break;
    case "more":
      body = <PhoneMore projects={() => go("projects")} tasks={tabs.includes("tasks") ? () => go("tasks") : undefined} spaces={account.state === "ready"} />;
      break;
  }
  return (
    <View className="flex-1" style={{ paddingTop: top + HOME_BAR_HEIGHT }}>
      {body}
    </View>
  );
}

export function PhoneHome({ standing, ...props }: Props) {
  const navigation = usePhoneNavigation(props.tabs, props.orclings);
  const closed = standing?.kind === "closed";
  return (
    <Measure className="flex-1 bg-bg" onMagicTap={closed ? undefined : newPhoneThread} onTouchStart={swipes.touched} onAccessibilityEscape={navigation.subpage ? navigation.back : undefined}>
      {closed ? (
        <View className="flex-1 items-center justify-center px-8">
          <Text className="text-center text-lg text-ink-3">{standing.words}</Text>
        </View>
      ) : (
        <CloudOutOfReach.Provider value={standing?.kind === "out-of-reach"}>
          <View className="flex-1">
            <TabLayers
              tab={navigation.section}
              drawer="history"
              render={(page) => {
                // Keep the lists' scroll positions, and release the keyboard and pickers when leaving an input screen.
                if ((page === "home" || page === "search") && navigation.section !== page) return null;
                return <PhonePage {...props} page={page} navigation={navigation} />;
              }}
            />
          </View>
          <PhoneFooter navigation={navigation} state={props.state} account={props.account} standing={standing} unread={props.orclings.filter(needsYou).length} />
        </CloudOutOfReach.Provider>
      )}
      <PhoneHeader closed={closed} state={props.state} account={props.account} navigation={navigation} />
    </Measure>
  );
}
