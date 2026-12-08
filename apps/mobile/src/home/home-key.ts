import { useState } from "react";
import type { PhoneSpaces } from "../spaces/use-spaces";

/** Who Home is for once the Mac has said: the account and its space, or nobody signed in. Null until then. */
const identityOf = (account: PhoneSpaces): string | null => {
  if (account.state === "ready") return `${account.userId}/${account.current.id}`;
  return account.state === "signed-out" ? "" : null;
};

/**
 * Home's key: it starts over when the person changes Mac, account or space. Learning the account it opened under is
 * no change, since by then the composer may hold the keyboard.
 */
export function useHomeKey(macId: string, account: PhoneSpaces): string {
  const identity = identityOf(account);
  const [known, setKnown] = useState({ identity, turn: 0 });
  if (identity !== null && identity !== known.identity) setKnown({ identity, turn: known.identity === null ? known.turn : known.turn + 1 });
  return `${macId}/${known.turn}`;
}
