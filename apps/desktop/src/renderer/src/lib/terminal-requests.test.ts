import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { requestKeys, runInTerminal, runsScripts, typeAtPrompt, type TerminalRequest } from "./terminal-requests";

vi.mock("./layout", () => ({ useLayout: { getState: () => ({ openThreadPanel: () => {}, setPanel: () => {} }) } }));

const PROMPT = "\x1b[?2004h";

/** What a panel shell does with the keys of a request, then whether it is still there and how it reads the next line. */
function typedInto(shell: string, request: TerminalRequest): string {
  const typed = requestKeys(request, { name: shell, pastes: false }).replace(/\r/g, "\n");
  const after = 'case $- in *e*) echo "strict";; *) echo "as it was";; esac';
  return spawnSync(shell, ["-c", `${typed}${after}`], { encoding: "utf8" }).stdout;
}

/** Whether this machine has the shell: a Linux runner comes without zsh. */
const installed = (shell: string) => spawnSync(shell, ["-c", "exit 0"]).status === 0;

describe.skipIf(process.platform === "win32")("a script in a real shell", () => {
  for (const shell of ["zsh", "bash"]) {
    it.skipIf(!installed(shell))(`leaves a ${shell} panel shell running and as it was, whatever the script sets or however it ends`, () => {
      expect(typedInto(shell, { kind: "script", language: "bash", text: "set -euo pipefail\necho ran\nexit 1\necho not this" })).toBe("ran\nas it was\n");
      expect(typedInto(shell, { kind: "script", language: "bash", text: "set -euo pipefail\n# a comment; echo not this\necho done" })).toBe("done\nas it was\n");
    });
  }

  it.skipIf(!installed("zsh"))("runs each block in a shell of its own language, and one that names none in a shell of the panel's kind", () => {
    const named = 'echo "${ZSH_VERSION:+zsh}${BASH_VERSION:+bash}"';
    expect(typedInto("zsh", { kind: "script", language: "bash", text: named })).toBe("bash\nas it was\n");
    expect(typedInto("bash", { kind: "script", language: "zsh", text: named })).toBe("zsh\nas it was\n");
    expect(typedInto("zsh", { kind: "script", language: "shell", text: named })).toBe("zsh\nas it was\n");
  });
});

it("offers a shell block to every shell but cmd and PowerShell, which read another language", () => {
  // A shell inside a WSL distribution has no name here, and is a POSIX shell in all but rare cases.
  expect(["zsh", "bash", "sh", "fish", "nu", null].map(runsScripts)).toEqual([true, true, true, true, true, true]);
  expect(["cmd", "CMD", "powershell", "pwsh"].map(runsScripts)).toEqual([false, false, false, false]);
});

it("hands fish, which has no here-document, the script as one quoted word for a shell of the block's language", () => {
  const text = "set -e\n# it's a comment\nprintf '%s\\n' back\\\\slash\nexit 1";
  // Typed into a real fish 3.6 over a pty, pasted and line by line: the script ran in bash and fish stayed.
  expect(requestKeys({ kind: "script", language: "bash", text }, { name: "fish", pastes: false })).toBe("bash -c 'set -e\r# it\\'s a comment\rprintf \\'%s\\\\n\\' back\\\\\\\\slash\rexit 1'\r");
  expect(requestKeys({ kind: "script", language: "shell", text: "echo one" }, { name: "fish", pastes: true })).toBe("\x1b[200~bash -c 'echo one'\x1b[201~\r");
});

it("takes a shell with no name, as inside a WSL distribution, for a POSIX one, and hands any other its lines as they are", () => {
  const script = { kind: "script" as const, language: "shell", text: "# first\necho one\n" };
  expect(requestKeys(script, { name: null, pastes: true })).toBe("\x1b[200~bash /dev/fd/3 3<<'OPENORC_RUN'\r# first\recho one\rOPENORC_RUN\x1b[201~\r");
  expect(requestKeys({ ...script, language: "sh" }, { name: null, pastes: false })).toBe("sh /dev/fd/3 3<<'OPENORC_RUN'\r# first\recho one\rOPENORC_RUN\r");
  expect(requestKeys(script, { name: "nu", pastes: true })).toBe("\x1b[200~# first\recho one\x1b[201~\r");
});

it("keeps a request waiting while a program the shell started holds the terminal, and types it once at the shell's own prompt", async () => {
  let holds = false;
  const typed: string[] = [];
  const shell = typeAtPrompt("thread:remote", async (request) => {
    if (holds) typed.push(request.text);
    return holds;
  });
  runInTerminal({ kind: "thread", id: "remote" }, "claude auth login");
  // The far shell's prompt, drawn through ssh.
  shell.output(`far % ${PROMPT}`);
  await Promise.resolve();
  expect(typed).toEqual([]);
  holds = true;
  shell.output(`repo % ${PROMPT}`);
  await Promise.resolve();
  shell.output(`repo % ${PROMPT}`);
  await Promise.resolve();
  shell.dispose();
  expect(typed).toEqual(["claude auth login"]);
});
