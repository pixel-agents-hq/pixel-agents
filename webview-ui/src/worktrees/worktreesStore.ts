/**
 * The Worktrees as this office knows them, outside React (like
 * usage/usageStore.ts): each Directory's listing (worktreesLoaded, privileged
 * offices only), the CLI named on its own worktrees, this office's last
 * refused decision, its last refused Worktree launch, and the question its ×
 * on an agent with uncommitted Worktree files got. App threads them to the
 * dialogs and the conversation list (useWorktrees).
 */

import { useSyncExternalStore } from 'react';

import type { AgentCloseQuestion, WorktreeSummary } from '../../../core/src/messages.js';

/** A Worktree launch the server could not make (nothing was launched): shown
 *  to this office until dismissed. `seq` rises with every one. */
export interface WorktreeRejection {
  directoryPath: string;
  reason: string;
  seq: number;
}

/** A `decideWorktree` this office sent that the server could not carry out
 *  (the Worktree is as it was): the decision dialog shows `reason`. */
export interface WorktreeDecisionError {
  directoryPath: string;
  name: string;
  reason: string;
  seq: number;
}

export interface WorktreesState {
  /** Each Directory's Worktrees as the server last listed them (privileged
   *  offices only; read-only ones are never sent any). */
  byDirectory: Record<string, WorktreeSummary[]>;
  /** The name of the CLI whose own worktrees (`owner: cli`) are listed, as
   *  the server last named it; undefined = it named none. */
  cliName: string | undefined;
  /** The last decision of this office's the server refused. */
  decisionError: WorktreeDecisionError | null;
  /** The last Worktree launch this office made that failed, until dismissed. */
  rejection: WorktreeRejection | null;
  /** The × this office pressed on an agent that would leave a Worktree with
   *  uncommitted files: the server asked before closing it. Cleared when
   *  answered, dismissed, or the agent goes. */
  closeQuestion: AgentCloseQuestion | null;
}

const EMPTY: WorktreesState = {
  byDirectory: {},
  cliName: undefined,
  decisionError: null,
  rejection: null,
  closeQuestion: null,
};
let state: WorktreesState = EMPTY;
const listeners = new Set<() => void>();

/** Take a Worktree message (useExtensionMessages). Returns whether it was one. */
export function handleWorktreesMessage(msg: { type?: unknown; [key: string]: unknown }): boolean {
  if (msg.type === 'worktreesLoaded') {
    const directoryPath = msg.directoryPath as string;
    const worktrees = msg.worktrees as WorktreeSummary[];
    update({
      ...state,
      byDirectory: { ...state.byDirectory, [directoryPath]: worktrees },
      cliName: msg.cliName as string | undefined,
    });
    return true;
  }
  if (msg.type === 'worktreeDecisionRejected') {
    // The decision dialog (or the Worktrees list) says why.
    update({
      ...state,
      decisionError: {
        directoryPath: msg.directoryPath as string,
        name: msg.name as string,
        reason: msg.reason as string,
        seq: (state.decisionError?.seq ?? 0) + 1,
      },
    });
    return true;
  }
  if (msg.type === 'agentCloseQuestion') {
    update({ ...state, closeQuestion: msg as unknown as AgentCloseQuestion });
    return true;
  }
  if (msg.type === 'worktreeRejected') {
    update({
      ...state,
      rejection: {
        directoryPath: msg.directoryPath as string,
        reason: msg.reason as string,
        seq: (state.rejection?.seq ?? 0) + 1,
      },
    });
    return true;
  }
  return false;
}

/** Every connect's snapshot re-sends the Worktrees from scratch: one answered
 *  (or removed) while this office was away must not linger (officeAccess). */
export function resetWorktreeListing(): void {
  update({ ...state, byDirectory: {} });
}

/** The agent went on its own while asked: its leave asks again if it must. */
export function clearCloseQuestionFor(id: number): void {
  if (state.closeQuestion?.id === id) update({ ...state, closeQuestion: null });
}

/** The refused launch was read: it goes. */
export function dismissWorktreeRejection(): void {
  if (state.rejection) update({ ...state, rejection: null });
}

/** The close question was answered or dismissed. */
export function clearAgentCloseQuestion(): void {
  if (state.closeQuestion) update({ ...state, closeQuestion: null });
}

export function worktreesState(): WorktreesState {
  return state;
}

export function subscribeWorktrees(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useWorktrees(): WorktreesState {
  return useSyncExternalStore(subscribeWorktrees, worktreesState);
}

function update(next: WorktreesState): void {
  state = next;
  for (const l of listeners) l();
}

/** Tests only: forget everything. */
export function resetWorktreesStoreForTests(): void {
  state = EMPTY;
}
