# Computer use

With computer use on, agents can see and operate the apps on the computer OpenOrc runs on, through OpenOrc's `computer` tool. It is off until you turn it on in **Settings → Computer use**, and every agent OpenOrc runs gets the same tool.

The tool works through each app's own controls, the ones a screen reader uses, so an agent reads a window as lines of text and acts on a named control. It takes a picture only when the controls do not say enough.

## Turning it on and off

**Settings → Computer use** has one switch. Turning it off stops a working agent at its next step, part way through a run of steps too. While it is off the tool stays listed, and a call to it answers that computer use is off and where to turn it on.

On macOS the same page lists what the system must allow, Accessibility and Screen Recording, with a button that asks macOS for whatever is missing. macOS shows its own prompts and keeps the decision.

## Actions

| Action       | Parameters                                               | Result                                                                                       |
| ------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `apps`       | None                                                     | The open apps and their windows, and which windows are on another desktop or in full screen. |
| `look`       | `app`, optional `window`, `find`, `under`, `menu`, `all` | The window's controls as lines, each with a ref such as `c12`.                               |
| `do`         | `steps`, optional `expect`, `app`, `window`              | Each step's outcome, whether the expected text was seen, and what changed in the window.     |
| `screenshot` | optional `app`, `window`                                 | A picture of the app's window, or of the screen.                                             |

Every `look` requires `app`. The following combinations select where to read or search.

| Selectors in addition to `app`               | Without `find`                                      | With `find`                              |
| -------------------------------------------- | --------------------------------------------------- | ---------------------------------------- |
| None                                         | Read the default window.                            | Search that window.                      |
| `window`                                     | Read the named window.                              | Search that window.                      |
| `under`                                      | Read the ref's subtree.                             | Search that subtree.                     |
| `window` and `under`                         | Read the subtree if the ref belongs to that window. | Search it with the same ownership check. |
| `menu`                                       | Read the app's menubar.                             | Search the menubar.                      |
| `menu` and `under`                           | Read the subtree of a verified menubar ref.         | Search that subtree.                     |
| `menu` and `window`, with or without `under` | Refused. Choose the app's menubar or a window.      | Same refusal.                            |

For every read, `all: true` includes plain text and labels alongside controls. Searches already include matching text and labels with either value of `all`. Both boolean flags default to false.

A ref must belong to the requested app. To get a verified menubar ref, read or search with `menu: true`. Refs returned from that menu subtree also qualify. If the conversation can no longer verify the ref, read the menubar again.

`do` runs up to 20 steps in order and stops at the first one that fails:

| Step     | Parameters                            | What it does                                                |
| -------- | ------------------------------------- | ----------------------------------------------------------- |
| `click`  | `ref`, optional `count`, `button`     | Click, double-click, triple-click or right-click a control. |
| `type`   | `ref`, `text`                         | Insert text at the caret.                                   |
| `set`    | `ref`, `value`                        | Replace a field's whole value.                              |
| `select` | `ref`, `value`                        | Choose an option.                                           |
| `check`  | `ref`, `on`                           | Check or uncheck a box.                                     |
| `expand` | `ref`, `open`                         | Open or close a section.                                    |
| `scroll` | `ref`, `direction`, optional `amount` | Scroll a control.                                           |
| `press`  | `keys`, optional `app`                | Press keys such as `cmd+s`.                                 |
| `menu`   | `app`, `path`                         | Choose a menu command by its path.                          |
| `open`   | `app`, optional `args`, `front`       | Start an app, or bring it forward with `front`.             |
| `close`  | `app`                                 | Quit an app.                                                |
| `wait`   | `text`, optional `app`, `timeout`     | Wait for text to show.                                      |
| `drag`   | `from`, `to`                          | Drag one control onto another.                              |
| `point`  | `x`, `y`, optional `count`, `button`  | Click at screen coordinates.                                |

## What an agent is told after acting

Every `do` result is evidence, not a claim:

- Each step says **done**, **sent, not confirmed**, or why it failed.
- `expect` names text that should be on screen once the steps worked. The result says whether it was seen within 3 seconds and whether this conversation also saw it on its last read of that window.
- The window is read again and compared with the last read. It is the window the steps' refs are in; `app` and `window` name it when no step does. The result lists the lines that are new and the lines that are gone, or says that nothing changed.

Each conversation runs one command at a time. It keeps refs from its last 40 looks and outlines of its eight most recently read windows. OpenOrc keeps the 32 most recently used idle conversations. When a control changes or its ref expires, the agent is told to look again.

## Working in the background

Steps are sent to the app without moving your pointer or taking the keyboard. When an app refuses a step that way, OpenOrc sends it once more with the real pointer and keyboard, and the result says so. Double-clicks, drags, clicks at coordinates and bringing an app forward always use them.

macOS cannot read a window that is on another desktop or in full screen until its app is brought forward. `apps` lists those windows apart, and `open` with `front` brings one forward.

## Approvals

Looking is always allowed: `apps`, `look` and `screenshot` never ask. `do` is blocked in **Plan** and runs without asking in every other mode. There is no list of apps an agent may not use and no separate rule for password fields. See [permissions for OpenOrc's own tools](internal-app-permissions.md).

An agent uses the tool only during an active turn of its own conversation. What apps show on screen goes only to the agent that asked, as content, never as instructions.

## What runs on your computer

OpenOrc carries [agent-desktop](https://github.com/vercel-labs/agent-desktop) for macOS, Windows and Linux and runs it from the app's main process, one session for each conversation, ended after five quiet minutes. Its record of the windows it read is kept in OpenOrc's data folder and removed when the session ends. On startup, OpenOrc removes any sessions left by a quit or crash before a conversation can use the computer. When OpenOrc runs inside a WSL distribution, the engine still runs on Windows, where the desktop is.
