/**
 * The Intro's dialog, the DOM-free part: which steps the tour has and where
 * Back goes, each step's title and the greeter's lines, how those words are
 * cut into messages short enough for the box, and where the camera aims
 * while it speaks. IntroDialog only measures and renders.
 */

import {
  INTRO_CAMERA_CHARACTER_RISE_WORLD,
  INTRO_CAMERA_MIN_CHAR_VISIBLE_WORLD,
  INTRO_DIALOG_LETTER_PX,
  INTRO_DIALOG_MIN_LETTERS,
  INTRO_DIALOG_PADDING_X_PX,
  INTRO_DIALOG_ROWS,
} from '../constants.js';
import { overlayProjection } from '../office/projection.js';

/** How many letters one message may hold in a dialog box `boxWidth` CSS px wide. */
export function dialogLetterBudget(boxWidth: number): number {
  const perRow = Math.floor((boxWidth - INTRO_DIALOG_PADDING_X_PX) / INTRO_DIALOG_LETTER_PX);
  return Math.max(INTRO_DIALOG_MIN_LETTERS, perRow * INTRO_DIALOG_ROWS);
}

/** Cut `text` at spaces into pieces of at most `budget` letters (a single
 *  longer word stays whole). */
function cutAtWords(text: string, budget: number): string[] {
  const pieces: string[] = [];
  let piece = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (piece !== '' && piece.length + 1 + word.length > budget) {
      pieces.push(piece);
      piece = word;
    } else {
      piece = piece === '' ? word : `${piece} ${word}`;
    }
  }
  if (piece !== '') pieces.push(piece);
  return pieces;
}

/**
 * The messages the dialog shows one at a time: each line as written when it
 * fits `budget` letters, else cut at its sentence ends (whole sentences packed
 * together while they fit), and a sentence too long by itself at its spaces.
 * Nothing is dropped or reworded: the messages read in order are the lines.
 */
export function dialogMessages(lines: readonly string[], budget: number): string[] {
  const messages: string[] = [];
  for (const line of lines) {
    const text = line.replace(/\s+/g, ' ').trim();
    if (text === '') continue;
    if (text.length <= budget) {
      messages.push(text);
      continue;
    }
    // A sentence ends at . ! ? (and a closing quote or bracket) before a space.
    const sentences = text.match(/.+?[.!?]["')\]]*(?=\s|$)|.+$/g) ?? [text];
    let message = '';
    for (const sentence of sentences.map((s) => s.trim()).filter(Boolean)) {
      if (message !== '' && message.length + 1 + sentence.length <= budget) {
        message = `${message} ${sentence}`;
        continue;
      }
      if (message !== '') messages.push(message);
      const pieces = cutAtWords(sentence, budget);
      messages.push(...pieces.slice(0, -1));
      message = pieces[pieces.length - 1] ?? '';
    }
    if (message !== '') messages.push(message);
  }
  return messages;
}

export interface IntroCameraFrame {
  layout: { cols: number; rows: number };
  containerRect: { width: number; height: number };
  zoom: number;
  pan: { x: number; y: number };
  dpr: number;
  /** Greeter anchor (feet), world coords. */
  greeter: { x: number; y: number };
  /** CSS px of the office's foot the dialog box covers. */
  coveredHeight: number;
}

/**
 * The world point the camera centres while the greeter speaks: the greeter's
 * spot, moved down by half of what the dialog box covers, so the character
 * stands in the middle of the office left in view above it. On a panel too
 * short for that, the box is counted only up to the point that still leaves
 * the character on screen.
 */
export function introCameraTarget(frame: IntroCameraFrame): { x: number; y: number } {
  const project = overlayProjection(
    frame.layout,
    frame.containerRect,
    frame.zoom,
    frame.pan,
    frame.dpr,
  );
  const covered = Math.min(
    project.toWorldLength(Math.max(0, frame.coveredHeight)),
    Math.max(0, project.viewportWorldHeight - 2 * INTRO_CAMERA_MIN_CHAR_VISIBLE_WORLD),
  );
  return {
    x: frame.greeter.x,
    y: frame.greeter.y - INTRO_CAMERA_CHARACTER_RISE_WORLD + covered / 2,
  };
}

/** The Intro's steps, in the order the tour walks them. */
export type StepId = 'welcome' | 'claudeCode' | 'signIn' | 'choices' | 'closing';

/**
 * The tour's steps. With a hooks ask: the welcome, getting Claude Code (only
 * when the server found no CLI), the sign-in (once it has been shown: a CLI
 * that reports no login), the choices and the closing step. Someone who has
 * used the office before (`returning`) is not welcomed again: the tour opens
 * on the first step that asks them something. Without a hooks ask (their
 * hooks were answered in an earlier Intro): the choices and the closing step
 * alone.
 */
export function introSteps(facts: {
  hooksAsk: boolean;
  cliInstalled: boolean;
  signInShown: boolean;
  returning: boolean;
}): StepId[] {
  return facts.hooksAsk
    ? [
        ...(facts.returning ? [] : (['welcome'] as const)),
        ...(facts.cliInstalled ? [] : (['claudeCode'] as const)),
        ...(facts.signInShown ? (['signIn'] as const) : []),
        'choices',
        'closing',
      ]
    : ['choices', 'closing'];
}

/**
 * The step on screen: the chosen one, or the first when the tour no longer
 * has it (an ask mooted under it); and never one past the sign-in while the
 * CLI reports no login (the choices never open over it).
 */
export function currentStep(steps: readonly StepId[], chosen: StepId, signedOut: boolean): StepId {
  const wanted = steps.includes(chosen) ? chosen : steps[0];
  return signedOut && steps.indexOf(wanted) > steps.indexOf('signIn') ? 'signIn' : wanted;
}

/** The step Back goes to from the one at `index`: the one before it, passing
 *  over a sign-in step that has nothing left to ask (`signedIn`); undefined
 *  from the first. */
export function stepBefore(
  steps: readonly StepId[],
  index: number,
  signedIn: boolean,
): StepId | undefined {
  const before = steps[index - 1];
  return before === 'signIn' && signedIn ? steps[index - 2] : before;
}

/** The dialog's accessible name on each step. */
export function stepTitle(step: StepId, installFailed: boolean): string {
  switch (step) {
    case 'welcome':
      return 'Welcome to Pixel Agents!';
    case 'claudeCode':
      return 'First, get Claude Code';
    case 'signIn':
      return 'Sign in to Claude Code';
    case 'choices':
      return 'Pick what to turn on';
    case 'closing':
      return installFailed ? "Hooks couldn't be installed" : "You're all set!";
  }
}

/** What the closing step says of the Discord invite (core discordInvite.ts decides which). */
export type DiscordInviteLine = 'none' | 'first' | 'reminder';

/**
 * The greeter's lines for the step (before they are cut to the box). The
 * goodbye once Let's Go was pressed; the steps the dialog speaks for itself;
 * else what the step's menu handed up (`spoken`: the sign-in, the tutorial's
 * ask on the closing step). Someone who has used the office before
 * (`returning`) is greeted again on the tour's first step, told what is new
 * on the choices, and wished well in an office they already know.
 */
export function stepLines(
  step: StepId,
  facts: {
    farewell: boolean;
    /** The closing step's second part, the tutorial's ask, is up. */
    asking: boolean;
    installFailed: boolean;
    greeterName: string;
    spoken: readonly string[];
    returning: boolean;
    /** This is the tour's first step. */
    first: boolean;
    /** How many boxes the choices step offers. */
    choiceCount: number;
    invite: DiscordInviteLine;
  },
): readonly string[] {
  if (facts.farewell) {
    return [facts.returning ? "We hope you're enjoying your office!" : 'Enjoy your new office!'];
  }
  const hello = facts.returning && facts.first ? ['Hi again!'] : [];
  if (step === 'welcome') {
    return [
      `Hi, I'm ${facts.greeterName}. Welcome to Pixel Agents!`,
      'In this office, your AI agents become tiny pixel characters.',
      "They type at their desks while they work, wander off when they're done, and speak up when they need you.",
    ];
  }
  if (step === 'claudeCode') {
    return [
      ...hello,
      "We currently only support Claude Code, and I couldn't find it installed on this computer. Install it with this command, then press Continue.",
    ];
  }
  if (step === 'choices') {
    if (!facts.returning) {
      return ['Pick what to turn on. You can change any of these later in Settings.'];
    }
    const one = facts.choiceCount === 1;
    return [
      `${hello.length ? 'Hi again! ' : ''}${
        one
          ? "We've added a new feature, and I wanted to ask if you'd like to use it."
          : "We've added some new features, and I wanted to ask if you'd like to use them."
      }`,
      one
        ? 'You can change it later in Settings.'
        : 'You can change any of these later in Settings.',
    ];
  }
  if (step === 'closing' && !facts.asking) {
    return [
      ...(facts.installFailed
        ? [
            "I'm sorry, for some reason hooks couldn't be installed.",
            'The office will watch your sessions the slower way instead. Everything still works, and you can retry any time from Settings!',
          ]
        : ["You're all set!"]),
      ...(facts.invite === 'first'
        ? ['Questions, ideas, or pixel art to show off? Come hang out in our Discord.']
        : facts.invite === 'reminder'
          ? [
              'As a little reminder, if you have questions, ideas, or pixel art to show off, you can come hang out in our Discord!',
            ]
          : []),
    ];
  }
  return [...hello, ...facts.spoken];
}
