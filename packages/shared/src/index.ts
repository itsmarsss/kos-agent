/**
 * @kos/shared
 *
 * Types and contracts shared across the harness and UI: the skill contract,
 * the page-spec schema, and other cross-package primitives. Both sides import
 * from here so the contract has a single source of truth.
 */

export const KOS_VERSION = "0.0.0";

export {
  capabilityKey,
  type CapabilityKind,
  type CapabilityRef,
  type ModuleManifest,
  type NeededCapability,
  type ProvidedCapability,
} from "./module.js";

export type {
  BaseWidget,
  CardWidget,
  ChartKind,
  ChartWidget,
  CustomHtmlWidget,
  FormWidget,
  ListWidget,
  MarkdownWidget,
  MutationTarget,
  PageSpec,
  StatWidget,
  TableWidget,
  HomeLayout,
  HomePanel,
  PanelKind,
  Widget,
  WidgetOutline,
  WidgetSpan,
  WidgetType,
} from "./pagespec.js";
export { DEFAULT_HOME, SPAN_COLUMNS, outlineOf, parseHomeLayout, widgetSpan } from "./pagespec.js";
export {
  isReadOnlyQuery,
  isValidPageSpec,
  validatePageSpec,
} from "./pagespec-validate.js";
export {
  DESCRIPTION_MAX,
  RENAME_DESCRIPTION_MAX,
  RENAME_TITLE_MAX,
  FONTS_MAX,
  HTML_PAGE_MAX,
  PAGE_LIBRARIES,
  sheetDataOf,
  withSheetData,
  exitsIn,
  validateHtmlPage,
  type HtmlPage,
  type PageCapabilities,
  type PageHeadline,
  type PageLibrary,
} from "./htmlpage.js";

export {
  actionSteps,
  bothKeyboards,
  detailLines,
  formatApprovalPrompt,
  secretFieldWords,
  stepActions,
  stepMechanics,
  stepText,
  summarizeAction,
  type StepLine,
  type StepPiece,
} from "./format-action.js";
export { PRESS_TIMES_MAX, STEP_KEYS, WAIT_FOR_MS, WAIT_MAX_MS, actsOnPage, readStep, touchesPage, type DragEnd, type Step, type StepKey, type WaitFor } from "./browsersteps.js";

export { formatDuration, waitWords } from "./duration.js";
export { decidedWords, typedVia, type DecidedFacts, type DecidedVia, type LapseVia } from "./decided.js";

export { hasSecretRef, usesSecret } from "./secretref.js";
export { isPublicSuffix, registrableDomain } from "./domain.js";
export { cleanWhere, inQuotes, keptSources, readSources, readWords, sameSource, taintLine, TAINT_SOURCES_MAX, type TaintKind, type TaintSource } from "./taint.js";
export {
  SECRET_FIELDS,
  SECRET_KINDS,
  SECRET_REQUIRED,
  SECRET_TOOLS,
  PRIVATE_TOOLS,
  CODE_HANDLE,
  CODE_MAX,
  CODE_MIN,
  CODE_TTL_MS,
  codeProblem,
  ONE_TIME_CODE,
  typedCode,
  type AskSecret,
  type SecretBilling,
  type SecretFieldName,
  type SecretGrant,
  type SecretKind,
  type SecretPolicy,
  type SecretRemember,
  type SecretSummary,
  type SecretServer,
  type SecretSurface,
  type SecretUse,
  type SecretUseRow,
  type SecretValues,
  type VaultSlotKind,
  type VaultStatus,
  sentInClear,
} from "./secrets.js";

export { BIDI, seenLine, showInvisible, withoutUnseen } from "./invisible.js";
export { RATE_PRICE_MAX, RATE_WINDOW_MAX } from "./rates.js";

export { keyCap, keyCaps, keyPlatformOf, type KeyPlatform } from "./keys.js";

export {
  alwaysTip,
  alwaysWords,
  askPlace,
  askRisk,
  folded,
  askView,
  FULL_ACCESS,
  HELD_IN_PART,
  UNHELD,
  cutAskElsewhere,
  unreadAskElsewhere,
  fullAccessElsewhere,
  CLIPBOARD_PREVIEW_MAX,
  CLIPBOARD_READ,
  SERVER_TRUST,
  DETACHED_WORDS,
  OFF_CARD,
  offCardOf,
  type OffCard,
  type AskBar,
  type AskBarCategory,
  type AskDetached,
  type AskInput,
  type AskPlace,
  type AskRule,
  type AskView,
} from "./ask.js";
export { askMustOpen, READ_WHOLE_MAX, type AskBlock } from "./askblocks.js";
export { ASK_MAX, askIsCut } from "./askargs.js";
export { ASK_WHOLE_MAX, askWhole } from "./askwhole.js";
export { keylessArgs } from "./callact.js";
export type { AskAnswer, AskCardWire, Must, MustRole } from "./wire/inbox.js";
export { askLabel, clean as unseenOut, type AskLabelInput } from "./asklabel.js";

export {
  CHAT_COMMANDS,
  commandIn,
  needsChat,
  NEEDS_CHAT,
  parseChatCommand,
  type ChatCommand,
  COMMAND_NAMES,
  type CommandOption,
  type CommandPick,
  type CommandSpec,
} from "./commands.js";

export {
  EYES,
  EYE_DOT_R,
  EYE_GLINT,
  EYE_PILL,
  FILL_SAT,
  faceSvg,
  KOS_HUE,
  KOS_SEED,
  bodyHexOf,
  drawingOf,
  hashName,
  hexOfHsl,
  hueOfHex,
  hueOfName,
  inkOf,
  inkOn,
  lightnessOf,
  lightnessOfHex,
  lookOf,
  readDrawing,
  SHAPE_WORD_MAX,
  shapeOf,
  shapeWordOf,
  type FaceColour,
  type FaceDrawing,
  type FaceLook,
  type FaceSpec,
} from "./face.js";

export {
  CENTER,
  EYE_L,
  EYE_R,
  PLAIN_SHAPE,
  PLAIN_WHIM,
  POINTS,
  RADIUS,
  eyeAt,
  isConvex,
  outline,
  smoothPath,
  smoothPolygon,
  smoothSegments,
  type BlobEyes,
  type BlobGait,
  type BlobShape,
  type BlobWhim,
  type Lobe,
} from "./blob.js";
export type { ActionHome, ActionNames, AskTargets, RefTarget } from "./format-action.js";
export {
  LAYOUT_FOLDERS,
  ROOT_HOME,
  WORKSPACE_MARK,
  foldName,
  homeWords,
  outsideHome,
  placePath,
  placeWords,
  reachWords,
  inFolder,
  type FileHome,
  type PlacedPath,
} from "./filehome.js";
export {
  UNCHANGED,
  WAIT_BUDGET_MS,
  RunError,
  ScreenMemory,
  WaitBudget,
  abortable,
  actionsOf,
  digestOf,
  doneText,
  pause,
  runActions,
  stoppedAt,
  stoppedDuring,
  type ActThen,
  type ActionContext,
  type RunAdapter,
  type RunOptions,
} from "./screenrun.js";
export { actionOf, browserLine, computerLine, runRefusal, withLines } from "./actionlines.js";
export { APPROVED_PREFIX, DENIED_PREFIX, LAPSED_PREFIX, NOT_RUN_PREFIX, OLD_DENIED_PREFIX, isUndone, outcomeOf, type CallFate, type CallOutcome } from "./calloutcome.js";
export { GAP_MS, clockWords, dayNumber, dayWords, markWords, momentWords, readerTime, timeMarks, type TimeMark } from "./chattime.js";
export { TIME_TOKEN, formatTime, instantOf, relativeWords, styleOf, timeCard, timesInWords, timeWords, withUnixTimes, type TimeStyle } from "./time.js";
export { isState, NOTHING_NEW, STATE_WORDS, stateOfRun, type State, type StateTone } from "./states.js";
export { KIND_WORDS, kindWord, providerWord, scheduleName, slugWords, SYSTEM_SCHEDULE_ABOUT, SYSTEM_SCHEDULES } from "./words.js";
export { pathsIn, type PathPart } from "./workspacepath.js";
export { CHANNEL_TOKEN, channelNamesIn, surfaceName } from "./channel.js";
export { decodeRefId, fileRef, MENTION_KINDS, MENTION_SOURCE, mentionIdOf, mentionSource, PLAIN_ID_SOURCE, refLabel, writeRef, type MentionKind } from "./mentions.js";
export { MATH, displayMathAt, mathOf, type MathSource } from "./math.js";
export { desaturateHex, hexOfHsv, hsvOfHex, type Hsv } from "./colour.js";
export { CHART_COLOURS, COLOURS, EASE, FLOAT_SHADOW, HOVER, isDrawnTheme, isThemeMode, LIGHT_COLOURS, PRESS, RADII, readDashboardTheme, resolveThemeMode, SERIES_OTHER_TOKEN, SERIES_TOKENS, seriesColour, SPRING, TOUCH, TYPE, type ColourToken, type DashboardTheme, type DrawnTheme, type ThemeMode } from "./design.js";
export { colourOf, sameGround, type Rgba } from "./colourof.js";
export { listAt, startsList, type MdList, type MdListItem } from "./lists.js";
export {
  BRIDGE_SCRIPT,
  FIT_KINDS,
  FRAME_HEIGHT_MAX,
  FRAME_QUERY_WAIT_MS,
  GUARD_SCRIPT,
  HISTORY_GUARD,
  RTC_GUARD,
  PAGE_CSP,
  PAGE_GUARD_CSP,
  WRAPPER_CSP,
  fitsContent,
  pageDocument,
  splitHtml,
  tokenRule,
  wrapperDocument,
  type PageDocumentInput,
} from "./artifactdoc.js";
export {
  ARTIFACT_KINDS,
  DECK_REGION,
  DOC_REGION,
  KIND_FONTS,
  KIND_RUNTIME,
  SHEET_DATA,
  SHEET_ROWS_MAX,
  WORKSPACE_SCOPE,
  artifactAssets,
  isArtifactKind,
  ARTIFACT_ID_RE,
  DOC_EDIT_MAX,
  PART_ID_RE,
  sheetErrors,
  sheetTables,
  type ArtifactEdit,
  type ArtifactKind,
  type SheetAggregate,
  type SheetBook,
  type SheetCell,
  type SheetChart,
  type SheetColumn,
  type SheetColumnType,
  type SheetTab,
} from "./artifacts.js";
export { CELL_RANGE_RE, ELEMENT_ID_RE, anchorOf, namesKos, sameAnchor, type PartAnchor } from "./artifactanchor.js";
export { EXPORT_FORMATS, EXPORT_WORDS, KIND_EXPORTS, exportName, isExportFormat, type ExportFormat } from "./artifactexport.js";
export { ARTIFACT_FONTS, fontById, fontFaceCss, fontStackVars, type ArtifactFont, type FontFile, type FontRole } from "./artifactfonts.js";
export { runningTail, type TurnEvent } from "./runningturn.js";
export { blocksIn, fenceAt, kindOfInfo, parseBlock, replaceBlocks, valueOf, valuesOf, type Fence, type KosBlock } from "./blocks.js";
export {
  BLOCK_KINDS,
  BLOCKS_GUIDANCE,
  CHANNEL_NAMES,
  blocksToText,
  checklistOf,
  copyOf,
  diffLineOf,
  icsOf,
  kindOf,
  mailtoOf,
  mapOf,
  plainOf,
  sendRequestOf,
  sendToolOf,
  sourceOf,
  stepsOf,
  viewOf,
  type BlockAction,
  type BlockKind,
  type BlockLink,
  type BlockRow,
  type BlockView,
  type BodyStyle,
  type CheckItem,
  type FieldSpec,
} from "./blockkinds.js";

export {
  ASK,
  AUTO_DECIDER,
  AUTO_NEVER_DOC,
  AUTO_SESSIONS,
  AUTO_SPANS,
  leftWords,
  liveMode,
  MODE_WORDS,
  modeLabel,
  modeTip,
  parseChatMode,
  spanOf,
  untilOf,
  type AutoSpan,
  type ChatMode,
  type ChatModeName,
} from "./chatmode.js";
export {
  briefModel,
  effectivePick,
  engineModel,
  ENGINE_SIGNED_OUT,
  isModelId,
  EFFORT_WORDS,
  MODEL_EFFORTS,
  parseModelPick,
  pickLabel,
  type ClaudeCodeStatus,
  type EngineChoice,
  type EngineModel,
  type ModelEffort,
  type ModelPick,
} from "./chatmodel.js";
export type { ChatSetBy, ChatSettings, ChatSettingsChange, ChatSettingsPart, ChatSettingsRefusal } from "./chatsettings.js";
export type {
  Cell as ViewCell,
  DocView,
  Frame as SlideFrame,
  OfficeView,
  Paragraph as SlideParagraph,
  PictureView,
  Run as SlideRun,
  Shape as SlideShape,
  Sheet as ViewSheet,
  SheetView,
  Slide,
  SlidesView,
  ViewFormat,
} from "./officeview.js";
export { bytesWords } from "./bytes.js";
export {
  isSearchKind,
  marksOfLetters,
  matchText,
  oneLine,
  queryWords,
  SEARCH_KINDS,
  SNIPPET_CHARS,
  snippetOf,
  type HitKind,
  type MatchQuality,
  type SearchHit,
  type SearchKind,
  type SearchResults,
  type SearchTarget,
  type Snippet,
  type TextMatch,
} from "./search.js";
export { assertName, checkName, NAME_MAX, NameError, nameRefusal, sameName, type FieldRefusal, type NameCheck, type NameProblem, type NameRules } from "./names.js";
export { stepLine, TOOL_WORDS, toolWords } from "./toolwords.js";
export { messageKeysIn, quietReason, quietWords } from "./quiet.js";
export { CHECK_FAILED, errorWords, isTransient } from "./errorwords.js";
export { ADMIN_CONSENT_REDIRECT, ADMIN_CONSENT_SCOPES, adminConsentUrl, deviceLoginUrl, googleSignInUrl, outlookEventUrl, signInUrlOf, terminalLine } from "./accountlinks.js";

export type { OwnerLine, UndoChoice, UndoItem, UndoKind, UndoOutcome, UndoSheet, UndoState, UndoTurn } from "./undo.js";
export {
  approvedSearch,
  BROWSE_GRANT_TOOL,
  browsingLabel,
  browsingTip,
  GRANT_COVERS,
  GRANT_MINUTES_DEFAULT,
  GRANT_MINUTES_MAX,
  GRANT_NEVER,
  GRANT_PURPOSE_MAX,
  GRANT_SEARCH_MAX,
  GRANT_SEARCHES_MAX,
  grantSearch,
  GRANT_SITES_MAX,
  grantMinutes,
  grantSite,
  grantTitle,
  listWords,
  onGrantSite,
  outsideTextTip,
  TRUSTED_AGAIN,
  type BrowsingGrant,
} from "./browsegrant.js";
export { NO_PROJECT, placeRun, RUN_KIND_WORDS, runHasWords, runPasses, type ChatLike, type JobLike, type RunFilter, type RunKind, type RunLike, type RunLookup, type RunPlace } from "./runplace.js";
export { VOICE_BARS, VoiceBars } from "./voicebars.js";
export { BOX_MICS, BOX_SETTLE_MS, BOX_WIDTHS, BOX_WORDS, boxChipWords, boxNewcomers, boxRow, possibleBox, type BoxControl, type BoxLeft, type BoxMic, type BoxRight, type BoxRow, type BoxState, type BoxWidth, type BoxWords } from "./composerbox.js";
export { KEY_SHAPES, mayBeginSecret, mayKeep, SECRET_VALUES } from "./secretshapes.js";
export { luhn, secretsIn, withoutSecret, type FoundSecret } from "./secretwords.js";
export { KOS_HEADER, DASHBOARD_SENDER, messageIdOf, messageKey, newMessageId, OTHER_WORDS, ownMessageId, type MessageStanding, type HadMessage } from "./messageid.js";
export { CHAT_END, CHAT_HEAD_LOOK, CHAT_HEAD_WORDS, CHAT_LINKS, chatHead, MESSAGE_LOOK, MESSAGE_STATES, MESSAGE_WORDS, messageRow, QUEUED_STORY, type MessageRow, type MessageState, type ChatHeadFace, type ChatHeadRow, type ChatHeadState, type ChatHeadTone, type ChatLink, workingLine, type WorkingLine, type WorkingState, CHAT_ASKS, CHAT_EMPTY_LOOK, CHAT_ROW_LOOK, chatAge, chatEmpty, startsChat, type ChatEmptyRow, chatAgeSaid, MESSAGE_MENU_LOOK, MESSAGE_MENU_WORDS, messageMenu, ownLineState, ownWords, type MessageMenuEntry, type MessageMenuFor, type MessageMenuState } from "./chatpieces.js";
export { askCame, askLeft, DONE_MARK, endUndone, FAILED_MARK, readStepEnd, readStepLine, RUNNING_STEP, STEP_ENDS, STEP_LINE_END, STEP_LINE_TIME, STEP_MARK, STEP_TONES, STEP_WORDS, stepAsked, stepEnd, STEPS_LOOK, stepsChip, stepsShown, stepTime, stepWords, tieAsks, turnFoot, WAITING_ON_YOU, type CallKnown, type StepEnd, type StepSaid, type StepsChip, type StepTone, type StoryStep, type TurnFootState, type StepAsk } from "./steps.js";
export { newTokens, TOKEN_WORDS, tokenCount, tokenFigure, tokenRows, TOKENS_LOOK, TOKENS_NEARLY_FULL, tokenWindow, type ChatTokens, type TokenFigure, type TokenRow, type TokenUse } from "./chattokens.js";
