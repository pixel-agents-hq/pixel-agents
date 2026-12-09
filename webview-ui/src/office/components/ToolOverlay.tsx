import { Fragment } from 'react';

import type { AgentLabelSetting } from '../../../../core/src/agentLabelSetting.js';
import {
  BUBBLE_FADE_DURATION_SEC,
  BUBBLE_SITTING_OFFSET_PX,
  BUBBLE_VERTICAL_OFFSET_PX,
  CHARACTER_SITTING_OFFSET_PX,
  OVERLAY_BUBBLE_Z_INDEX,
  OVERLAY_LABEL_SELECTED_Z_INDEX,
  OVERLAY_LABEL_Z_INDEX,
  TOOL_OVERLAY_GAP_PX,
  TOOL_OVERLAY_VERTICAL_OFFSET,
} from '../../constants.js';
import type { SubagentCharacter } from '../../hooks/useExtensionMessages.js';
import { useFrameTick } from '../../hooks/useFrameTick.js';
import { agentLabelFactsOf } from '../agentLabelFacts.js';
import {
  agentLabelView,
  speechBubbleKind,
  speechBubbleShown,
  waitsForInput,
} from '../agentLabelView.js';
import type { OfficeState } from '../engine/officeState.js';
import { overlayProjection } from '../projection.js';
import { getCachedSprite } from '../sprites/spriteCache.js';
import { speechBubbleSprite } from '../sprites/spriteData.js';
import type { ToolActivity } from '../types.js';
import { CharacterState } from '../types.js';
import { AgentLabel } from './AgentLabel.js';
import { CachedSpriteCanvas } from './CachedSpriteCanvas.js';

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
  const el = containerRef.current;
  if (!el) return null;
  // dpr is also needed to size the bubble canvases in CSS px (CachedSpriteCanvas).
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
        if (!ch || ch.spawnHeld) return null;

        const isSelected = selectedId === id;
        const isHovered = hoveredId === id;

        // Speech bubble (permission dots / done checkmark) — rendered here in
        // the DOM, above the label panels (OVERLAY_BUBBLE_Z_INDEX over the label panels), for every
        // character regardless of label visibility. Mirrors the geometry the
        // canvas renderer used. Waiting for input speaks through its label,
        // not a bubble (`speechBubbleKind` says why).
        const bubbleKind = speechBubbleKind({
          bubbleType: ch.bubbleType,
          waitingForInput: waitsForInput(ch),
        });
        let bubbleNode = null;
        // Screen y of the bubble's top edge, when one shows: the label stacks above it.
        let bubbleTop: number | null = null;
        // Where a bubble's foot goes: the character's anchor, lifted (and
        // lower while it sits), in CSS px.
        const bubbleSittingOff = ch.state === CharacterState.TYPE ? BUBBLE_SITTING_OFFSET_PX : 0;
        const bubbleAnchorY = project.toScreenY(
          ch.y + bubbleSittingOff - BUBBLE_VERTICAL_OFFSET_PX,
        );
        // A Message's words show in the message dialog (MessageDialogs), not over its sender.
        if (
          bubbleKind &&
          // The permission bubble switch (Settings → Agents → Labels): off,
          // no "…" and no room kept for it; the request is otherwise unchanged.
          speechBubbleShown(agentLabel, bubbleKind)
        ) {
          const cachedBubble = getCachedSprite(speechBubbleSprite(bubbleKind), zoom);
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
              <CachedSpriteCanvas source={cachedBubble} dpr={dpr} />
            </div>
          );
        }

        const facts = agentLabelFactsOf(ch, {
          id,
          selected: isSelected,
          agentTools,
          subagentTools,
          subagentCharacters,
          characterNameOf,
        });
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
