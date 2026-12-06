import type { FileScope } from "@openorc/protocol";
import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Keyboard, Text as NativeText, Pressable, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { DictationKey, DictationNotice, DictationPill } from "../dictation/DictationControls";
import { useComposerDictation } from "../dictation/use-composer-dictation";
import { Plus } from "../generated/icons";
import { currentLook, subscribeLook } from "../look/look";
import { cn } from "../ui/cn";
import { GlassPane } from "../ui/Glass";
import { useMode } from "../ui/mode";
import { CHROME_SCALE, Text, TextInput, useTypeface } from "../ui/Text";
import { radius } from "../generated/tokens";
import { ComposerChips } from "./ComposerChips";
import { ComposerImages } from "./ComposerImages";
import { ComposerQuotes, type QuoteWriters } from "./ComposerQuotes";
import type { Draft } from "./drafts";
import { tagRuns, tagWordAt, type DraftTag } from "./note-draft";
import { PeoplePicker } from "./PeoplePicker";
import type { ComposerSettings } from "./settings-bridge";
import { SkillPicker } from "./SkillPicker";
import { useSkillPicker } from "./use-skill-picker";

const MAX_PROMPT_LINES = 6;

export interface ComposerPlaneProps {
  composerId: string;
  /** Where the conversation works, whose skills `/` offers: the thread, or the project before it exists. */
  skillScope: FileScope | null;
  settings: ComposerSettings;
  draft: Draft;
  uploading: number;
  placeholder: string;
  autoFocus?: boolean;
  /** An empty draft can still stop a running turn. */
  canStop?: boolean;
  activity?: string | null;
  onEditingChange?: (editing: boolean) => void;
  onText: (text: string) => void;
  onRemoveImage: (path: string) => void;
  onAttach: () => void;
  /** Images cannot be sent here: the button stays, faint, and a tap says why. */
  attachDimmed?: boolean;
  /** Model and mode in the bar; an Orcling's chat leaves them to the Orcling, as texting has no such controls. */
  chips?: boolean;
  primaryAction: ReactNode;
  /** Secondary actions available while editing. */
  children?: ReactNode;
  /** In a cloud thread where the reader may post notes: `@` offers its people, and a pick tags one in the draft. */
  tagging?: Tagging | null;
  /** In a thread: how the passages the draft quotes are noted and removed. */
  quoting?: Pick<QuoteWriters, "onNote" | "onRemove"> | undefined;
  /** The phone capsule, the conversation plane, or the wider New thread composer with or without a painting behind it. */
  surface?: "plane" | "hero" | "glass" | "phone";
}

/** Tagging people in a draft: the thread whose people `@` offers, the reader it leaves out, and a pick's tag. */
export interface Tagging {
  threadId: string;
  viewerId: string | null;
  /** Writes the person's tag in place of the `@` word, and says where the caret goes after it. */
  onPick: (person: DraftTag, word: { start: number }, caret: number) => number;
}

/** The prompt's own runs, so a skill in the Bold face moves nothing out from under the caret, and a tagged person reads as one. */
function promptRuns(segments: readonly { text: string; skill?: unknown }[], tags: readonly DraftTag[], bold: ReturnType<typeof useTypeface>["bold"]) {
  return segments.map((segment, index) =>
    segment.skill ? (
      <NativeText key={index} className="text-mention-ink" style={bold}>
        {segment.text}
      </NativeText>
    ) : (
      <NativeText key={index}>
        {tagRuns(segment.text, tags).map((run, at) =>
          run.tag ? (
            <NativeText key={at} className="text-mention-ink">
              {run.text}
            </NativeText>
          ) : (
            run.text
          ),
        )}
      </NativeText>
    ),
  );
}

type SkillPicking = ReturnType<typeof useSkillPicker>;

/** What opens above the plane while the prompt has the keyboard: the thread's people at an `@` word, else the skills a `/` word finds. */
function PromptPicker({ picker, tagging, word }: { picker: SkillPicking; tagging: Tagging | null; word: ReturnType<typeof tagWordAt> }) {
  if (tagging && word)
    return (
      <PeoplePicker
        threadId={tagging.threadId}
        viewerId={tagging.viewerId}
        query={word.query}
        onPick={(person) => picker.place(tagging.onPick({ id: person.id, name: person.name }, word, picker.caret))}
      />
    );
  return word ? null : <SkillPicker matches={picker.matches} notice={picker.notice} onPick={picker.pick} />;
}

function AttachKey({ phone, dimmed, onPress }: { phone: boolean; dimmed: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Attach image"
      hitSlop={phone ? 0 : 8}
      onPress={() => {
        Keyboard.dismiss();
        onPress();
      }}
      className={cn("items-center justify-center rounded-full active:bg-surface-2", phone ? "size-touch" : "h-control-sm w-7")}
    >
      <Plus size={phone ? 23 : 16} className={cn(phone ? "text-ink" : "text-ink-4", dimmed && "opacity-40")} />
    </Pressable>
  );
}

type Dictation = ReturnType<typeof useComposerDictation>;
type Surface = NonNullable<ComposerPlaneProps["surface"]>;

function planeClass(surface: Surface, collapsed: boolean, glass: boolean) {
  if (surface === "phone") return cn("rounded-[23px]", collapsed ? "justify-center px-1" : "gap-1 px-2 pb-1 pt-3");
  return cn("gap-3.5 rounded-3xl pb-3 pl-4 pr-3 pt-3.5", surface !== "plane" && "rounded-5xl", !glass && "bg-composer-input");
}

interface PromptProps extends Pick<ComposerPlaneProps, "draft" | "onText" | "autoFocus" | "placeholder"> {
  phone: boolean;
  collapsed: boolean;
  picker: SkillPicking;
  dictation: Dictation;
  onFocusChange: (focused: boolean) => void;
}

/** Keep a single native text field mounted as the phone composer expands, preserving its caret and dictation. */
function PromptField({ phone, collapsed, picker, dictation, draft, autoFocus, placeholder, onText, onFocusChange }: PromptProps) {
  const { text, tags = [] } = draft;
  const face = useTypeface();
  const { fontScale } = useWindowDimensions();
  const lineHeight = 22 * Math.min(fontScale, CHROME_SCALE);
  const hitInset = Math.max(0, (44 - lineHeight) / 2);
  const expandedPhone = phone && !collapsed;
  const expandedMin = 30;
  const bounds = collapsed ? { minHeight: lineHeight, maxHeight: lineHeight } : { maxHeight: phone ? undefined : 20 * MAX_PROMPT_LINES * fontScale };
  const typography = cn(face.className, phone ? "text-lg" : "text-md leading-5");
  const runs = promptRuns(picker.segments, tags, face.bold);
  // The input keeps its placeholder for screen readers. At rest a label fits the same words between the buttons.
  const restingHint = collapsed && !text;
  return (
    <View className="min-w-0 flex-1 flex-row items-center self-stretch">
      {/* A restored draft can leave the native input at its previous height. Lay out its formatted lines at the field's width. */}
      {expandedPhone && (
        <NativeText
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          numberOfLines={MAX_PROMPT_LINES}
          className={cn("mx-2 min-w-0 flex-1 opacity-0", typography)}
          style={{ minHeight: expandedMin }}
        >
          {text ? runs : placeholder}
          {text.endsWith("\n") ? "\u200b" : null}
        </NativeText>
      )}
      <TextInput
        ref={dictation.input}
        multiline
        maxFontSizeMultiplier={collapsed ? CHROME_SCALE : 0}
        hitSlop={collapsed ? { top: hitInset, bottom: hitInset } : undefined}
        autoFocus={autoFocus}
        editable={!dictation.phase}
        onChangeText={onText}
        selection={picker.selection}
        onSelectionChange={({ nativeEvent }) => {
          dictation.onSelection(nativeEvent.selection);
          picker.onSelectionChange(nativeEvent.selection.end);
        }}
        onFocus={() => onFocusChange(true)}
        onBlur={() => onFocusChange(false)}
        placeholder={placeholder}
        accessibilityLabel="Message"
        className={cn("p-0 text-ink", typography, expandedPhone ? "absolute inset-x-2 inset-y-0" : "min-w-0 flex-1")}
        textAlign={restingHint ? "center" : "left"}
        placeholderTextColorClassName={restingHint ? "accent-transparent" : "accent-ink-4"}
        style={{ ...bounds, textAlignVertical: "top" }}
      >
        {runs}
      </TextInput>
      {restingHint ? (
        <Text aria-hidden pointerEvents="none" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} ellipsizeMode="tail" className="absolute inset-x-0 text-center text-lg text-ink-4">
          {placeholder}
        </Text>
      ) : null}
    </View>
  );
}

interface BarProps extends Pick<ComposerPlaneProps, "composerId" | "settings" | "chips" | "children"> {
  phone: boolean;
  dictation: Dictation;
  attach: ReactNode;
}

function ComposerBar({ composerId, settings, chips, children, phone, dictation, attach }: BarProps) {
  return (
    <View className="flex-row items-center justify-between gap-1">
      {dictation.phase ? <DictationPill phase={dictation.phase} since={dictation.since} onFinish={dictation.toggle} onCancel={dictation.cancel} /> : null}
      <View className={cn("min-w-0 flex-1 flex-row items-center gap-1", dictation.phase && "hidden")}>
        {attach}
        {chips ? <ComposerChips composerId={composerId} settings={settings} quiet={phone} /> : null}
      </View>
      <View className="flex-row items-center gap-2">
        {dictation.phase ? null : <DictationKey phone={phone} onPress={dictation.toggle} />}
        {children}
      </View>
    </View>
  );
}

const paneRadius: Record<Surface, number> = { phone: 23, plane: radius["3xl"], hero: radius["5xl"], glass: radius["5xl"] };

function ComposerSurface({ surface, collapsed, extras, children }: { surface: Surface; collapsed: boolean; extras: ReactNode; children: ReactNode }) {
  const { preset } = useSyncExternalStore(subscribeLook, currentLook);
  const dark = useMode() === "dark" && preset === "openorc";
  const glass = dark || surface === "phone" || surface === "glass";
  const plainTint = dark ? "writing" : undefined;
  return (
    <>
      {surface === "phone" ? extras : null}
      <View className={planeClass(surface, collapsed, glass)}>
        {glass ? <GlassPane radius={paneRadius[surface]} tint={surface === "glass" ? "painting" : plainTint} /> : null}
        {surface === "phone" ? null : extras}
        {children}
      </View>
    </>
  );
}

function useComposerFocus(phone: boolean, { autoFocus, onEditingChange }: ComposerPlaneProps) {
  const [focused, setFocused] = useState(Boolean(autoFocus));
  const [noteFocused, setNoteFocused] = useState(false);
  const keyboard = useKeyboardState((state) => state.isVisible);
  const editing = (focused || noteFocused) && (!phone || keyboard);
  // A composer taken away while written in, as a cloud start does, ends the writing it reported.
  useLayoutEffect(() => {
    onEditingChange?.(editing);
    return () => {
      if (editing) onEditingChange?.(false);
    };
  }, [editing, onEditingChange]);
  return { editing, picking: editing && focused, setFocused, setNoteFocused };
}

/** The send key, which the phone leaves out while there is nothing to send or stop: the microphone stands alone then. */
function primaryKey(phone: boolean, recording: boolean, { draft, uploading, canStop, activity, primaryAction }: ComposerPlaneProps) {
  const hasPayload = Boolean(draft.text.trim() || draft.images.length || draft.quotes?.length || uploading);
  return !phone || hasPayload || canStop || activity || recording ? primaryAction : null;
}

function DraftExtras({
  draft,
  uploading,
  quoting,
  onRemoveImage,
  onNoteFocus,
  children,
}: Pick<ComposerPlaneProps, "draft" | "uploading" | "quoting" | "onRemoveImage" | "children"> & { onNoteFocus: (focused: boolean) => void }) {
  return (
    <>
      {quoting ? <ComposerQuotes quotes={draft.quotes ?? []} {...quoting} onFocusChange={onNoteFocus} /> : null}
      <ComposerImages images={draft.images} uploading={uploading} onRemove={onRemoveImage} />
      {children}
    </>
  );
}

/** Shared prompt, pickers and actions for new threads and ongoing conversations. */
export function ComposerPlane(props: ComposerPlaneProps) {
  const { composerId, settings, draft, onText, surface = "plane", tagging = null, chips = true, attachDimmed = false, activity } = props;
  const phone = surface === "phone";
  const focus = useComposerFocus(phone, props);
  const picker = useSkillPicker({ scope: props.skillScope, agent: settings.choice?.agent, claudeAccountId: settings.claudeAccount?.chosen ?? settings.claudeAccountId, text: draft.text, onText });
  const dictation = useComposerDictation({ owner: composerId, text: draft.text, onText, onCaret: picker.place });
  const primary = primaryKey(phone, Boolean(dictation.phase), props);
  const collapsed = phone && !focus.editing && !dictation.phase;
  const attach = <AttachKey phone={phone} dimmed={attachDimmed} onPress={props.onAttach} />;
  const status = activity ? <Text className="text-sm text-ink-4">{activity}</Text> : null;
  const extras = (
    <DraftExtras draft={draft} uploading={props.uploading} quoting={props.quoting} onRemoveImage={props.onRemoveImage} onNoteFocus={focus.setNoteFocused}>
      {dictation.notice ? <DictationNotice kind={dictation.notice} /> : null}
      {collapsed ? status : null}
    </DraftExtras>
  );
  return (
    <>
      {focus.picking ? <PromptPicker picker={picker} tagging={tagging} word={tagging ? tagWordAt(draft.text, picker.caret) : null} /> : null}
      <ComposerSurface surface={surface} collapsed={collapsed} extras={extras}>
        <View className={cn("flex-row items-center", collapsed && "min-h-[46px]")}>
          {collapsed ? attach : null}
          <PromptField
            phone={phone}
            collapsed={collapsed}
            picker={picker}
            dictation={dictation}
            draft={draft}
            autoFocus={props.autoFocus}
            placeholder={props.placeholder}
            onText={onText}
            onFocusChange={focus.setFocused}
          />
          {collapsed ? <DictationKey phone onPress={dictation.toggle} /> : null}
          {collapsed && primary ? <View className="size-touch items-center justify-center">{primary}</View> : null}
        </View>
        {collapsed ? null : (
          <ComposerBar composerId={composerId} settings={settings} chips={chips} phone={phone} dictation={dictation} attach={attach}>
            {status}
            {props.children}
            {primary}
          </ComposerBar>
        )}
      </ComposerSurface>
    </>
  );
}
