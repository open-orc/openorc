import { router } from "expo-router";
import { useSpaces, closedToPerson } from "../spaces/use-spaces";
import { useOrclingChats, needsYou } from "../orclings/orcling-chats";
import { teamChat } from "../client";
import { useChatLease } from "../chat/lease";
import { PhoneTabs, type PhoneTab } from "./PhoneControls";

import { phoneMiddle } from "./phone-navigation";

/** Return to the existing Home route so a conversation opened from history keeps its normal Back destination. */
export function ConversationTabs({ companion }: { companion: boolean }) {
  const account = useSpaces();
  const orclings = useOrclingChats();
  const lease = useChatLease();
  const chat = teamChat.useChatState(lease).data?.state === "ready";
  if (account.state === "ready" && closedToPerson(account.current, account.access, Date.now())) return null;
  const own = account.state !== "ready" || account.current.kind === "personal";
  const middle = phoneMiddle(own && orclings.supported, !own && chat);
  const choose = (section: PhoneTab) => {
    if (section === "orclings" && orclings.chats.length === 1 && !companion) {
      router.push({ pathname: "/thread/[id]", params: { id: orclings.chats[0]!.threadId } });
      return;
    }
    router.dismissTo({ pathname: "/", params: { section } });
  };
  return <PhoneTabs middle={middle} selected={companion && middle === "orclings" ? "orclings" : "home"} onSelect={choose} unread={orclings.chats.filter(needsYou).length} />;
}
