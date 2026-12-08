/**
 * The Intro's Discord invite, kept per office surface: how often its closing
 * step has shown it and whether it was followed. Pure; the server parses the
 * stored value with it and the Intro decides with it.
 *
 * A new user's first Intro shows the invite. After that it comes at most once
 * more, worded as a reminder, in a later Intro (a returning user's, or a
 * replay). Once followed, it is never shown again.
 */

import type { DiscordInvite } from './messages.js';

export type { DiscordInvite };

/** The most times the invite is ever shown. */
export const DISCORD_INVITE_MAX_SHOWN = 2;

export const DEFAULT_DISCORD_INVITE: DiscordInvite = { shown: 0, joined: false };

/** A stored value, or the default where it is missing or malformed. */
export function parseDiscordInvite(raw: unknown): DiscordInvite {
  if (!raw || typeof raw !== 'object') return DEFAULT_DISCORD_INVITE;
  const { shown, joined } = raw as Record<string, unknown>;
  if (typeof joined !== 'boolean' || typeof shown !== 'number' || !Number.isInteger(shown)) {
    return DEFAULT_DISCORD_INVITE;
  }
  return { shown: Math.max(0, shown), joined };
}

/** Whether this Intro's closing step shows the invite. */
export function discordInviteDue(invite: DiscordInvite): boolean {
  return !invite.joined && invite.shown < DISCORD_INVITE_MAX_SHOWN;
}

/** Whether it is said as a reminder: to a returning user, or the second time.
 *  A returning user's one reminder is their last. */
export function discordInviteIsReminder(invite: DiscordInvite, returning: boolean): boolean {
  return returning || invite.shown > 0;
}

/** The count once this Intro has shown it. */
export function discordInviteShown(invite: DiscordInvite, returning: boolean): DiscordInvite {
  return {
    ...invite,
    shown: discordInviteIsReminder(invite, returning)
      ? DISCORD_INVITE_MAX_SHOWN
      : Math.min(DISCORD_INVITE_MAX_SHOWN, invite.shown + 1),
  };
}
