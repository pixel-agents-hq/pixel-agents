import { useEffect, useState } from 'react';

import { useUsageBridge } from '../../usage/useUsageBridge.js';
import { SwitchRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';

/** The provider page's part of the office: its hooks. */
export interface ProviderEnv {
  /** The hooks' ACTUAL install state (the hooksStatus message), not the
   *  hooksEnabled preference: that defaults to true while first-run consent
   *  is pending, so a switch bound to it would read "on" over an empty
   *  ~/.claude/settings.json. */
  hooksInstalled: boolean;
  /** Bumped on every hooksStatus for this provider: how the page tells that
   *  the server answered its request. */
  hooksStatusSeq: number;
  /** The provider's own consent copy, from its hooksStatus: turning the hooks
   *  on shows it first and installs only on Allow. Null until it arrived, and
   *  while null the switch does not turn them on. */
  hooksDisclosure: { headline: string; disclosure: string } | null;
  /** Ask the server to install (true) or remove (false) the hooks; false
   *  when nothing could be sent (the provider's status has not arrived). No
   *  optimistic update: the answer is the next hooksStatus. */
  setHooksEnabled: (enabled: boolean) => boolean;
}

/**
 * The provider's page (titled with its display name, "Claude Code"): what
 * touches the CLI's own configuration — its hooks (live updates) and its
 * status line (usage bars). Turning either on shows the server's disclosure
 * first and asks only on its accept button; off asks nothing. Both switches
 * move only when the server reports the new state, and say under them when a
 * change did not take.
 */
export function ProviderPage({ env }: SettingsPageProps) {
  const { hooksInstalled, hooksStatusSeq, hooksDisclosure, setHooksEnabled } = env.provider;
  // The hooks' request in flight: the switch waits for the next status, and
  // a status that disagrees with the request is the request's failure.
  const [hooksAsked, setHooksAsked] = useState<{ enabled: boolean; seq: number } | null>(null);
  const [hooksError, setHooksError] = useState<string | null>(null);
  useEffect(() => {
    if (!hooksAsked || hooksStatusSeq === hooksAsked.seq) return;
    setHooksAsked(null);
    setHooksError(
      hooksInstalled === hooksAsked.enabled
        ? null
        : hooksAsked.enabled
          ? 'Could not install the hooks: Claude Code’s settings file was left as it was.'
          : 'Could not remove the hooks: they are still in Claude Code’s settings file.',
    );
  }, [hooksAsked, hooksStatusSeq, hooksInstalled]);

  // Usage Bars: installing rewrites the user's status line, so it asks first
  // with the server's own disclosure. The status undefined hides the row:
  // this host was not told, or has no usage bridge.
  const { status: usage, pending: usagePending, setEnabled: setUsageBars } = useUsageBridge();

  return (
    <>
      <SwitchRow
        name="Instant Detection (Hooks)"
        description="Claude Code tells the office what its agents do as they do it, instead of the office reading their transcripts. Adds entries to ~/.claude/settings.json."
        checked={hooksInstalled}
        pending={hooksAsked !== null}
        error={hooksError}
        confirm={
          hooksDisclosure
            ? {
                title: hooksDisclosure.headline,
                disclosure: hooksDisclosure.disclosure,
                accept: 'Allow',
              }
            : undefined
        }
        onChange={(next) => {
          // On is the consent grant: never without the terms it was given on.
          if (next && !hooksDisclosure) return;
          setHooksError(null);
          if (setHooksEnabled(next)) setHooksAsked({ enabled: next, seq: hooksStatusSeq });
        }}
      />
      {usage && (
        <SwitchRow
          name="Usage Bars"
          description={`Your ${usage.providerName} plan's usage left, top-left of the office. Read through your status line.`}
          checked={usage.installed}
          pending={usagePending}
          error={usage.error}
          confirm={{ title: 'Show usage bars?', disclosure: usage.disclosure, accept: 'Connect' }}
          onChange={setUsageBars}
        />
      )}
    </>
  );
}
