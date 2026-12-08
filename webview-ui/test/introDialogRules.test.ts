import { expect, test } from 'vitest';

import {
  currentStep,
  dialogLetterBudget,
  dialogMessages,
  introCameraTarget,
  introSteps,
  stepBefore,
  type StepId,
  stepLines,
  stepTitle,
} from '../src/components/introDialogRules.js';
import {
  INTRO_CAMERA_CHARACTER_RISE_WORLD,
  INTRO_CAMERA_MIN_CHAR_VISIBLE_WORLD,
  INTRO_DIALOG_MIN_LETTERS,
} from '../src/constants.js';

test('a line that fits is one message, as written', () => {
  expect(dialogMessages(["Hi, I'm Byte.", 'Welcome!'], 60)).toEqual(["Hi, I'm Byte.", 'Welcome!']);
});

test('a long line is cut at its sentence ends, whole sentences packed while they fit', () => {
  const line = 'One two three. Four five six! Seven eight nine? Ten.';
  expect(dialogMessages([line], 30)).toEqual([
    'One two three. Four five six!',
    'Seven eight nine? Ten.',
  ]);
});

test('a sentence too long by itself is cut at its spaces; nothing is lost', () => {
  const line = 'alpha beta gamma delta epsilon zeta eta theta. Done.';
  const messages = dialogMessages([line], 20);
  expect(messages.every((m) => m.length <= 20)).toBe(true);
  expect(messages.join(' ')).toBe(line);
});

test('blank lines are skipped and inner whitespace collapsed', () => {
  expect(dialogMessages(['', '  a\n\n b  '], 60)).toEqual(['a b']);
});

test('the budget follows the box width and never falls under the minimum', () => {
  expect(dialogLetterBudget(680)).toBeGreaterThan(dialogLetterBudget(400));
  expect(dialogLetterBudget(100)).toBe(INTRO_DIALOG_MIN_LETTERS);
});

const frame = {
  layout: { cols: 20, rows: 11 },
  containerRect: { width: 800, height: 600 },
  zoom: 2,
  pan: { x: 0, y: 0 },
  dpr: 1,
  greeter: { x: 100, y: 200 },
  coveredHeight: 0,
};

test('with nothing covered the camera centres the character itself', () => {
  expect(introCameraTarget(frame)).toEqual({
    x: 100,
    y: 200 - INTRO_CAMERA_CHARACTER_RISE_WORLD,
  });
});

test('the camera aims lower by half of what the dialog covers', () => {
  // 120 CSS px at zoom 2, dpr 1 = 60 world px covered.
  expect(introCameraTarget({ ...frame, coveredHeight: 120 }).y).toBe(
    200 - INTRO_CAMERA_CHARACTER_RISE_WORLD + 30,
  );
});

test('a dialog taller than the view allows never pushes the character off screen', () => {
  const viewportWorld = 600 / 2;
  const cap = (viewportWorld - 2 * INTRO_CAMERA_MIN_CHAR_VISIBLE_WORLD) / 2;
  expect(introCameraTarget({ ...frame, coveredHeight: 5000 }).y).toBe(
    200 - INTRO_CAMERA_CHARACTER_RISE_WORLD + cap,
  );
});

test('the steps: install and sign-in only when needed; no hooks ask = choices, closing', () => {
  expect(
    introSteps({ hooksAsk: true, cliInstalled: true, signInShown: false, returning: false }),
  ).toEqual(['welcome', 'choices', 'closing']);
  expect(
    introSteps({ hooksAsk: true, cliInstalled: false, signInShown: true, returning: false }),
  ).toEqual(['welcome', 'claudeCode', 'signIn', 'choices', 'closing']);
  expect(
    introSteps({ hooksAsk: false, cliInstalled: false, signInShown: true, returning: true }),
  ).toEqual(['choices', 'closing']);
});

test('someone back in the office is not welcomed again: the tour opens on what it asks', () => {
  expect(
    introSteps({ hooksAsk: true, cliInstalled: true, signInShown: false, returning: true }),
  ).toEqual(['choices', 'closing']);
  expect(
    introSteps({ hooksAsk: true, cliInstalled: false, signInShown: true, returning: true }),
  ).toEqual(['claudeCode', 'signIn', 'choices', 'closing']);
});

const ALL_STEPS: StepId[] = ['welcome', 'claudeCode', 'signIn', 'choices', 'closing'];
const STEP_LISTS: StepId[][] = [true, false].flatMap((hooksAsk) =>
  [true, false].flatMap((cliInstalled) =>
    [true, false].flatMap((signInShown) =>
      [true, false].map((returning) =>
        introSteps({ hooksAsk, cliInstalled, signInShown, returning }),
      ),
    ),
  ),
);

test('the step on screen: a step the tour lost falls back to the first; signed out stops at the sign-in', () => {
  const steps = introSteps({
    hooksAsk: true,
    cliInstalled: true,
    signInShown: true,
    returning: false,
  });
  expect(currentStep(steps, 'choices', false)).toBe('choices');
  expect(currentStep(steps, 'claudeCode', false)).toBe('welcome');
  expect(currentStep(steps, 'closing', true)).toBe('signIn');
  expect(currentStep(steps, 'welcome', true)).toBe('welcome');
  // The same as the expression it replaced, everywhere.
  for (const list of STEP_LISTS) {
    for (const chosen of ALL_STEPS) {
      for (const signedOut of [true, false]) {
        const wanted = list.includes(chosen) ? chosen : list[0];
        const was = signedOut && list.indexOf(wanted) > list.indexOf('signIn') ? 'signIn' : wanted;
        expect(currentStep(list, chosen, signedOut)).toBe(was);
      }
    }
  }
});

test('Back passes over a sign-in with nothing left to ask, as the index rule did', () => {
  const steps = introSteps({
    hooksAsk: true,
    cliInstalled: true,
    signInShown: true,
    returning: false,
  });
  expect(stepBefore(steps, steps.indexOf('choices'), true)).toBe('welcome');
  expect(stepBefore(steps, steps.indexOf('choices'), false)).toBe('signIn');
  expect(stepBefore(steps, 0, false)).toBeUndefined();
  for (const list of STEP_LISTS) {
    for (let index = 0; index < list.length; index++) {
      for (const signedIn of [true, false]) {
        const before = index - 1;
        const was = list[before === list.indexOf('signIn') && signedIn ? before - 1 : before];
        expect(stepBefore(list, index, signedIn)).toBe(was);
      }
    }
  }
});

test("each step's title, the closing one saying a failed install", () => {
  expect(stepTitle('welcome', false)).toBe('Welcome to Pixel Agents!');
  expect(stepTitle('signIn', false)).toBe('Sign in to Claude Code');
  expect(stepTitle('closing', false)).toBe("You're all set!");
  expect(stepTitle('closing', true)).toBe("Hooks couldn't be installed");
});

test("the greeter's lines: the goodbye first, the dialog's own steps, else the menu's", () => {
  const facts = {
    farewell: false,
    asking: false,
    installFailed: false,
    greeterName: 'Byte',
    spoken: ['from the menu'],
    returning: false,
    first: false,
    choiceCount: 3,
    invite: 'first' as const,
  };
  expect(stepLines('welcome', facts)[0]).toBe("Hi, I'm Byte. Welcome to Pixel Agents!");
  expect(stepLines('welcome', { ...facts, farewell: true })).toEqual(['Enjoy your new office!']);
  expect(stepLines('choices', facts)).toEqual([
    'Pick what to turn on. You can change any of these later in Settings.',
  ]);
  expect(stepLines('closing', facts)).toEqual([
    "You're all set!",
    'Questions, ideas, or pixel art to show off? Come hang out in our Discord.',
  ]);
  expect(stepLines('closing', { ...facts, installFailed: true })).toHaveLength(3);
  expect(stepLines('closing', { ...facts, asking: true })).toEqual(['from the menu']);
  expect(stepLines('signIn', facts)).toEqual(['from the menu']);
});

test('the closing step says the invite first, then as a reminder, then not at all', () => {
  const facts = {
    farewell: false,
    asking: false,
    installFailed: false,
    greeterName: 'Byte',
    spoken: [],
    returning: true,
    first: false,
    choiceCount: 1,
  };
  expect(stepLines('closing', { ...facts, invite: 'reminder' })).toEqual([
    "You're all set!",
    'As a little reminder, if you have questions, ideas, or pixel art to show off, you can come hang out in our Discord!',
  ]);
  expect(stepLines('closing', { ...facts, invite: 'none' })).toEqual(["You're all set!"]);
});

test('a returning user is greeted again, told what is new, and wished well in their office', () => {
  const facts = {
    farewell: false,
    asking: false,
    installFailed: false,
    greeterName: 'Byte',
    spoken: ['from the menu'],
    returning: true,
    first: true,
    choiceCount: 1,
    invite: 'none' as const,
  };
  expect(stepLines('choices', facts)).toEqual([
    "Hi again! We've added a new feature, and I wanted to ask if you'd like to use it.",
    'You can change it later in Settings.',
  ]);
  expect(stepLines('choices', { ...facts, choiceCount: 2 })).toEqual([
    "Hi again! We've added some new features, and I wanted to ask if you'd like to use them.",
    'You can change any of these later in Settings.',
  ]);
  // Greeted once, on the tour's first step.
  expect(stepLines('choices', { ...facts, first: false })[0]).toBe(
    "We've added a new feature, and I wanted to ask if you'd like to use it.",
  );
  expect(stepLines('signIn', facts)).toEqual(['Hi again!', 'from the menu']);
  expect(stepLines('claudeCode', facts)[0]).toBe('Hi again!');
  expect(stepLines('closing', { ...facts, farewell: true })).toEqual([
    "We hope you're enjoying your office!",
  ]);
});
