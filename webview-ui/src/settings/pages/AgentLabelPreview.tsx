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
 * game loop: the characters are the cast's first profile at the workstation
 * of labelPreviewScene.ts, drawn from the office's sprites (and again when the
 * cast's sprites or the furniture catalogue are replaced); the only timers are
 * the Active sample's typing frames and, where it has any, its PC's.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type {
  AgentLabelSetting,
  AgentLabelStatus,
} from '../../../../core/src/agentLabelSetting.js';
import { AGENT_LABEL_STATUSES } from '../../../../core/src/agentLabelSetting.js';
import {
  BUBBLE_SITTING_OFFSET_PX,
  BUBBLE_VERTICAL_OFFSET_PX,
  CHARACTER_SITTING_OFFSET_PX,
  CHARACTER_Z_SORT_OFFSET,
  FURNITURE_ANIM_INTERVAL_SEC,
  HOVERED_OUTLINE_ALPHA,
  LABEL_PREVIEW_ZOOM_DPR_FACTOR,
  TOOL_OVERLAY_GAP_PX,
  TOOL_OVERLAY_VERTICAL_OFFSET,
  TYPE_FRAME_DURATION_SEC,
} from '../../constants.js';
import {
  type AgentLabelFacts,
  type AgentLabelLook,
  agentLabelView,
} from '../../office/agentLabelView.js';
import { AgentLabel } from '../../office/components/AgentLabel.js';
import { getCatalogVersion, subscribeCatalog } from '../../office/layout/furnitureCatalog.js';
import { getCachedSprite, getOutlineSprite } from '../../office/sprites/spriteCache.js';
import {
  BUBBLE_PERMISSION_SPRITE,
  BUBBLE_WAITING_SPRITE,
  getCharacterSprites,
  getCharacterTemplatesVersion,
  subscribeCharacterTemplates,
} from '../../office/sprites/spriteData.js';
import { Direction, type SpriteData, TILE_SIZE } from '../../office/types.js';
import { ChoiceRow } from '../rows.js';
import {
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
  permissionRequest: { label: 'Permission Request', activity: 'Needs approval', dot: 'attention' },
  waitingForInput: { label: 'Waiting for Input', activity: 'Waiting for input', dot: 'attention' },
  done: { label: 'Done', activity: 'Idle', dot: null },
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

/** The cast's first profile: what both samples wear. */
const SAMPLE_PALETTE = 0;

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

export function AgentLabelPreview({ setting }: { setting: AgentLabelSetting }) {
  const [status, setStatus] = useState<AgentLabelStatus>('active');
  const typing = status === 'active';
  // Redraw when the character sprites or the furniture are replaced (the cast
  // arrives or is edited; the assets load or reload).
  const sprites = useSyncExternalStore(subscribeCharacterTemplates, getCharacterTemplatesVersion);
  const catalog = useSyncExternalStore(subscribeCatalog, getCatalogVersion);
  const frame = useFrame(typing, TYPE_FRAME_DURATION_SEC, 2);
  const pcFrame = useFrame(typing, FURNITURE_ANIM_INTERVAL_SEC, labelPreviewPcFrames());
  // The office's PC is on while its agent works at it: the Active sample's.
  const scene = labelPreviewScene(typing, pcFrame);
  const dpr = window.devicePixelRatio || 1;
  const zoom = previewZoom(dpr);

  const facts: AgentLabelFacts = {
    ...SAMPLE_AGENT_LABEL_FACTS,
    status,
    activity: SAMPLE_STATUS[status].activity,
    dot: SAMPLE_STATUS[status].dot,
  };
  const resting = agentLabelView(setting, facts, AT_REST);
  const hovered = agentLabelView(setting, facts, HOVERED);

  // The office's bubbles: a Permission request's over every such agent; the
  // Done checkmark where it is all a Done agent shows (its resting label off).
  const permission = status === 'permissionRequest';
  const restingBubble = permission
    ? BUBBLE_PERMISSION_SPRITE
    : status === 'done' && !resting
      ? BUBBLE_WAITING_SPRITE
      : null;
  const hoveredBubble = permission ? BUBBLE_PERMISSION_SPRITE : null;

  let restingNote: string | null = null;
  if (!resting) restingNote = `No label at rest while ${SAMPLE_STATUS[status].label}.`;
  else if (resting.parts.length === 0) restingNote = 'The resting label has nothing to show.';

  const drawing = { scene, typing, frame, zoom, dpr, redraw: `${sprites}/${catalog}` };
  return (
    <div data-testid="agent-label-preview">
      <div className="flex flex-wrap items-end justify-center gap-x-24 gap-y-12 px-12 pt-8">
        <Sample form="resting" view={resting} facts={facts} bubble={restingBubble} {...drawing} />
        <Sample form="hovered" view={hovered} facts={facts} bubble={hoveredBubble} {...drawing} />
      </div>
      {restingNote && (
        <p
          data-testid="agent-label-preview-note"
          className="m-0 px-12 pt-4 text-sm text-text-muted text-center"
        >
          {restingNote}
        </p>
      )}
      <ChoiceRow
        name="Preview Status"
        description="The status the samples above are shown in."
        value={status}
        options={STATUS_OPTIONS}
        onChange={setStatus}
      />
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
  ...drawing
}: {
  form: 'resting' | 'hovered';
  view: ReturnType<typeof agentLabelView>;
  facts: AgentLabelFacts;
  bubble: SpriteData | null;
} & Drawing) {
  const { zoom, dpr } = drawing;
  // CSS px per sprite px.
  const scale = zoom / dpr;
  const { box, anchor } = stageBox(drawing.scene);
  // Where the office stands the label: TOOL_OVERLAY_GAP_PX from the bubble's
  // top where one shows, else from the sprite's top edge — measured here from
  // the stage's top, in CSS px.
  const labelFoot =
    (Math.min(anchor.y + SPRITE_TOP, bubble ? anchor.y + BUBBLE_FOOT - bubble.length : Infinity) -
      box.top) *
      scale -
    TOOL_OVERLAY_GAP_PX;
  return (
    <div
      data-testid="agent-label-preview-sample"
      data-form={form}
      className="flex flex-col items-center min-w-0 max-w-full"
    >
      {/* In flow over the stage, its foot where the office puts it. */}
      {view && (
        <div
          data-testid="agent-label-preview-label"
          className="relative z-1 max-w-full"
          style={{ marginBottom: -labelFoot }}
        >
          <AgentLabel view={view} facts={facts} />
        </div>
      )}
      <Stage form={form} bubble={bubble} box={box} {...drawing} />
      <span className="pt-4 text-sm text-text-muted">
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
  typing,
  frame,
  zoom,
  dpr,
  redraw,
}: {
  form: 'resting' | 'hovered';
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
    const set = getCharacterSprites(SAMPLE_PALETTE);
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

    // The bubble over everything, its foot one sprite pixel above the sitter's bubble anchor.
    if (bubble) {
      const cached = getCachedSprite(bubble, zoom);
      ctx.drawImage(
        cached,
        Math.round(px(anchor.x) - cached.width / 2),
        py(anchor.y + BUBBLE_FOOT) - cached.height,
      );
    }
    // `redraw` names what the sprites were read from; the effect reads them through the caches.
    void redraw;
  }, [form, bubble, box, scene, typing, frame, zoom, redraw]);
  return (
    <canvas
      ref={ref}
      className="block"
      style={{ width: (box.width * zoom) / dpr, height: (box.height * zoom) / dpr }}
    />
  );
}
