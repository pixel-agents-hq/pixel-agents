import { Fragment, useEffect, useLayoutEffect, useRef } from 'react';

import type {
  AgentLabelSetting,
  AgentLabelStatus,
} from '../../../../core/src/agentLabelSetting.js';
import {
  BUBBLE_FADE_DURATION_SEC,
  BUBBLE_SITTING_OFFSET_PX,
  BUBBLE_VERTICAL_OFFSET_PX,
  CHARACTER_SITTING_OFFSET_PX,
  MESSAGE_BUBBLE_FONT_SIZE_PX,
  MESSAGE_BUBBLE_MAX_WIDTH_PX,
  OVERLAY_BUBBLE_Z_INDEX,
  OVERLAY_LABEL_SELECTED_Z_INDEX,
  OVERLAY_LABEL_Z_INDEX,
  TOOL_OVERLAY_GAP_PX,
  TOOL_OVERLAY_VERTICAL_OFFSET,
} from '../../constants.js';
import type { SubagentCharacter } from '../../hooks/useExtensionMessages.js';
import { useFrameTick } from '../../hooks/useFrameTick.js';
import {
  type AgentLabelFacts,
  agentLabelView,
  speechBubbleKind,
  speechBubbleShown,
} from '../agentLabelView.js';
import type { OfficeState } from '../engine/officeState.js';
import { overlayProjection } from '../projection.js';
import { getCachedSprite } from '../sprites/spriteCache.js';
import { BUBBLE_PERMISSION_SPRITE, BUBBLE_WAITING_SPRITE } from '../sprites/spriteData.js';
import type { Character, ToolActivity } from '../types.js';
import { CharacterState } from '../types.js';
import { AgentLabel } from './AgentLabel.js';

// A finished turn (Stop) shows ONLY the checkmark bubble (the label falls
// through to its normal idle text); going idle waiting on the user
// (Notification(idle_prompt)) surfaces this label and the "…" bubble.
// Driven by Character.waitingAwaitingInput.
const WAITING_INPUT_ACTIVITY_TEXT = 'Waiting for input';

interface ToolOverlayProps {
  officeState: OfficeState;
  agents: number[];
  agentTools: Record<number, ToolActivity[]>;
  subagentTools: Record<number, Record<string, ToolActivity[]>>;
  subagentCharacters: SubagentCharacter[];
  containerRef: React.RefObject<HTMLDivElement | null>;
  zoom: number;
  panRef: React.RefObject<{ x: number; y: number }>;
  onCloseAgent: (id: number) => void;
  /** How labels are shown (Settings → Agents). */
  agentLabel: AgentLabelSetting;
  /** The layout editor is open: resting labels are hidden. */
  editing: boolean;
  /** The name of the character a palette wears (the cast's), for the name part. */
  characterNameOf: (palette: number) => string | undefined;
}

/** Derive a short human-readable activity string from tools/status */
function getActivityText(
  agentId: number,
  agentTools: Record<number, ToolActivity[]>,
  isActive: boolean,
  bubbleType: 'permission' | 'waiting' | null,
  waitingAwaitingInput: boolean,
): string {
  if (bubbleType === 'permission') return 'Needs approval';
  // Only the idle case ("Waiting for input") gets a dedicated label. A finished
  // turn (Stop, waitingAwaitingInput=false) falls through so the checkmark alone
  // signals "done", same as the original behavior.
  if (bubbleType === 'waiting' && waitingAwaitingInput) return WAITING_INPUT_ACTIVITY_TEXT;

  const tools = agentTools[agentId];
  if (tools && tools.length > 0) {
    // Find the latest non-done tool
    const activeTool = [...tools].reverse().find((t) => !t.done);
    if (activeTool) {
      if (activeTool.permissionWait) return 'Needs approval';
      return activeTool.status;
    }
    // All tools done but agent still active (mid-turn) — keep showing last tool status
    if (isActive) {
      const lastTool = tools[tools.length - 1];
      if (lastTool) return lastTool.status;
    }
  }

  return 'Idle';
}

/** What the label over character `id` is about, as the label rule reads it. */
function labelFactsOf(
  id: number,
  ch: Character,
  isSelected: boolean,
  agentTools: Record<number, ToolActivity[]>,
  subagentTools: Record<number, Record<string, ToolActivity[]>>,
  subagentCharacters: SubagentCharacter[],
  characterNameOf: (palette: number) => string | undefined,
): AgentLabelFacts {
  const isSub = ch.isSubagent;
  const hasWaitingBubble = ch.bubbleType === 'waiting';
  const subHasPermission = isSub && ch.bubbleType === 'permission';
  let activity: string;
  if (hasWaitingBubble && ch.waitingAwaitingInput) {
    // Idle, waiting on the user -> dedicated label. A finished turn (Stop)
    // shows only the checkmark and falls through to the normal idle text.
    activity = WAITING_INPUT_ACTIVITY_TEXT;
  } else if (isSub) {
    if (subHasPermission) {
      activity = 'Needs approval';
    } else {
      // Hover shows the subtask title; SELECTING the sub reveals its live
      // tool activity (watched sub-agents stream it via subagentToolStart).
      const sub = subagentCharacters.find((s) => s.id === id);
      const rows = sub ? subagentTools[sub.parentAgentId]?.[sub.parentToolId] : undefined;
      const activeRow = isSelected && rows ? [...rows].reverse().find((t) => !t.done) : undefined;
      activity = activeRow?.status ?? (sub?.label || 'Subtask');
    }
  } else {
    activity = getActivityText(
      id,
      agentTools,
      ch.isActive,
      ch.bubbleType,
      ch.waitingAwaitingInput ?? false,
    );
  }

  const tools = agentTools[id];
  const hasPermission = subHasPermission || !!tools?.some((t) => t.permissionWait && !t.done);
  const hasActiveTools = tools?.some((t) => !t.done);
  let dot: AgentLabelFacts['dot'] = null;
  if (hasPermission || hasWaitingBubble) dot = 'attention';
  else if (ch.isActive && hasActiveTools) dot = 'active';

  // The glossary's status. Waiting for input lasts until the next turn (the
  // bubble's fade doesn't end it); an agent that never took a turn is Done.
  let status: AgentLabelStatus = 'done';
  if (hasPermission || ch.bubbleType === 'permission') status = 'permissionRequest';
  else if (ch.isActive) status = 'active';
  else if (ch.waitingAwaitingInput) status = 'waitingForInput';

  const teamRole = ch.isTeamLead ? 'LEAD' : ch.agentName || null;
  return {
    status,
    isSubagent: isSub,
    activity,
    dot,
    teamRole: teamRole ? { text: teamRole, lead: !!ch.isTeamLead } : null,
    directory: ch.directoryName || null,
    nickname: ch.nickname || null,
    characterName: characterNameOf(ch.palette) || null,
    branch: ch.worktree?.branch ?? null,
    // Every agent gets one — lead, teammate, adopted, headless — as soon as the
    // server reports its context (a cleared session's 0 included: a full
    // gauge). Sub-agents never do: no session of their own, nothing reported.
    gauge:
      !isSub && ch.contextReported === true
        ? { tokens: ch.contextTokens, maxTokens: ch.maxContextTokens }
        : null,
    checkmarkShowing: hasWaitingBubble && !ch.waitingAwaitingInput,
  };
}

/** A speech-bubble sprite blitted into a DOM canvas. Bubbles live in the DOM
 *  (not the office canvas) so they can stack ABOVE the status label panels —
 *  canvas content can never out-paint the DOM overlay. */
function OverlayBubble({ cached, dpr }: { cached: HTMLCanvasElement; dpr: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = cached.width;
    canvas.height = cached.height;
    canvas.getContext('2d')?.drawImage(cached, 0, 0);
  }, [cached]);
  return (
    <canvas
      ref={canvasRef}
      className="block"
      style={{ width: cached.width / dpr, height: cached.height / dpr }}
    />
  );
}

/** A Message's gist as a speech bubble: text in a pixel panel, wrapping at
 *  MESSAGE_BUBBLE_MAX_WIDTH_PX. Its height goes in `heights` whenever the
 *  text changes (the label above it needs it), and leaves with it. */
function GistBubble({
  text,
  id,
  heights,
}: {
  text: string;
  id: number;
  heights: Map<number, number>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) heights.set(id, ref.current.offsetHeight);
  }, [text, id, heights]);
  useEffect(() => () => void heights.delete(id), [id, heights]);
  return (
    <div
      ref={ref}
      className="pixel-panel px-6 pt-2 pb-4 leading-none w-max"
      style={{ maxWidth: MESSAGE_BUBBLE_MAX_WIDTH_PX, fontSize: MESSAGE_BUBBLE_FONT_SIZE_PX }}
    >
      {text}
    </div>
  );
}

export function ToolOverlay({
  officeState,
  agents,
  agentTools,
  subagentTools,
  subagentCharacters,
  containerRef,
  zoom,
  panRef,
  onCloseAgent,
  agentLabel,
  editing,
  characterNameOf,
}: ToolOverlayProps) {
  useFrameTick();
  // Each shown gist bubble's height (CSS px), measured when its text changes:
  // the label stacks above it (a frame late after a change).
  const gistHeights = useRef(new Map<number, number>());

  const el = containerRef.current;
  if (!el) return null;
  // dpr is also needed to size the bubble canvases in CSS px (OverlayBubble).
  const dpr = window.devicePixelRatio || 1;
  const project = overlayProjection(
    officeState.getLayout(),
    el.getBoundingClientRect(),
    zoom,
    panRef.current,
    dpr,
  );

  const selectedId = officeState.selectedAgentId;
  const hoveredId = officeState.hoveredAgentId;
  // Hovering a sub-agent swaps its lead's label for its own (they'd overlap).
  const hoveredSubParentId =
    hoveredId !== null
      ? subagentCharacters.find((s) => s.id === hoveredId)?.parentAgentId
      : undefined;

  // All character IDs
  const allIds = [...agents, ...subagentCharacters.map((s) => s.id)];

  return (
    <>
      {allIds.map((id) => {
        const ch = officeState.characters.get(id);
        if (!ch) return null;

        const isSelected = selectedId === id;
        const isHovered = hoveredId === id;

        // Speech bubble (permission dots / done checkmark) — rendered here in
        // the DOM, above the label panels (OVERLAY_BUBBLE_Z_INDEX over the label panels), for every
        // character regardless of label visibility. Mirrors the geometry the
        // canvas renderer used. An agent waiting for input wears the
        // permission request's "…" for as long as it waits (its status lasts
        // until its next turn), unless clicked away; never while it leaves.
        const bubbleKind = speechBubbleKind({
          bubbleType: ch.bubbleType,
          waitingForInput:
            !ch.isActive && ch.waitingAwaitingInput === true && ch.matrixEffect !== 'despawn',
          dismissed: ch.inputBubbleDismissed === true,
        });
        let bubbleNode = null;
        // Screen y of the bubble's top edge, when one shows: the label stacks above it.
        let bubbleTop: number | null = null;
        // A Message's gist, while the character says it, outranks the sprite bubbles.
        // Where a bubble's foot goes: the character's anchor, lifted (and
        // lower while it sits), in CSS px.
        const bubbleSittingOff = ch.state === CharacterState.TYPE ? BUBBLE_SITTING_OFFSET_PX : 0;
        const bubbleAnchorY = project.toScreenY(
          ch.y + bubbleSittingOff - BUBBLE_VERTICAL_OFFSET_PX,
        );
        // A Message's gist, while the character says it, outranks the sprite bubbles.
        const gist = officeState.visits.gistOf(id);
        if (gist) {
          // Its foot sits where a sprite bubble's would, one zoomed pixel
          // above the anchor; it grows upward from there.
          const bubbleBottom = bubbleAnchorY - zoom / dpr;
          bubbleTop = bubbleBottom - (gistHeights.current.get(id) ?? 0);
          bubbleNode = (
            <div
              className="absolute -translate-x-1/2 -translate-y-full pointer-events-none"
              style={{
                left: project.toScreenX(ch.x),
                top: bubbleBottom,
                zIndex: OVERLAY_BUBBLE_Z_INDEX,
              }}
              data-testid="agent-gist"
              data-agent-id={id}
            >
              <GistBubble text={gist} id={id} heights={gistHeights.current} />
            </div>
          );
        } else if (
          bubbleKind &&
          // The permission bubble switch (Settings → Agents → Labels): off,
          // no "…" and no room kept for it; the request, or the wait, is
          // otherwise unchanged.
          speechBubbleShown(agentLabel, bubbleKind)
        ) {
          const cachedBubble = getCachedSprite(
            bubbleKind === 'waiting' ? BUBBLE_WAITING_SPRITE : BUBBLE_PERMISSION_SPRITE,
            zoom,
          );
          const alpha =
            bubbleKind === 'waiting' && ch.bubbleTimer < BUBBLE_FADE_DURATION_SEC
              ? ch.bubbleTimer / BUBBLE_FADE_DURATION_SEC
              : 1;
          bubbleTop = bubbleAnchorY - (cachedBubble.height + zoom) / dpr;
          bubbleNode = (
            <div
              className="absolute -translate-x-1/2 pointer-events-none"
              style={{
                left: project.toScreenX(ch.x),
                // Bubble bottom sits one sprite pixel above the character's
                // anchor: project the anchor, then lift by the bubble's own
                // device-pixel height plus one zoomed pixel, in CSS px.
                top: bubbleTop,
                opacity: alpha,
                zIndex: OVERLAY_BUBBLE_Z_INDEX,
              }}
              data-testid="agent-speech-bubble"
              data-bubble={bubbleKind}
              data-agent-id={id}
            >
              <OverlayBubble cached={cachedBubble} dpr={dpr} />
            </div>
          );
        }

        const facts = labelFactsOf(
          id,
          ch,
          isSelected,
          agentTools,
          subagentTools,
          subagentCharacters,
          characterNameOf,
        );
        const view = agentLabelView(agentLabel, facts, {
          hovered: isHovered,
          selected: isSelected,
          subagentHovered: id === hoveredSubParentId,
          editing,
        });
        if (!view) return bubbleNode && <Fragment key={id}>{bubbleNode}</Fragment>;

        // Position above character: the sprite's top edge (the tallest hair
        // reaches it), or the bubble's when one shows over the head.
        const sittingOffset = ch.state === CharacterState.TYPE ? CHARACTER_SITTING_OFFSET_PX : 0;
        const screenX = project.toScreenX(ch.x);
        const screenY = project.toScreenY(ch.y + sittingOffset - TOOL_OVERLAY_VERTICAL_OFFSET);
        const labelBottom = Math.min(screenY, bubbleTop ?? screenY) - TOOL_OVERLAY_GAP_PX;

        return (
          <Fragment key={id}>
            {bubbleNode}
            {/* A label that gives way still leaves its (empty) marker, so the
                office's label count holds while it steps aside. */}
            <div
              className="absolute -translate-x-1/2 -translate-y-full"
              style={{
                left: screenX,
                top: labelBottom,
                pointerEvents: isSelected ? 'auto' : 'none',
                zIndex: isSelected ? OVERLAY_LABEL_SELECTED_Z_INDEX : OVERLAY_LABEL_Z_INDEX,
              }}
              data-testid="agent-overlay"
              data-agent-id={id}
            >
              <AgentLabel view={view} facts={facts} onClose={() => onCloseAgent(id)} />
            </div>
          </Fragment>
        );
      })}
    </>
  );
}
