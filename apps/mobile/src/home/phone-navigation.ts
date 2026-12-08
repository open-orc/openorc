import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Keyboard } from "react-native";
import type { OrclingChatSummary } from "@openorc/protocol";
import type { HomeTab } from "./BottomBar";
import type { PhoneMiddle, PhoneSection, PhoneTab } from "./PhoneControls";

export function phoneMiddle(orclings: boolean, chat: boolean): PhoneMiddle {
  if (orclings) return "orclings";
  return chat ? "chat" : null;
}

function activeTab(section: PhoneSection): PhoneTab {
  switch (section) {
    case "orclings":
    case "chat":
      return section;
    case "more":
    case "tasks":
    case "projects":
      return "more";
    default:
      return "home";
  }
}

function sectionOf(section: string | undefined, tabs: HomeTab[]): PhoneSection {
  switch (section) {
    case "orclings":
    case "chat":
    case "tasks":
      return tabs.includes(section) ? section : "home";
    case "history":
    case "search":
    case "more":
    case "projects":
      return section;
    default:
      return "home";
  }
}

export function usePhoneNavigation(tabs: HomeTab[], orclings: OrclingChatSummary[]) {
  const { section: requested } = useLocalSearchParams<{ section?: string }>();
  const section = sectionOf(requested, tabs);
  const tab = activeTab(section);
  const middle = phoneMiddle(tabs.includes("orclings"), tabs.includes("chat"));
  const [editing, setEditing] = useState(false);
  const [historyFrom, setHistoryFrom] = useState<PhoneTab>("home");
  const [searchFrom, setSearchFrom] = useState<PhoneSection>("history");

  function go(next: PhoneSection) {
    Keyboard.dismiss();
    setEditing(false);
    router.setParams({ section: next });
  }
  function choose(next: PhoneTab) {
    go(next);
    if (next === "orclings" && orclings.length === 1) router.push({ pathname: "/thread/[id]", params: { id: orclings[0]!.threadId } });
  }
  function openHistory() {
    setHistoryFrom(tab);
    go("history");
  }
  function search() {
    setSearchFrom(section);
    go("search");
  }
  function back() {
    if (section === "search") go(searchFrom);
    else if (section === "history") go(historyFrom);
    else go("more");
  }
  return { section, tab, middle, editing, setEditing, subpage: section !== tab, go, choose, openHistory, search, back };
}

export type PhoneNavigation = ReturnType<typeof usePhoneNavigation>;
