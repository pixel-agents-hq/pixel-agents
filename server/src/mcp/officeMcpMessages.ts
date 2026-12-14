/**
 * The office's Pixel Office MCP messages, answered the same on both surfaces
 * (the composed feature's handleMessage, for /ws offices and VS Code's
 * webview alike): the consent (the Intro step), the Settings switch, the
 * tool groups' levels and the tools switched by hand — each an absolute
 * state, one config write, every privileged office hearing the result; turning
 * it off revokes every agent's access at once — and the layout editor's
 * editing lock and "Undo <agent>'s edit", an office's picture of the layout
 * (picture_layout), and the Characters view's editing lock and "Undo <agent>'s edit".
 */

import type { ServerMessage } from '../../../core/src/messages.js';
import type { CharacterEdits } from './characterEdits.js';
import type { LayoutEdits } from './layoutEdits.js';
import type { LayoutPictures } from './layoutPictures.js';
import type { OfficeMcp } from './officeMcp.js';
import { isToolGroup, isToolLevel, TOOL_GROUPS } from './toolGroups.js';

export interface OfficeMcpMessageContext {
  officeMcp: OfficeMcp;
  layoutEdits: LayoutEdits;
  layoutPictures: Pick<LayoutPictures, 'answer'>;
  characterEdits: Pick<CharacterEdits, 'setEditing' | 'undo' | 'statusMessage'>;
  /** The office sending it, as the editing lock keys it (absent: no lock report). */
  client?: object;
  /** To every office. */
  broadcast(message: ServerMessage): void;
  /** To the sending office alone. */
  reply(message: ServerMessage): void;
  /** The consent was answered or switched (whether the tutorial can be offered). */
  consentChanged(): void;
}

/** Answer `msg` when it is one of these messages; false otherwise. */
export function handleOfficeMcpMessage(
  msg: Record<string, unknown>,
  ctx: OfficeMcpMessageContext,
): boolean {
  const { officeMcp, layoutEdits } = ctx;
  switch (msg.type) {
    case 'officeMcpConsentResponse': {
      const answer =
        msg.choice === 'allow'
          ? 'granted'
          : msg.choice === 'decline'
            ? 'declined'
            : msg.choice === 'notNow'
              ? 'unanswered'
              : null;
      if (answer) ctx.broadcast(officeMcp.answer(answer));
      ctx.consentChanged();
      return true;
    }
    case 'setOfficeMcpEnabled':
      if (typeof msg.enabled === 'boolean') {
        ctx.broadcast(officeMcp.answer(msg.enabled ? 'granted' : 'declined'));
      }
      ctx.consentChanged();
      return true;
    case 'setOfficeMcpToolGroup':
      if (isToolGroup(msg.group) && isToolLevel(msg.level)) {
        ctx.broadcast(officeMcp.setToolLevels([msg.group], msg.level));
      }
      return true;
    case 'setAllOfficeMcpToolGroups':
      if (isToolLevel(msg.level)) ctx.broadcast(officeMcp.setToolLevels(TOOL_GROUPS, msg.level));
      return true;
    case 'setOfficeMcpTool': {
      // Refused (nothing written, nothing sent) for `tutorial` or an unknown tool.
      const status =
        typeof msg.tool === 'string' && typeof msg.on === 'boolean'
          ? officeMcp.setToolByHand(msg.tool, msg.on)
          : null;
      if (status) ctx.broadcast(status);
      return true;
    }
    case 'layoutEditing':
      // The editor has (or no longer has) unsaved changes: agents' edits wait for it.
      if (ctx.client && typeof msg.dirty === 'boolean') {
        layoutEdits.setEditing(ctx.client, msg.dirty);
      }
      return true;
    case 'layoutPicture':
      // An office's picture for picture_layout (the first answer wins).
      ctx.layoutPictures.answer(msg);
      return true;
    case 'charactersEditing':
      // The Characters view holds (or no longer holds) an unsaved draft: agents' Character edits wait.
      if (ctx.client && typeof msg.dirty === 'boolean') {
        ctx.characterEdits.setEditing(ctx.client, msg.dirty);
      }
      return true;
    case 'undoAgentLayoutEdit': {
      // The same undo as undo_layout_edit. A refusal is answered to this office
      // alone; a success reaches every office as a layout broadcast.
      const outcome = layoutEdits.undo();
      if (!outcome.ok) ctx.reply({ ...layoutEdits.statusMessage(), refused: outcome.reason });
      return true;
    }
    case 'undoAgentCharacterEdit': {
      // The same undo as undo_character_edit. A refusal is answered to this office
      // alone; a success reaches every office as the roster and Directories broadcasts.
      const outcome = ctx.characterEdits.undo();
      if (!outcome.ok) {
        ctx.reply({ ...ctx.characterEdits.statusMessage(), refused: outcome.reason });
      }
      return true;
    }
    default:
      return false;
  }
}
