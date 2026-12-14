/**
 * The Intro's Discord invite (core discordInvite.ts): a new user's first
 * Intro shows it, a later one reminds once, and following it ends it.
 */
import { expect, test } from 'vitest';

import {
  DEFAULT_DISCORD_INVITE,
  discordInviteDue,
  discordInviteIsReminder,
  discordInviteShown,
  parseDiscordInvite,
} from '../../core/src/discordInvite.js';

test('a new user is invited, then reminded once in a later Intro, then never again', () => {
  let invite = DEFAULT_DISCORD_INVITE;
  expect(discordInviteDue(invite)).toBe(true);
  expect(discordInviteIsReminder(invite, false)).toBe(false);
  invite = discordInviteShown(invite, false);
  expect(discordInviteDue(invite)).toBe(true);
  expect(discordInviteIsReminder(invite, false)).toBe(true);
  invite = discordInviteShown(invite, true);
  expect(discordInviteDue(invite)).toBe(false);
});

test('someone back from before the invite existed gets its one reminder', () => {
  expect(discordInviteIsReminder(DEFAULT_DISCORD_INVITE, true)).toBe(true);
  expect(discordInviteDue(discordInviteShown(DEFAULT_DISCORD_INVITE, true))).toBe(false);
});

test('once followed, it is never shown again', () => {
  expect(discordInviteDue({ shown: 1, joined: true })).toBe(false);
});

test('a stored value that is not one reads as never shown', () => {
  expect(parseDiscordInvite({ shown: 1, joined: true })).toEqual({ shown: 1, joined: true });
  for (const junk of [
    null,
    'x',
    { shown: 'one', joined: false },
    { shown: 1.5, joined: false },
    { shown: 1 },
  ]) {
    expect(parseDiscordInvite(junk)).toEqual(DEFAULT_DISCORD_INVITE);
  }
});
