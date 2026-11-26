/**
 * The agent label preview at the top of the Agents page's label section: two
 * sample characters on a patch of floor, one at rest and one hovered, each
 * wearing its agent label as the office would draw it under the current
 * setting, and a status picker under them.
 *
 * The labels come from the office's own rule (`agentLabelView`) and its own
 * label component (`AgentLabel`), fed one fixed set of sample facts, so the
 * preview cannot drift from the office. The whole setting is passed through
 * untouched: the preview reads none of its fields. No office state and no
 * game loop: the characters are the cast's first profile, drawn from the
 * office's sprites (and again when the cast's sprites are replaced); the only
 * timer is the Active sample's typing frames.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type {
  AgentLabelSetting,
  AgentLabelStatus,
} from '../../../../core/src/agentLabelSetting.js';
import { AGENT_LABEL_STATUSES } from '../../../../core/src/agentLabelSetting.js';
import {
  BUBBLE_VERTICAL_OFFSET_PX,
  HOVERED_OUTLINE_ALPHA,
  LABEL_PREVIEW_FLOOR_COLOR,
  LABEL_PREVIEW_FLOOR_COLS,
  LABEL_PREVIEW_FLOOR_PATTERN,
  LABEL_PREVIEW_FLOOR_ROWS,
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
import { getColorizedFloorSprite } from '../../office/floorTiles.js';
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

// The stage, in sprite px: the character's feet at the centre of the floor's
// first row, its sprite's top edge (where the office's label stands) one
// pixel down, room for the hovered sample's outline.
const STAGE_W = LABEL_PREVIEW_FLOOR_COLS * TILE_SIZE;
const SPRITE_TOP = 1;
const ANCHOR_Y = SPRITE_TOP + TOOL_OVERLAY_VERTICAL_OFFSET;
const FLOOR_TOP = ANCHOR_Y - TILE_SIZE / 2;
const STAGE_H = FLOOR_TOP + LABEL_PREVIEW_FLOOR_ROWS * TILE_SIZE;
/** A bubble's foot: one sprite pixel above the office's bubble anchor. */
const BUBBLE_BOTTOM = ANCHOR_Y - BUBBLE_VERTICAL_OFFSET_PX - 1;

/** The office's zoom rule: a whole number of device pixels per sprite pixel. */
function previewZoom(dpr: number): number {
  return Math.max(1, Math.round(LABEL_PREVIEW_ZOOM_DPR_FACTOR * dpr));
}

export function AgentLabelPreview({ setting }: { setting: AgentLabelSetting }) {
  const [status, setStatus] = useState<AgentLabelStatus>('active');
  const typing = status === 'active';
  const frame = useTypingFrame(typing);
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

  return (
    <div data-testid="agent-label-preview">
      <div className="flex flex-wrap items-end justify-center gap-x-24 gap-y-12 px-12 pt-8">
        <Sample
          form="resting"
          view={resting}
          facts={facts}
          bubble={restingBubble}
          typing={typing}
          frame={frame}
          zoom={zoom}
          dpr={dpr}
        />
        <Sample
          form="hovered"
          view={hovered}
          facts={facts}
          bubble={hoveredBubble}
          typing={typing}
          frame={frame}
          zoom={zoom}
          dpr={dpr}
        />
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

/** The typing frame (0 or 1), stepping at the office's pace while `on`. */
function useTypingFrame(on: boolean): number {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setFrame((f) => (f + 1) % 2), TYPE_FRAME_DURATION_SEC * 1000);
    return () => clearInterval(timer);
  }, [on]);
  return frame;
}

function Sample({
  form,
  view,
  facts,
  bubble,
  typing,
  frame,
  zoom,
  dpr,
}: {
  form: 'resting' | 'hovered';
  view: ReturnType<typeof agentLabelView>;
  facts: AgentLabelFacts;
  bubble: SpriteData | null;
  typing: boolean;
  frame: number;
  zoom: number;
  dpr: number;
}) {
  // CSS px per sprite px.
  const scale = zoom / dpr;
  const bubbleCanvas = bubble ? getCachedSprite(bubble, zoom) : null;
  const bubbleH = bubbleCanvas ? bubbleCanvas.height / dpr : 0;
  return (
    <div
      data-testid="agent-label-preview-sample"
      data-form={form}
      className="flex flex-col items-center min-w-0 max-w-full"
    >
      {/* In flow, bottom up, at the office's offsets: the bubble's foot at its
          anchor over the head; the label TOOL_OVERLAY_GAP_PX from the bubble's
          top where one shows (always above the sprite's), else from the
          sprite's top edge. */}
      {view && (
        <div
          data-testid="agent-label-preview-label"
          className="relative max-w-full"
          style={{
            marginBottom: bubbleCanvas
              ? TOOL_OVERLAY_GAP_PX
              : TOOL_OVERLAY_GAP_PX - SPRITE_TOP * scale,
          }}
        >
          <AgentLabel view={view} facts={facts} />
        </div>
      )}
      {bubbleCanvas && (
        <div
          className="relative z-1"
          style={{ height: bubbleH, marginBottom: -BUBBLE_BOTTOM * scale }}
        >
          <SpriteCanvas source={bubbleCanvas} dpr={dpr} />
        </div>
      )}
      <Stage hovered={form === 'hovered'} typing={typing} frame={frame} zoom={zoom} dpr={dpr} />
      <span className="pt-4 text-sm text-text-muted">
        {form === 'hovered' ? 'Hovered' : 'At rest'}
      </span>
    </div>
  );
}

/** A cached sprite canvas copied into the DOM at its device-pixel size. */
function SpriteCanvas({ source, dpr }: { source: HTMLCanvasElement; dpr: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    ctx?.drawImage(source, 0, 0);
  }, [source]);
  return (
    <canvas
      ref={ref}
      className="block"
      style={{ width: source.width / dpr, height: source.height / dpr }}
    />
  );
}

/** The patch of floor and the sample character standing on it, facing out. */
function Stage({
  hovered,
  typing,
  frame,
  zoom,
  dpr,
}: {
  hovered: boolean;
  typing: boolean;
  frame: number;
  zoom: number;
  dpr: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  // Redraw when the character sprites are replaced (the cast arrives or is edited).
  const sprites = useSyncExternalStore(subscribeCharacterTemplates, getCharacterTemplatesVersion);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = STAGE_W * zoom;
    canvas.height = STAGE_H * zoom;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const tile = getCachedSprite(
      getColorizedFloorSprite(LABEL_PREVIEW_FLOOR_PATTERN, LABEL_PREVIEW_FLOOR_COLOR),
      zoom,
    );
    for (let row = 0; row < LABEL_PREVIEW_FLOOR_ROWS; row++) {
      for (let col = 0; col < LABEL_PREVIEW_FLOOR_COLS; col++) {
        ctx.drawImage(tile, col * TILE_SIZE * zoom, (FLOOR_TOP + row * TILE_SIZE) * zoom);
      }
    }

    // As the office draws a character: typing where it stands (a builder's
    // pose), else standing; a hovered one with its faint outline.
    const set = getCharacterSprites(SAMPLE_PALETTE);
    const pose = typing ? set.typing[Direction.DOWN][frame] : set.walk[Direction.DOWN][1];
    const sprite = getCachedSprite(pose, zoom);
    const x = Math.round((STAGE_W / 2) * zoom - sprite.width / 2);
    const y = ANCHOR_Y * zoom - sprite.height;
    if (hovered) {
      ctx.save();
      ctx.globalAlpha = HOVERED_OUTLINE_ALPHA;
      ctx.drawImage(getCachedSprite(getOutlineSprite(pose), zoom), x - zoom, y - zoom);
      ctx.restore();
    }
    ctx.drawImage(sprite, x, y);
  }, [hovered, typing, frame, zoom, sprites]);
  return (
    <canvas
      ref={ref}
      className="block"
      style={{ width: (STAGE_W * zoom) / dpr, height: (STAGE_H * zoom) / dpr }}
    />
  );
}
