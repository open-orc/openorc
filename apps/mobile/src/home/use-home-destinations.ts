import { teamChat } from "../client";
import { useChatLease } from "../chat/lease";
import { useOrclingChats } from "../orclings/orcling-chats";
import { useSpaces } from "../spaces/use-spaces";
import { useTaskBoard } from "../tasks/use-task-board";
import { homeTabs } from "./BottomBar";

export function useHomeDestinations() {
  const account = useSpaces();
  const own = account.state !== "ready" || account.current.kind === "personal";
  const orclings = useOrclingChats();
  const tasks = useTaskBoard().available;
  const chatLease = useChatLease();
  const chat = teamChat.useChatState(chatLease).data?.state === "ready";
  const tabs = homeTabs({ orclings: own && orclings.supported, tasks: own && tasks, chat: !own && chat });
  return { account, own, orclings, chatLease, tabs };
}
