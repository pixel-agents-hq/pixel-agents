/**
 * The agent label preview at the top of the Agent Labels page: two sample
 * characters seated at their desks, one at rest and one hovered, each wearing
 * its agent label as the office would draw it under the current setting, and
 * a status picker under them.
 *
 * The labels come from the office's own rule (`agentLabelView`) and its own
 * label component (`AgentLabel`), fed one fixed set of sample facts, so the
 * preview cannot drift from the office. The whole setting is passed through
 * untouched: the preview reads none of its fields. No office state and no
 * game loop: the characters are one of the cast, drawn at random each time
 * the page opens (`labelPreviewCharacter`), at the workstation
 * of labelPreviewScene.ts, drawn from the office's sprites (and again when the
 * cast's sprites or the furniture catalogue are replaced); the only timers are
 * the Active sample's typing frames and, where it has any, its PC's.
 */

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import type {
  AgentLabelSetting,
  AgentLabelStatus,
} from '../../../../core/src/agentLabelSetting.js';
import {
  AGENT_LABEL_PARTS,
  AGENT_LABEL_SIZES,
  AGENT_LABEL_STATUSES,
  DEFAULT_AGENT_LABEL,
} from '../../../../core/src/agentLabelSetting.js';
import { Button } from '../../components/ui/Button.js';
import {
  AGENT_ACTIVITY_TEXT,
  BUBBLE_SITTING_OFFSET_PX,
  BUBBLE_VERTICAL_OFFSET_PX,
  CHARACTER_SITTING_OFFSET_PX,
  CHARACTER_Z_SORT_OFFSET,
  FURNITURE_ANIM_INTERVAL_SEC,
  HOVERED_OUTLINE_ALPHA,
  LABEL_PREVIEW_NOTE_GAP_PX,
  LABEL_PREVIEW_NOTE_MAX_WIDTH_PX,
  LABEL_PREVIEW_ZOOM_DPR_FACTOR,
  TOOL_OVERLAY_GAP_PX,
  TOOL_OVERLAY_VERTICAL_OFFSET,
  TYPE_FRAME_DURATION_SEC,
} from '../../constants.js';
import {
  type AgentLabelFacts,
  type AgentLabelLook,
  agentLabelView,
  speechBubbleShown,
} from '../../office/agentLabelView.js';
import { AgentLabel } from '../../office/components/AgentLabel.js';
import { getCatalogVersion, subscribeCatalog } from '../../office/layout/furnitureCatalog.js';
import { getCachedSprite, getOutlineSprite } from '../../office/sprites/spriteCache.js';
import {
  BUBBLE_PERMISSION_SPRITE,
  BUBBLE_WAITING_SPRITE,
  getCharacterSprites,
  getCharacterTemplatesVersion,
  getLoadedCharacterCount,
  subscribeCharacterTemplates,
} from '../../office/sprites/spriteData.js';
import { Direction, type SpriteData, TILE_SIZE } from '../../office/types.js';
import {
  labelPreviewCharacter,
  labelPreviewPcFrames,
  type LabelPreviewScene,
  labelPreviewScene,
} from './labelPreviewScene.js';

/**
 * The samples' facts: one of each, so every part of a label has something to
 * show (a Directory, a Nickname, a worktree branch, a team role, a gauge half
 * used). The status, and what follows from it, is the picker's.
 */
const SAMPLE_AGENT_LABEL_FACTS: Omit<AgentLabelFacts, 'status' | 'activity' | 'dot'> = {
  isSubagent: false,
  teamRole: { text: 'LEAD', lead: true },
  directory: 'my-app',
  nickname: 'Scout',
  characterName: null,
  branch: 'fix-login',
  gauge: { tokens: 100_000, maxTokens: 200_000 },
  checkmarkShowing: false,
};

/** Each status as the picker names it, and what a sample in it says and shows. */
const SAMPLE_STATUS: Record<
  AgentLabelStatus,
  { label: string; activity: string; dot: AgentLabelFacts['dot'] }
> = {
  active: { label: 'Active', activity: 'Editing App.tsx', dot: 'active' },
  permissionRequest: {
    label: 'Permission Request',
    activity: AGENT_ACTIVITY_TEXT.needsApproval,
    dot: 'attention',
  },
  waitingForInput: {
    label: 'Waiting for Input',
    activity: AGENT_ACTIVITY_TEXT.waitingForInput,
    dot: 'attention',
  },
  done: { label: 'Done', activity: AGENT_ACTIVITY_TEXT.idle, dot: null },
};

const STATUS_OPTIONS = AGENT_LABEL_STATUSES.map((value) => ({
  value,
  label: SAMPLE_STATUS[value].label,
}));

const AT_REST: AgentLabelLook = {
  hovered: false,
  selected: false,
  subagentHovered: false,
  editing: false,
};
const HOVERED: AgentLabelLook = { ...AT_REST, hovered: true };

// The stage, in sprite px, as the office places a seated character: its
// sprite's bottom CHARACTER_SITTING_OFFSET_PX below its anchor (the seat
// tile's centre), the label standing at the sprite's top edge and a bubble's
// foot one pixel above its sitting anchor.
/** The character's sprite height (the cast's sheets are all one size). */
const CHARACTER_H = TOOL_OVERLAY_VERTICAL_OFFSET;
const CHARACTER_W = TILE_SIZE;
/** Room round the character for the hovered sample's outline. */
const OUTLINE_PAD = 1;
/** The sprite's top edge, relative to the anchor. */
const SPRITE_TOP = CHARACTER_SITTING_OFFSET_PX - CHARACTER_H;
/** A bubble's foot, relative to the anchor: one sprite pixel above where the office anchors a sitter's bubble. */
const BUBBLE_FOOT = BUBBLE_SITTING_OFFSET_PX - BUBBLE_VERTICAL_OFFSET_PX - 1;
const BUBBLE_H = Math.max(BUBBLE_PERMISSION_SPRITE.length, BUBBLE_WAITING_SPRITE.length);

/** The stage's box in scene sprite px: the workstation's pieces, the character
 *  with its outline, and the room a bubble takes over its head. */
interface StageBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function stageBox(scene: LabelPreviewScene | null): {
  box: StageBox;
  anchor: { x: number; y: number };
} {
  const anchor = scene ? { x: scene.seat.x, y: scene.seat.y } : { x: CHARACTER_W / 2, y: 0 };
  let left = anchor.x - CHARACTER_W / 2 - OUTLINE_PAD;
  let right = anchor.x + CHARACTER_W / 2 + OUTLINE_PAD;
  let top = Math.min(anchor.y + SPRITE_TOP - OUTLINE_PAD, anchor.y + BUBBLE_FOOT - BUBBLE_H);
  let bottom = anchor.y + CHARACTER_SITTING_OFFSET_PX + OUTLINE_PAD;
  for (const piece of scene?.furniture ?? []) {
    left = Math.min(left, piece.x);
    right = Math.max(right, piece.x + (piece.sprite[0]?.length ?? 0));
    top = Math.min(top, piece.y);
    bottom = Math.max(bottom, piece.y + piece.sprite.length);
  }
  return { box: { left, top, width: right - left, height: bottom - top }, anchor };
}

/** The office's zoom rule: a whole number of device pixels per sprite pixel. */
function previewZoom(dpr: number): number {
  return Math.max(1, Math.round(LABEL_PREVIEW_ZOOM_DPR_FACTOR * dpr));
}

/** The resting sample's line where the rule gives it no label in `status`. */
function noLabelNote(status: AgentLabelStatus): string {
  return `No label at rest while ${SAMPLE_STATUS[status].label}.`;
}
/** Its line where the label it would show has no part to show. */
const NOTHING_TO_SHOW_NOTE = 'The resting label has nothing to show.';
/** Every line the resting sample can show, whatever the setting. */
const EVERY_NOTE = [...AGENT_LABEL_STATUSES.map(noLabelNote), NOTHING_TO_SHOW_NOTE];

/** The setting whose labels are the largest any setting gives: every part in
 *  both forms, the largest size, a label at rest in every status and the
 *  permission bubble on (a label standing on it stands highest). The preview's
 *  room is measured off the labels it gives, so no setting resizes it. */
const LARGEST_AGENT_LABEL: AgentLabelSetting = {
  ...DEFAULT_AGENT_LABEL,
  resting: { statuses: [...AGENT_LABEL_STATUSES], parts: [...AGENT_LABEL_PARTS] },
  hovered: { parts: [...AGENT_LABEL_PARTS] },
  size: AGENT_LABEL_SIZES[AGENT_LABEL_SIZES.length - 1],
  permissionBubble: true,
};

/** What a sample shows in one status: its facts, each form's label and bubble,
 *  and the line under the samples, if any. */
function samplesIn(setting: AgentLabelSetting, status: AgentLabelStatus) {
  const facts: AgentLabelFacts = {
    ...SAMPLE_AGENT_LABEL_FACTS,
    status,
    activity: SAMPLE_STATUS[status].activity,
    dot: SAMPLE_STATUS[status].dot,
  };
  const resting = agentLabelView(setting, facts, AT_REST);
  const hovered = agentLabelView(setting, facts, HOVERED);
  // The office's bubbles: the "…" over every agent in a Permission request
  // or waiting for input while the permission bubble switch is on; the Done
  // checkmark where it is all a Done agent shows (its resting label off).
  const permission =
    (status === 'permissionRequest' && speechBubbleShown(setting, 'permission')) ||
    (status === 'waitingForInput' && speechBubbleShown(setting, 'waitingForInput'));
  const restingBubble = permission
    ? BUBBLE_PERMISSION_SPRITE
    : status === 'done' && !resting
      ? BUBBLE_WAITING_SPRITE
      : null;
  const hoveredBubble = permission ? BUBBLE_PERMISSION_SPRITE : null;
  let note: string | null = null;
  if (!resting) note = noLabelNote(status);
  else if (resting.parts.length === 0) note = NOTHING_TO_SHOW_NOTE;
  return {
    facts,
    note,
    resting: { view: resting, bubble: restingBubble },
    hovered: { view: hovered, bubble: hoveredBubble },
  };
}

type Form = 'resting' | 'hovered';

/** The resting sample's line (and its hidden copy, measured for the room it takes). */
const NOTE_CLASS = 'm-0 text-sm text-text-muted text-center leading-tight';
const FORMS: readonly Form[] = ['resting', 'hovered'];

/**
 * Where the office stands a label's foot over a seated sample, in CSS px below
 * the stage's top: TOOL_OVERLAY_GAP_PX from the bubble's top where one shows,
 * else from the sprite's top edge.
 */
function labelFoot(
  box: StageBox,
  anchor: { x: number; y: number },
  bubble: SpriteData | null,
  scale: number,
): number {
  const top = Math.min(
    anchor.y + SPRITE_TOP,
    bubble ? anchor.y + BUBBLE_FOOT - bubble.length : Infinity,
  );
  return (top - box.top) * scale - TOOL_OVERLAY_GAP_PX;
}

/**
 * The preview, pinned at the top of the page while the rows under it scroll
 * (its own background and a rule under it): the samples, and the status
 * picker on one line. Where the resting sample shows no label, a line says so
 * where its label would stand. Its size is fixed: each sample's head room and
 * column are reserved for the largest label (or line) ANY setting gives in any
 * status — measured off hidden copies of the office's own label under
 * LARGEST_AGENT_LABEL — so neither the setting nor the status moves the
 * samples or the rows under them.
 */
export function AgentLabelPreview({ setting }: { setting: AgentLabelSetting }) {
  const [status, setStatus] = useState<AgentLabelStatus>('active');
  const typing = status === 'active';
  // Who both samples are: one of the office's characters, drawn once per
  // opening of the page (the same one while it stays open).
  const [pick] = useState(Math.random);
  // Redraw when the character sprites or the furniture are replaced (the cast
  // arrives or is edited; the assets load or reload).
  const sprites = useSyncExternalStore(subscribeCharacterTemplates, getCharacterTemplatesVersion);
  const catalog = useSyncExternalStore(subscribeCatalog, getCatalogVersion);
  const palette = labelPreviewCharacter(pick, getLoadedCharacterCount());
  const frame = useFrame(typing, TYPE_FRAME_DURATION_SEC, 2);
  const pcFrame = useFrame(typing, FURNITURE_ANIM_INTERVAL_SEC, labelPreviewPcFrames());
  // The office's PC is on while its agent works at it: the Active sample's.
  const scene = labelPreviewScene(typing, pcFrame);
  const dpr = window.devicePixelRatio || 1;
  const zoom = previewZoom(dpr);
  const scale = zoom / dpr;
  const { box, anchor } = stageBox(scene);

  const shown = samplesIn(setting, status);
  // The largest labels, one per status (the status changes the activity's
  // words and the dot, so the widest is any of them), and every line.
  const largest = AGENT_LABEL_STATUSES.map((s) => samplesIn(LARGEST_AGENT_LABEL, s));
  const labelRefs = useRef<Array<HTMLElement | null>>([]);
  const noteRefs = useRef<Array<HTMLElement | null>>([]);
  const [room, setRoom] = useState({ labelWidth: 0, labelHeight: 0, noteHeight: 0 });
  useLayoutEffect(() => {
    // Before the first paint, so the reserved room is there from the start.
    const measure = () => {
      const most = (els: Array<HTMLElement | null>, of: (el: HTMLElement) => number) =>
        Math.max(0, ...els.map((el) => (el ? of(el) : 0)));
      const next = {
        // Whole pixels, rounded up: a column a fraction narrower than its
        // label would truncate it.
        labelWidth: most(labelRefs.current, (el) => Math.ceil(el.getBoundingClientRect().width)),
        labelHeight: most(labelRefs.current, (el) => Math.ceil(el.getBoundingClientRect().height)),
        noteHeight: most(noteRefs.current, (el) => Math.ceil(el.getBoundingClientRect().height)),
      };
      setRoom((prev) =>
        prev.labelWidth === next.labelWidth &&
        prev.labelHeight === next.labelHeight &&
        prev.noteHeight === next.noteHeight
          ? prev
          : next,
      );
    };
    measure();
    // The copies never change; a font arriving late resizes them.
    const observer = new ResizeObserver(measure);
    for (const el of [...labelRefs.current, ...noteRefs.current]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // The head room over the stage: the largest label standing where the office
  // puts it in the status that lifts it most (on the permission bubble), or
  // the longest line; the same for both samples.
  const headRoom = Math.max(
    0,
    room.noteHeight + LABEL_PREVIEW_NOTE_GAP_PX,
    ...largest.map(
      (sample) => room.labelHeight - labelFoot(box, anchor, sample.hovered.bubble, scale),
    ),
  );
  // Each sample's column: its stage, the widest label, or the line's widest.
  const columnWidth = Math.max(
    (box.width * zoom) / dpr,
    room.labelWidth,
    LABEL_PREVIEW_NOTE_MAX_WIDTH_PX,
  );

  const drawing = { scene, palette, typing, frame, zoom, dpr, redraw: `${sprites}/${catalog}` };
  return (
    <div
      data-testid="agent-label-preview"
      className="sticky top-0 z-2 bg-bg border-b-2 border-border"
    >
      {/* Side by side in both forms: where two columns do not fit (a phone)
          both narrow alike and a long label truncates as the office's does. */}
      <div className="flex items-end justify-center gap-x-24 px-12">
        {FORMS.map((form) => (
          <Sample
            key={form}
            form={form}
            view={shown[form].view}
            facts={shown.facts}
            bubble={shown[form].bubble}
            note={form === 'resting' ? shown.note : null}
            headRoom={headRoom}
            width={columnWidth}
            foot={labelFoot(box, anchor, shown[form].bubble, scale)}
            box={box}
            {...drawing}
          />
        ))}
      </div>
      <div
        role="radiogroup"
        aria-label="Preview Status"
        className="flex flex-wrap justify-center gap-4 px-12 pt-2 pb-4"
      >
        {STATUS_OPTIONS.map((option) => (
          <Button
            key={option.value}
            role="radio"
            aria-checked={option.value === status}
            variant={option.value === status ? 'active' : 'default'}
            size="sm"
            onClick={() => setStatus(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {/* The hidden copies the room is measured off: out of flow, out of the
          accessibility tree, never seen. */}
      <div aria-hidden="true" className="absolute left-0 top-0 w-0 h-0 overflow-hidden invisible">
        {largest.map((sample, i) => (
          <div
            key={sample.facts.status}
            ref={(el) => {
              labelRefs.current[i] = el;
            }}
            className="w-max"
          >
            {sample.hovered.view && <AgentLabel view={sample.hovered.view} facts={sample.facts} />}
          </div>
        ))}
        {EVERY_NOTE.map((note, i) => (
          <p
            key={note}
            ref={(el) => {
              noteRefs.current[i] = el;
            }}
            className={NOTE_CLASS}
            style={{ width: LABEL_PREVIEW_NOTE_MAX_WIDTH_PX }}
          >
            {note}
          </p>
        ))}
      </div>
    </div>
  );
}

/** A frame counter (0 … count − 1), stepping every `intervalSec` while `on` and there is more than one frame. */
function useFrame(on: boolean, intervalSec: number, count: number): number {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!on || count < 2) return;
    const timer = setInterval(() => setFrame((f) => (f + 1) % count), intervalSec * 1000);
    return () => clearInterval(timer);
  }, [on, intervalSec, count]);
  return frame;
}

interface Drawing {
  scene: LabelPreviewScene | null;
  /** The character both samples wear: its place in the cast. */
  palette: number;
  typing: boolean;
  frame: number;
  zoom: number;
  dpr: number;
  /** The character sprites' and the furniture catalogue's versions: a change redraws. */
  redraw: string;
}

function Sample({
  form,
  view,
  facts,
  bubble,
  note,
  headRoom,
  width,
  foot,
  box,
  ...drawing
}: {
  form: Form;
  view: ReturnType<typeof agentLabelView>;
  facts: AgentLabelFacts;
  bubble: SpriteData | null;
  /** The line saying why the sample shows no label, where its label would stand. */
  note: string | null;
  /** The room kept over the stage for the label (CSS px), whatever the setting and status. */
  headRoom: number;
  /** Its column's width (CSS px), whatever the setting and status; narrower
   *  where the page is, the label then truncating as the office's does. */
  width: number;
  /** Where the label's foot stands, in CSS px below the stage's top. */
  foot: number;
  box: StageBox;
} & Drawing) {
  return (
    <div
      data-testid="agent-label-preview-sample"
      data-form={form}
      className="flex flex-col items-center min-w-0 max-w-full"
      style={{ width }}
    >
      {/* In flow over the stage, its foot where the office puts it. */}
      <div
        className="flex flex-col justify-end items-center max-w-full"
        style={{ minHeight: headRoom }}
      >
        {view && (
          <div
            data-testid="agent-label-preview-label"
            // Its box no wider than the column: where the column is narrower
            // than the label (a phone), the label's lines truncate as the
            // office's do past its widest, never overflowing sideways.
            className="relative z-1 max-w-full [&_[data-testid=agent-label-box]]:max-w-full"
            style={{ marginBottom: -foot }}
          >
            <AgentLabel view={view} facts={facts} />
          </div>
        )}
        {note && (
          <p
            data-testid="agent-label-preview-note"
            className={NOTE_CLASS}
            style={{
              maxWidth: LABEL_PREVIEW_NOTE_MAX_WIDTH_PX,
              marginBottom: LABEL_PREVIEW_NOTE_GAP_PX,
            }}
          >
            {note}
          </p>
        )}
      </div>
      <Stage form={form} bubble={bubble} box={box} {...drawing} />
      <span className="text-sm text-text-muted leading-tight">
        {form === 'hovered' ? 'Hovered' : 'At rest'}
      </span>
    </div>
  );
}

/**
 * The workstation and the sample character seated at it, facing out, drawn
 * as the office draws them: every piece and the character sorted by depth
 * (`zY`; a sitter by the bottom of its tile), the character typing while
 * Active and resting in its seated frame otherwise, a hovered one with its
 * faint outline, and the bubble over its head. With no workstation (no
 * furniture loaded) it is the character alone.
 */
function Stage({
  form,
  bubble,
  box,
  scene,
  palette,
  typing,
  frame,
  zoom,
  dpr,
  redraw,
}: {
  form: Form;
  bubble: SpriteData | null;
  box: StageBox;
} & Drawing) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = box.width * zoom;
    canvas.height = box.height * zoom;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Scene sprite px → this canvas's device px.
    const px = (x: number) => (x - box.left) * zoom;
    const py = (y: number) => (y - box.top) * zoom;

    const dir = scene?.seat.dir ?? Direction.DOWN;
    const anchor = scene?.seat ?? { x: CHARACTER_W / 2, y: 0 };
    const set = getCharacterSprites(palette);
    const pose = typing ? set.typing[dir][frame % 2] : set.seated[dir];
    const sprite = getCachedSprite(pose, zoom);
    const x = Math.round(px(anchor.x) - sprite.width / 2);
    const y = Math.round(py(anchor.y + CHARACTER_SITTING_OFFSET_PX) - sprite.height);

    const drawables: Array<{ zY: number; draw: () => void }> = [];
    for (const piece of scene?.furniture ?? []) {
      const cached = getCachedSprite(piece.sprite, zoom);
      drawables.push({
        zY: piece.zY,
        draw: () => {
          if (!piece.mirrored) {
            ctx.drawImage(cached, px(piece.x), py(piece.y));
            return;
          }
          ctx.save();
          ctx.translate(px(piece.x) + cached.width, py(piece.y));
          ctx.scale(-1, 1);
          ctx.drawImage(cached, 0, 0);
          ctx.restore();
        },
      });
    }
    drawables.push({
      zY: anchor.y + TILE_SIZE / 2 + CHARACTER_Z_SORT_OFFSET,
      draw: () => {
        if (form === 'hovered') {
          ctx.save();
          ctx.globalAlpha = HOVERED_OUTLINE_ALPHA;
          ctx.drawImage(getCachedSprite(getOutlineSprite(pose), zoom), x - zoom, y - zoom);
          ctx.restore();
        }
        ctx.drawImage(sprite, x, y);
      },
    });
    drawables.sort((a, b) => a.zY - b.zY);
    for (const d of drawables) d.draw();

    // `redraw` names what the sprites were read from; the effect reads them through the caches.
    void redraw;
  }, [form, box, scene, palette, typing, frame, zoom, redraw]);

  // The bubble, over the label as the office stacks it, its foot one sprite
  // pixel above the sitter's bubble anchor; on a canvas of its own.
  const bubbleRef = useRef<HTMLCanvasElement>(null);
  const cachedBubble = bubble ? getCachedSprite(bubble, zoom) : null;
  useEffect(() => {
    const canvas = bubbleRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !cachedBubble) return;
    canvas.width = cachedBubble.width;
    canvas.height = cachedBubble.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(cachedBubble, 0, 0);
  }, [cachedBubble]);
  const anchor = scene?.seat ?? { x: CHARACTER_W / 2, y: 0 };
  return (
    <div className="relative">
      <canvas
        ref={ref}
        className="block"
        style={{ width: (box.width * zoom) / dpr, height: (box.height * zoom) / dpr }}
      />
      {cachedBubble && (
        <canvas
          ref={bubbleRef}
          data-testid="agent-label-preview-bubble"
          data-bubble={bubble === BUBBLE_PERMISSION_SPRITE ? 'permission' : 'waiting'}
          className="absolute z-2 block"
          style={{
            left: Math.round((anchor.x - box.left) * zoom - cachedBubble.width / 2) / dpr,
            top: ((anchor.y + BUBBLE_FOOT - box.top) * zoom - cachedBubble.height) / dpr,
            width: cachedBubble.width / dpr,
            height: cachedBubble.height / dpr,
          }}
        />
      )}
    </div>
  );
}
