/**
 * Unit tests for worktreesStore: which messages it takes, the arrival `seq`
 * of refusals, and what each clear leaves alone.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { beforeEach, test } from 'vitest';

import {
  clearAgentCloseQuestion,
  clearCloseQuestionFor,
  dismissWorktreeRejection,
  handleWorktreesMessage,
  resetWorktreeListing,
  resetWorktreesStoreForTests,
  worktreesState,
} from '../src/worktrees/worktreesStore.js';

beforeEach(() => resetWorktreesStoreForTests());

test('takes the four Worktree messages and nothing else', () => {
  assert.equal(
    handleWorktreesMessage({ type: 'worktreesLoaded', directoryPath: '/a', worktrees: [] }),
    true,
  );
  assert.equal(handleWorktreesMessage({ type: 'worktreeDecisionRejected' }), true);
  assert.equal(handleWorktreesMessage({ type: 'agentCloseQuestion', id: 1 }), true);
  assert.equal(handleWorktreesMessage({ type: 'worktreeRejected' }), true);
  assert.equal(handleWorktreesMessage({ type: 'agentCreated' }), false);
});

test('listings merge per Directory; the reset clears them only', () => {
  handleWorktreesMessage({
    type: 'worktreesLoaded',
    directoryPath: '/a',
    worktrees: [],
    cliName: 'Claude Code',
  });
  handleWorktreesMessage({
    type: 'worktreesLoaded',
    directoryPath: '/b',
    worktrees: [],
    cliName: 'Claude Code',
  });
  handleWorktreesMessage({ type: 'worktreeRejected', directoryPath: '/a', reason: 'r' });
  assert.deepEqual(Object.keys(worktreesState().byDirectory), ['/a', '/b']);
  assert.equal(worktreesState().cliName, 'Claude Code');
  resetWorktreeListing();
  assert.deepEqual(worktreesState().byDirectory, {});
  assert.equal(worktreesState().cliName, 'Claude Code');
  assert.equal(worktreesState().rejection?.reason, 'r');
});

test('refusals count arrivals; a dismissed rejection starts over', () => {
  const rejected = { type: 'worktreeRejected', directoryPath: '/a', reason: 'r' };
  handleWorktreesMessage(rejected);
  handleWorktreesMessage(rejected);
  assert.equal(worktreesState().rejection?.seq, 2);
  dismissWorktreeRejection();
  assert.equal(worktreesState().rejection, null);
  handleWorktreesMessage(rejected);
  assert.equal(worktreesState().rejection?.seq, 1);
  const refused = {
    type: 'worktreeDecisionRejected',
    directoryPath: '/a',
    name: 'x',
    reason: 'no',
  };
  handleWorktreesMessage(refused);
  handleWorktreesMessage(refused);
  assert.deepEqual(worktreesState().decisionError, {
    directoryPath: '/a',
    name: 'x',
    reason: 'no',
    seq: 2,
  });
});

test('the close question goes with its own agent only', () => {
  handleWorktreesMessage({ type: 'agentCloseQuestion', id: 3 });
  clearCloseQuestionFor(4);
  assert.equal(worktreesState().closeQuestion?.id, 3);
  clearCloseQuestionFor(3);
  assert.equal(worktreesState().closeQuestion, null);
  handleWorktreesMessage({ type: 'agentCloseQuestion', id: 5 });
  clearAgentCloseQuestion();
  assert.equal(worktreesState().closeQuestion, null);
});
