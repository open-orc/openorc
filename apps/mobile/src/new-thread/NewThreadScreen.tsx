import { composerActivity } from "@openorc/client";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { useRpc } from "../client";
import { ComposerPlane } from "../composer/ComposerPlane";
import { SendButton } from "../composer/SendButton";
import { useShareSettings } from "../composer/settings-bridge";
import { useDictatedSend } from "../dictation/use-composer-dictation";
import { projectChoices, spaceChoices, type ProjectChoice } from "../projects";
import { useSplit } from "../layout";
import { useProjectAdding } from "../spaces/add-projects";
import { useSpaces } from "../spaces/use-spaces";
import { Text } from "../ui/Text";
import { rememberedProject, rememberProject } from "./drafts";
import { openingProject } from "./new-thread-state";
import { useMacPainting } from "../look/use-mac-look";
import { NewThreadMark, NewThreadQuestion } from "./NewThreadQuestion";
import { PhoneStart, type HomeStart } from "./PhoneStart";
import { NewThreadStage } from "./NewThreadStage";
import { NewThreadStarting } from "./NewThreadStarting";
import { useNewThread } from "./use-new-thread";

/** The new thread's picker sheets find its choices under this id. */
const COMPOSER_ID = "new-thread";
const HOME_COMPOSER = "home-new-thread";

interface FormProps {
  home?: HomeStart;
  project: ProjectChoice;
  choices: ProjectChoice[];
  onProject: (id: string) => void;
}

function startSurface(phone: boolean, painted: boolean) {
  if (phone) return "phone";
  return painted ? "glass" : "hero";
}

export function projectListStatus(failed: boolean, known: boolean, empty: string) {
  if (failed) return "Couldn’t load projects";
  return known ? empty : "Loading projects…";
}

function NewThreadForm({ project, choices, onProject, home }: FormProps) {
  const navigation = useNavigation();
  const painted = useMacPainting();
  const phone = !useSplit();
  const composerId = home ? HOME_COMPOSER : COMPOSER_ID;
  const [editing, setEditing] = useState(false);
  const homeEditing = home?.onEditing;
  const changeEditing = useCallback(
    (next: boolean) => {
      setEditing(next);
      homeEditing?.(next);
    },
    [homeEditing],
  );
  const projectId = project.id;
  const form = useNewThread(project);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useShareSettings(composerId, {
    ...form.settings,
    project: { chosen: projectId, choices, disabled: form.starting || form.uploading > 0, select: onProject },
  });
  const activity = composerActivity({ stopping: false, submitting: form.starting, generatingImage: false });
  const start = async () => {
    const threadId = await form.submit();
    // Left, or covered by another screen, while the thread was set up: the person has moved on, so stay put.
    if (!threadId || !mounted.current || !navigation.isFocused()) return;
    Keyboard.dismiss();
    const target = { pathname: "/thread/[id]", params: { id: threadId } } as const;
    if (home) router.push(target);
    else router.replace(target);
  };
  // Started while dictating, the thread waits for the last words.
  const startSpoken = useDictatedSend(composerId, () => void start());
  // A cloud start shows as the thread it is becoming until the server holds it; a failure brings the composer back.
  if (form.cloudStart) return <NewThreadStarting start={form.cloudStart} />;
  const composer = (
    <View className="gap-2">
      {form.error ? (
        <Text accessibilityRole="alert" className="text-center text-sm text-bad">
          {form.error}
        </Text>
      ) : null}
      {!form.error && form.dimReason ? (
        <Text accessibilityRole="alert" className="text-center text-sm text-ink-4">
          {form.dimReason}
        </Text>
      ) : null}
      <ComposerPlane
        key={projectId}
        composerId={composerId}
        skillScope={{ kind: "project", id: projectId }}
        settings={form.settings}
        draft={{ text: form.draft.prompt, images: form.draft.images }}
        uploading={form.uploading}
        placeholder={phone ? "Ask OpenOrc" : "Ask OpenOrc to build, fix bugs, explore"}
        autoFocus={!home}
        activity={activity}
        onEditingChange={changeEditing}
        onText={form.setText}
        onRemoveImage={form.removeImage}
        onAttach={form.chooseImages}
        surface={startSurface(phone, painted)}
        primaryAction={<SendButton state="send" label="Start" disabled={!form.controls.canSend} onPress={startSpoken} onDimPress={form.explainDim} />}
      />
    </View>
  );
  if (phone) return <PhoneStart composerId={composerId} project={project} disabled={form.starting || form.uploading > 0} editing={editing} painted={painted} home={home} composer={composer} />;
  return (
    <NewThreadStage painted={painted} composer={composer}>
      <NewThreadMark />
      <NewThreadQuestion composerId={composerId} project={project} disabled={form.starting || form.uploading > 0} painted={painted} />
    </NewThreadStage>
  );
}

/**
 * The projects a new thread may start in, as Home shows them: a space's, read from wherever the phone reaches it, its
 * cloud ones beside the Mac's; the Mac's alone without an account. `known` once they have loaded; a space's wait for it,
 * as a start cannot go to a project whose place is not known yet.
 */
export function useProjectChoices(): { choices: ProjectChoice[]; known: boolean; space: boolean; failed: boolean } {
  const account = useSpaces();
  const space = account.state === "ready" ? account.current : null;
  const projects = useRpc("projects.list", {}, { enabled: space === null });
  const spaceProjects = useRpc("spaces.projects", { spaceId: space?.id ?? "" }, { enabled: space !== null });
  if (space) return { choices: spaceProjects.data ? spaceChoices(space, spaceProjects.data) : [], known: spaceProjects.data !== undefined, space: true, failed: spaceProjects.isError };
  return { choices: projectChoices(projects.data), known: projects.data !== undefined, space: false, failed: projects.isError };
}

/** Compose in the chosen project from Home or a pushed screen. Project changes restore that project’s draft. */
export function NewThreadScreen({ home }: { home?: HomeStart } = {}) {
  const { projectId: opened } = useLocalSearchParams<{ projectId?: string }>();
  const { choices, known, space, failed } = useProjectChoices();
  const addsTo = useProjectAdding();
  const [chosen, setChosen] = useState(() => openingProject(opened, rememberedProject(), known ? choices : undefined));
  // A project gone from the list while the screen is open leaves it for the list's first; until the Mac's list loads,
  // the one chosen is trusted.
  const project = choices.find((choice) => choice.id === chosen) ?? (known ? choices[0] : { id: chosen, name: "" });
  const projectId = project?.id;
  useEffect(() => {
    if (known && projectId) rememberProject(projectId);
  }, [known, projectId]);
  if (!project || (space && !known))
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-bg px-6">
        <Text className="text-center text-lg text-ink-3">{projectListStatus(failed, known, "No projects in this space yet")}</Text>
        {addsTo && known ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: "/add-projects", params: { spaceId: addsTo } })}
            className="min-h-touch justify-center rounded-full bg-surface-2 px-4"
          >
            <Text>Add project</Text>
          </Pressable>
        ) : null}
      </View>
    );
  // One form for every project; each project's draft survives a switch through the picker.
  return <NewThreadForm home={home} project={project} choices={choices} onProject={setChosen} />;
}
