import type { Frame, Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';

import { narrate } from './test-narration';

/**
 * Overlay helpers work the same against a VS Code webview iframe (Frame) and
 * a standalone browser page (Page). Both Playwright surfaces expose `locator`
 * with identical semantics for the queries used here.
 */
type OverlaySurface = Frame | Page;

const OVERLAY_TIMEOUT_MS = 15_000;

/**
 * Wait-strategy conventions for tests using this helper module:
 *
 * 1. **Positive assertion** ("X should appear"): use `expectOverlayVisible`,
 *    `expectOverlayCount(N>0)`, or `expectOverlayVisibleWithTexts`. These poll
 *    until the assertion succeeds or the timeout expires — no explicit
 *    `waitForTimeout` is needed before them.
 *
 * 2. **Negative assertion** ("X should NOT appear"): use `expectNoOverlay` /
 *    `expectNoOverlayWithTexts` with the desired timeout. A brief
 *    `waitForTimeout` before is a settling wait (give the runtime a chance to
 *    do the wrong thing before checking absence). Keep these short (<1s).
 *
 * 3. **Stability check** ("state remains correct N seconds later"): use
 *    `waitForTimeout(N)` followed by a re-assertion. This pattern guards
 *    against bugs where a state transition is correct momentarily then
 *    regresses (e.g. cleanup race vs. zombie re-spawn). Polling cannot
 *    replace stability checks because `expect.poll` returns at the first
 *    match, not after the state holds for N seconds.
 */

export function getAgentOverlays(frame: OverlaySurface): Locator {
  return frame.locator('[data-testid="agent-overlay"]');
}

export function getOverlayByText(frame: OverlaySurface, text: string): Locator {
  return getAgentOverlays(frame).filter({ hasText: text });
}

export function getOverlayByTexts(frame: OverlaySurface, texts: string[]): Locator {
  return texts.reduce<Locator>(
    (locator, text) => locator.filter({ hasText: text }),
    getAgentOverlays(frame),
  );
}

export function getOverlayByAgentId(frame: OverlaySurface, agentId: number): Locator {
  return frame.locator(`[data-testid="agent-overlay"][data-agent-id="${agentId}"]`);
}

export async function expectOverlayCount(
  frame: OverlaySurface,
  count: number,
  timeout = OVERLAY_TIMEOUT_MS,
): Promise<void> {
  await expect(getAgentOverlays(frame)).toHaveCount(count, { timeout });
}

export async function expectOverlayVisible(
  frame: OverlaySurface,
  text: string,
  timeout = OVERLAY_TIMEOUT_MS,
): Promise<void> {
  await expect(getOverlayByText(frame, text).first()).toBeVisible({ timeout });
}

export async function expectOverlayVisibleWithTexts(
  frame: OverlaySurface,
  texts: string[],
  timeout = OVERLAY_TIMEOUT_MS,
): Promise<void> {
  await expect(getOverlayByTexts(frame, texts).first()).toBeVisible({ timeout });
}

export async function expectOverlayVisibleForAgent(
  frame: OverlaySurface,
  agentId: number,
  text: string,
  timeout = OVERLAY_TIMEOUT_MS,
): Promise<void> {
  await expect(getOverlayByAgentId(frame, agentId).filter({ hasText: text })).toBeVisible({
    timeout,
  });
}

export async function expectNoOverlay(
  frame: OverlaySurface,
  text: string,
  timeout = 1_000,
): Promise<void> {
  await expect(getOverlayByText(frame, text)).toHaveCount(0, { timeout });
}

export async function expectNoOverlayWithTexts(
  frame: OverlaySurface,
  texts: string[],
  timeout = 1_000,
): Promise<void> {
  await expect(getOverlayByTexts(frame, texts)).toHaveCount(0, { timeout });
}

/**
 * Context gauges. Every agent that has taken a turn shows one; sub-agents
 * never do, so the count doubles as an assertion about who owns a session.
 */
export function getContextGauges(frame: OverlaySurface): Locator {
  return frame.locator('[data-testid="context-gauge"]');
}

export async function expectContextGauge(
  frame: OverlaySurface,
  percent: number,
  timeout = OVERLAY_TIMEOUT_MS,
): Promise<void> {
  await expect(getContextGauges(frame).first()).toHaveAttribute(
    'data-context-pct',
    String(percent),
    { timeout },
  );
}

export async function readAgentOverlayIds(frame: OverlaySurface): Promise<number[]> {
  const rawIds = await getAgentOverlays(frame).evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('data-agent-id')),
  );

  return rawIds.flatMap((value) => {
    const id = Number(value);
    return Number.isFinite(id) ? [id] : [];
  });
}

export async function readAgentOverlayTexts(
  frame: OverlaySurface,
): Promise<Array<{ id: number; text: string }>> {
  return getAgentOverlays(frame).evaluateAll((elements) =>
    elements.flatMap((element) => {
      const rawId = element.getAttribute('data-agent-id');
      const id = Number(rawId);
      if (!Number.isFinite(id)) {
        return [];
      }
      return [
        {
          id,
          text: element.textContent ?? '',
        },
      ];
    }),
  );
}

/** Wait for a specific agent's overlay to disappear. Prefer this over a global
 *  count-0 assertion when a replacement character may render around the same
 *  time — the global 0-count window can be shorter than Playwright's poll
 *  interval on slow runners. */
export async function expectAgentOverlayGone(
  frame: OverlaySurface,
  agentId: number,
  timeout = OVERLAY_TIMEOUT_MS,
): Promise<void> {
  await expect(getOverlayByAgentId(frame, agentId)).toHaveCount(0, { timeout });
}

export async function expectSingleAgentOverlay(frame: OverlaySurface): Promise<number> {
  await expectOverlayCount(frame, 1);
  const ids = await readAgentOverlayIds(frame);
  if (ids.length !== 1) {
    throw new Error(`Expected exactly one agent overlay id, got ${JSON.stringify(ids)}`);
  }
  return ids[0]!;
}

/**
 * Assert whether the office's single character is drawn as a ghost — the
 * translucent rendering a headless agent gets (adopted from outside, so there
 * is no terminal to focus) while "Display Headless as Ghosts" is on.
 *
 * Both inputs to that decision are canvas-only: the per-character flag and the
 * renderer's setting. So this reads them through the test hooks and combines
 * them the same way the renderer does — same rationale as getCharacters/getPets.
 */
export async function expectCharacterGhosted(
  frame: OverlaySurface,
  ghosted: boolean,
): Promise<void> {
  await expect
    .poll(
      async () =>
        await frame.evaluate(() => {
          interface GhostHooks {
            getCharacters?: () => Array<{ id: number; isHeadless?: boolean }>;
            getGhostHeadlessAgents?: () => boolean;
          }
          const hooks = (window as { __pixelAgentsTestHooks?: GhostHooks }).__pixelAgentsTestHooks;
          const characters = hooks?.getCharacters?.() ?? [];
          if (characters.length !== 1) return `expected 1 character, got ${characters.length}`;
          const setting = hooks?.getGhostHeadlessAgents?.() ?? false;
          return characters[0]!.isHeadless === true && setting;
        }),
      { timeout: OVERLAY_TIMEOUT_MS },
    )
    .toBe(ghosted);
  narrate.check(`character is drawn ${ghosted ? 'as a ghost (translucent)' : 'fully opaque'}`);
}

/**
 * Assert which of the office's characters are drawn as ghosts, by agent id
 * (in any order) — the same two canvas-only inputs as expectCharacterGhosted,
 * for an office with more than one character.
 */
export async function expectGhostedAgents(frame: OverlaySurface, ids: number[]): Promise<void> {
  await expect
    .poll(
      async () =>
        await frame.evaluate(() => {
          interface GhostHooks {
            getCharacters?: () => Array<{ id: number; isHeadless?: boolean }>;
            getGhostHeadlessAgents?: () => boolean;
          }
          const hooks = (window as { __pixelAgentsTestHooks?: GhostHooks }).__pixelAgentsTestHooks;
          if (!(hooks?.getGhostHeadlessAgents?.() ?? false)) return [];
          return (hooks?.getCharacters?.() ?? [])
            .filter((ch) => ch.isHeadless === true)
            .map((ch) => ch.id)
            .sort((a, b) => a - b);
        }),
      { timeout: OVERLAY_TIMEOUT_MS },
    )
    .toEqual([...ids].sort((a, b) => a - b));
  narrate.check(
    ids.length === 0
      ? 'no character is drawn as a ghost'
      : `agents ${ids.join(', ')} drawn as ghosts`,
  );
}

/**
 * Assert the named teammate character occupies the free seat closest to its
 * lead. Seats and characters render only on the canvas (no DOM), so this reads
 * through the test hooks — the same rationale as getCharacters/getPets.
 *
 * Invariant checked: the teammate took the closest free seat at spawn time, so
 * afterwards no still-free seat may be strictly closer to the lead than the
 * teammate's own seat. Assumes the lead is the only other seated agent (true
 * for the lead+teammate scenarios that call this).
 */
export async function expectTeammateSeatedNextToLead(
  frame: OverlaySurface,
  teammateName: string,
): Promise<void> {
  const report = await frame.evaluate((name) => {
    interface SeatHooks {
      getCharacters?: () => Array<{ id: number; agentName?: string }>;
      getAgentSeats?: () => Array<{ id: number; seatId: string | null }>;
      getSeats?: () => Array<{ uid: string; col: number; row: number; assigned: boolean }>;
    }
    const hooks = (window as { __pixelAgentsTestHooks?: SeatHooks }).__pixelAgentsTestHooks;
    const characters = hooks?.getCharacters?.() ?? [];
    const agentSeats = hooks?.getAgentSeats?.() ?? [];
    const seats = hooks?.getSeats?.() ?? [];
    const teammate = characters.find((ch) => ch.agentName === name);
    if (!teammate) return { error: `no character named "${name}"` };
    const teammateSeatId = agentSeats.find((a) => a.id === teammate.id)?.seatId;
    const leadSeatId = agentSeats.find((a) => a.id !== teammate.id)?.seatId;
    const seatByUid = new Map(seats.map((s) => [s.uid, s]));
    const teammateSeat = teammateSeatId ? seatByUid.get(teammateSeatId) : undefined;
    const leadSeat = leadSeatId ? seatByUid.get(leadSeatId) : undefined;
    if (!teammateSeat || !leadSeat) return { error: 'lead or teammate has no seat' };
    const dist = (s: { col: number; row: number }): number =>
      Math.abs(s.col - leadSeat.col) + Math.abs(s.row - leadSeat.row);
    const teammateDist = dist(teammateSeat);
    const closerFreeSeat = seats.find((s) => !s.assigned && dist(s) < teammateDist) ?? null;
    return { error: null, teammateDist, closerFreeSeat };
  }, teammateName);

  expect(report, 'teammate and lead must both be seated').toMatchObject({ error: null });
  expect(report, 'no free seat may be closer to the lead than the teammate seat').toMatchObject({
    closerFreeSeat: null,
  });
}

/** Select a character (agent or sub-agent) through the deterministic test hook
 *  — the same officeState.selectedAgentId a canvas click sets. Sub-agents use
 *  negative ids (first sub is -1). Selection is what reveals a sub-agent's
 *  live activity text in its overlay (hover shows only the subtask title). */
export async function selectCharacter(frame: OverlaySurface, agentId: number): Promise<void> {
  await frame.evaluate((id) => {
    window.__pixelAgentsTestHooks?.selectAgent?.(id);
  }, agentId);
}

/**
 * Expect one sub-agent per label, each wearing its own. A sub-agent's label
 * shows only while it is hovered or selected (the lead's label already names
 * the latest subtask; otherwise its overlay is an empty marker), so this
 * selects each sub-agent (negative id) in turn and reads its label.
 */
export async function expectSubagentLabels(
  frame: OverlaySurface,
  labels: string[],
  timeout = OVERLAY_TIMEOUT_MS,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const texts: string[] = [];
        for (const id of (await readAgentOverlayIds(frame)).filter((id) => id < 0)) {
          await selectCharacter(frame, id);
          const overlay = getOverlayByAgentId(frame, id);
          // ToolOverlay re-renders on the next frame; an empty marker stays empty.
          await expect(overlay)
            .toHaveText(/\S/, { timeout: 1_000 })
            .catch(() => undefined);
          texts.push((await overlay.textContent().catch(() => null)) ?? '');
        }
        return labels.map((label) => texts.filter((text) => text.includes(label)).length);
      },
      { timeout, message: `one sub-agent labelled each of: ${labels.join(', ')}` },
    )
    .toEqual(labels.map(() => 1));
}

export async function closeAgentFromOverlay(
  frame: OverlaySurface,
  options: { agentId?: number; text?: string },
  timeout = OVERLAY_TIMEOUT_MS,
): Promise<void> {
  const overlay =
    options.agentId !== undefined
      ? getOverlayByAgentId(frame, options.agentId).first()
      : getOverlayByText(frame, options.text ?? '').first();
  await expect(overlay).toBeVisible({ timeout });

  // Selecting an agent is what reveals its "Close agent" (×) button. The
  // production path selects via a canvas hit-test on the sprite; driving that
  // from a test means computing pixel offsets below the overlay, which is
  // geometry-brittle and previously caused retry-flakes (e.g. the "close via
  // X" lifecycle test). Instead, select deterministically through the test
  // hook: it sets officeState.selectedAgentId (the same state a click sets),
  // and ToolOverlay re-renders every rAF, so the × button surfaces and becomes
  // clickable on the next frame. The overlay carries its agent id as
  // data-agent-id, so the text-based lookup path resolves an id too.
  const agentId = options.agentId ?? Number(await overlay.getAttribute('data-agent-id'));
  await frame.evaluate((id) => {
    window.__pixelAgentsTestHooks?.selectAgent?.(id);
  }, agentId);

  const closeButton = overlay.locator('button[title="Close agent"]');
  await expect(closeButton).toBeVisible({ timeout });
  narrate.step('closing the agent via its "×" overlay button');
  await closeButton.click();
}
