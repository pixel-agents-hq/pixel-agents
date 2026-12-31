# Pixel Agents e2e tests

Playwright end-to-end tests for the VS Code extension and the standalone `npx pixel-agents` server. This README is the single source of truth for what's e2e-tested, what's not, and how to run the suite.

## What this suite covers

Behavioral overview by area. Each area corresponds to a `test.describe` block in the spec files, an `@area:` tag on each test title, and an Allure `epic` label.

### Spawn paths (`@area:spawn`)

Agents being created and adopted. Covers internal terminals launched by clicking `+ Agent`, external Claude sessions adopted by the hook server or the JSONL scanner, basic Task subagent appearance/despawn, and lead+teammate routing for inline and tmux team modes.

### Lifecycle regressions (`@area:lifecycle`)

Edge cases that historically caused agent-character desync: `/clear`, `--resume`, X-button close, dismissal cooldown, parallel sub-agents, teammate add/remove, rapid `/clear` followed by a new tool, late resume after stale cleanup.

### Cross-cutting checks (`@area:cross-cutting`)

Invariants that should hold across every spawn path: tool status text matches the active tool name, sound chimes fire on the right events, restored agents skip the matrix spawn animation, hook installer preserves third-party hooks, settings persist across webview reload, sub-agent permission timer fires, layout editor enter/paint/save/exit smoke.

### Teams routing (`@area:teams`)

Lead and teammate tool routing in both inline and tmux team modes, internal and external.

### Hooks-off matrix (`@area:matrix`)

Every spawn permutation (internal vs external origin × basic vs inline-teammate vs tmux-teammate mode) re-verified against the heuristic JSONL-polling path with the hook server disabled. Confirms the polling-based detection produces the same agent state as the hook-driven path.

### Standalone server (`@area:standalone`)

The `npx pixel-agents` CLI path: hook-driven lifecycle propagates from the local server into the browser SPA via the single `/ws` WebSocket endpoint. The Pixel Office MCP loop runs here too (`office-mcp.spec.ts`): the user allows it in the Intro, and a mock agent launched from the office calls the `/mcp` tools itself — with the endpoint and per-agent token from the `--mcp-config` file it was launched with, through the scenario step `callOfficeMcp` — to launch a helper with a first message and message it; the test asserts the helper's card, its terminal (the first message, then the tagged text) and the sender's walk and gist bubble. A tool group set to Off on the Settings window's Pixel Office MCP page makes a mock agent's call to one of its tools come back refused (its terminal shows the error) while another group's tool still answers. A PC opens a PC shell (`pc-shells.spec.ts`, no agent and no mock claude: the host's own `/bin/sh`): hovering the bundled layout's PC shows its Furniture label, a click on it — its Area mapped to two Directories — shows the Directory selector, the chosen one opens a login shell that echoes a typed command, its card joins the card bar while the PC's screen is lit (read through the `getPieceShownState` test hook), and the card's × asks while a command runs and ends the idle shell, card and lit screen going with it; on a phone the first tap shows the label and the second opens the selector and slides to the shell's terminal page.

### Pet system (`@area:pets`)

The animated pets feature, which has no hook dependency. Pet sprites load and the `petSpritesLoaded` broadcast arrives with manifest display names; placing a pet from the Pets-tab carousel toggles it on/off and persists across a panel reload via `~/.pixel-agents/layout.json`; clicking a pet shows a heart bubble that auto-dismisses and dismisses again on re-click. Pets render only on the canvas, so live state is read through the `getPets` / `petClick` e2e test hooks. FSM internals, pathfinding, FOLLOW, z-sort, and legacy-layout migration are covered by webview unit tests, not e2e.

### Layout editor (`@area:editor`)

Erase semantics and stroke-based undo in the layout editor. The erase tool clears a tile to VOID **and** deletes any furniture whose footprint the stroke passes through (left-click and right-drag entry points both covered, plus the negative case where an item away from the stroke survives). Undo is stroke-scoped: one click-drag of floor paint, wall paint, or erase collapses to a single undo entry, and a mouse-up splits consecutive strokes into separate entries. Tiles render only on the canvas, so state is read through the `getTiles` / `getFurniture` e2e test hooks; stroke boundaries go through a real canvas `mouseup` rather than a hook, since "every edit collapses into one undo entry" is the regression being guarded. Carpet's equivalent stroke-undo test lives in `@area:carpet`.

### Mobile shell (`@area:mobile`)

The standalone page on a phone-sized touch viewport (390×844, `hasTouch`): the mobile shell renders instead of the desktop toolbar; the + card launches an agent into the server PTY and slides to its terminal; the >_ / Office toggle, the two-step card tap (focus, then open), and the edge swipe in both directions switch pages; tapping a URL in the terminal opens it. Taps use Playwright's real touch input; the edge swipe dispatches the TouchEvent sequence of a finger drag, since `touchscreen` has no multi-step drag. The gesture state machines (edge swipe, terminal touch, card order) are unit-tested on the webview Node runner. That the VS Code webview never renders the mobile shell is pinned by the VS Code fixture itself, which waits for the desktop toolbar's `+ Agent` button.

## What's NOT covered (gaps + deferred)

Scenarios that exist as product behavior but are not in the automated suite. PRs that close a gap should remove the corresponding row.

| Scenario                                                                                 | Why not automated                                                                                                                            | Tracked                      |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Multi-window `layout.json` cross-sync                                                    | Needs two VS Code instances simultaneously; fixture work                                                                                     | none                         |
| External asset directory add/remove via Settings                                         | Needs bundled test asset packs                                                                                                               | none                         |
| Bypass-permissions startup flag                                                          | Security-sensitive; manual review path                                                                                                       | none                         |
| Workspace folder add/remove mid-session                                                  | Edge case; infra-heavy                                                                                                                       | none                         |
| Heuristic-timer cancellation after **internal-terminal** agent close                     | VS Code terminal panel collapse races the canvas click on the X overlay; covered via the external-agent variant which dodges the layout race | external variant in suite    |
| Mobile key bar (esc, shift+tab, trackpad, paste) above the software keyboard             | Only shows while the iOS/Android keyboard shrinks the visual viewport; headless browsers have no software keyboard                           | manual (phone)               |
| Terminal long-press selection, copy pill, handles, flick scroll; canvas pinch zoom       | Multi-touch timing gestures; the decision logic is unit-tested (`touchGesture`, `edgeSwipe`), the device feel is not                         | manual (phone)               |
| Mobile card bar long-press reorder                                                       | Long-press + drag on a horizontal scroller; ordering rules unit-tested (`cardBar.test.ts`)                                                   | manual (phone)               |
| Producer/viewer relay scenarios (multi-viewer replay, producer reconnect reconciliation) | Producer endpoint not yet built                                                                                                              | `feat/producer-viewer-split` |

## Pre-release manual smoke (~30 min)

CI green on this suite is the safety net for behavioral regressions. The checks below are what e2e can't meaningfully assert on (visual polish, real-Claude integration, cross-process behaviors). Run them before tagging a Marketplace release — not on every PR.

**Visual + interactive polish** (after any change touching `renderer.ts`, `spriteCache.ts`, `colorize.ts`, `*.tsx`, CSS, or `editorActions.ts`):

- Pan around the office with middle-mouse drag — characters z-sort correctly against same-row chairs and lower-row desks, no flicker.
- Spawn 3+ agents — matrix spawn animation renders cleanly, characters move smoothly between seats.
- Open the Layout editor — paint floor with HSBC sliders, place + rotate (R) furniture, toggle on/off (T) state, drag-to-move in SELECT, multi-stage Esc unwinds correctly.
- Hover and click characters — overlay text positioning is correct, selection outline crisp, click on a seat reassigns.

**Real Claude Code integration** (mock-claude is a fixture; real Claude's JSONL has edge cases the mock doesn't):

- Launch the Extension Development Host (F5), click + Agent, ask Claude to do a few tool-heavy turns and a permission-requiring tool. Watch for character desync, missing animations, stuck permission bubbles.
- Use a session with a large pasted image (multi-MB base64 user message) — confirm the "Possible format issue" warning doesn't false-fire and tool tracking still works.
- Test with one MCP server installed — confirm `mcp_progress` records don't break tool status.

**`npx pixel-agents` standalone** (e2e covers Chrome via Playwright; verify other browsers + real workflow):

- `node dist/cli.js` (or `npx pixel-agents` after publish), open `http://localhost:3100` in Firefox AND Safari, run a real Claude session in a terminal — confirm characters appear and animate via WebSocket.
- Refresh the browser mid-session — WebSocketTransport reconnects, agents reappear from server state.

**Cross-window sync** (rarely covered by CI, easy to break):

- Open two VS Code windows. Edit the layout in one (paint a tile, save). Within ~2 s the other window picks it up.

**First-run experience** (before publishing):

- Delete `~/.pixel-agents/` entirely. Launch the extension fresh — default layout loads, first-run tooltip appears, no console errors, hooks auto-install on first agent spawn.

**Platform sanity** (CI hosts ≠ your machine):

- On the OS you primarily develop on, run a normal session for ~5 minutes — confirm no surprise CPU spikes, no leaked file watchers, panel reload doesn't lose state.

Skip the F5 matrix walk-through that used to take hours — the e2e suite covers it. Hand-driven testing now exists only to catch what automated assertions structurally can't see.

## Running

```bash
cd pixel-agents
npm run compile && npm run e2e               # full suite (~10 min)

npm run e2e -- --grep "@area:spawn"          # filter by area tag
npm run e2e -- --grep "@area:cross-cutting"
npm run e2e -- --headed                      # watch chromium for standalone test

npm run e2e:inventory                        # regenerate the inventory section below
npm run test:report                          # build the Allure dashboard from latest run
npm run test:report:open                     # serve + open the Allure dashboard in a browser
```

## Mocking model & rules

E2E tests drive Pixel Agents through a Claude-like **process boundary**, not by poking internals. The mocked `claude` (`e2e/fixtures/mock-claude` → `mock-claude-runner.cjs`) behaves like the real CLI for the parts Pixel Agents observes: it spawns as a process, creates its own append-only JSONL transcripts, and executes the installed hook script under `~/.pixel-agents/hooks` — the same path the real CLI uses. The builder API itself (`claudeScenario(...)`, `.at()`, `.appendJsonl()`, `.emitHook()`, `.holdOpenFor()`) is documented in CONTRIBUTING.md → "Mock claude".

Rules for a correct test:

- **Drive behavior through a scenario, not by hand.** Define timed actions with the `claudeScenario(...)` builder and let the mock perform them. Don't hand-write transcript files or hand-fire hooks inside a terminal-driven test body.
- **Transcripts are append-only.** Existing JSONL lines are never mutated in place; new records appear later in the stream. Scenarios model this with timed `.appendJsonl(...)` steps.
- **Assert only on Playwright-visible outcomes** — agent overlays, character state, sound hooks — never on the mock's internals. The mock never decides pass/fail.
- **Standalone is the one exception.** `standalone/hooks.spec.ts` has no VS Code terminal to host a mocked `claude`, so it POSTs to the server's hook endpoint directly via `sendHookEvent`. That is correct _only_ for the standalone-server path; every terminal-driven test must use the scenario builder.

## What to read before adding a test

- `pixel-agents/CLAUDE.md` — architecture and message protocol
- `pixel-agents/e2e/fixtures/pixel-agents.ts` — fixture lifecycle
- `pixel-agents/e2e/helpers/` — every helper, especially `hooks.ts`, `mock-claude.ts`, `office.ts`, `webview.ts`

When you add a new test:

- Pick a `test.describe` block that matches an existing `@area:` tag, OR add a new area to the "What this suite covers" section above and pick a tag.
- Add `@area:<tag>` to the test title.
- Add Allure `epic` / `feature` / `story` labels matching the area.
- Run `npm run e2e:inventory` and commit the regenerated section.

When you remove a test:

- Run `npm run e2e:inventory` so the inventory drops it.
- If the scenario it tested is now manual or deferred, add a row to "What's NOT covered".

## Narration

Every VS Code run video is narrated. The narrator writes one yellow `[test]` line per
action taken and per assertion verified to a per-test log, and several surfaces
display it by simply tailing that log:

```
narrate.step()/check()  ──►  <tmpHome>/.claude-mock/test-narration.log     (yellow [test])
external mock stdout     ──►  <tmpHome>/.claude-mock/external-narration.log (magenta [external·tag])

Surface A — the "e2e monitor" terminal: opened by the fixture after VS Code
            finishes restoring the review layout (openMonitorTerminal). Tails
            BOTH logs, so even a test with no agents has a narrated surface
            from its first action.
Surface B — every mock-claude terminal tab: the wrapper backgrounds a headerless
            tail of both logs into its own stdout, interleaved with the runner's
            cyan [mock-claude] lines. Whichever tab has focus, the full story
            shows. Because the tail starts at byte 0, a tab opened mid-test
            replays the whole story so far.
```

Standalone recordings are deliberately raw browser artifacts. Their fixture has
no VS Code terminal or narration surface, so the eight standalone videos are
outside this narration contract.

Usage: the `pixelAgents` fixture exposes a `narrator` on its payload — tests call
`narrator.step('…')` before an action and `narrator.check('…')` after an
assertion resolves. Shared helpers narrate universal moments (spawning/closing an
agent) via the module-level `narrate` in `helpers/test-narration.ts`.

**Cosmetic-only contract (never violate):** Pixel Agents never reads terminal
output — its inputs are JSONL transcripts and hook POSTs — so narration cannot
change what a test exercises. Narration must **never carry an assertion, gate
logic, or affect timing**. Deleting every `step`/`check` call must leave all
tests passing. Never call the narrator from inside a browser-context callback
(`frame.waitForFunction`/`evaluate`/`.poll`) — it is Node-side only. Never add a
`waitForTimeout` for narration's sake. After the test body is complete, the
fixture may wait for the final narration marker to render before closing the
recorded window; that teardown-only synchronization cannot gate test behavior.

## Test inventory

This section is auto-generated. Do not edit between the markers; CI fails on drift.

<!-- BEGIN:E2E-INVENTORY -->

219 tests total. Generated by `scripts/generate-e2e-inventory.mjs`. Re-run after adding or removing tests.

### `@area:spawn` (7 tests)

- `e2e/claude/hooks-off/launch-drawer.spec.ts:41` — hovering + Agent opens a drawer with a badged, read-only row per workspace folder (Launch drawer (multi-root))
- `e2e/claude/hooks-off/launch-drawer.spec.ts:64` — tapping a drawer row launches an agent labeled with that Directory (Launch drawer (multi-root))
- `e2e/claude/hooks-off/launch-drawer.spec.ts:81` — a Directory defined in the office joins the drawer, launches, and survives a panel reload (Launch drawer (multi-root))
- `e2e/claude/hooks-on/basic.spec.ts:34` — internal terminal spawns agent and Task subagent appears then despawns (Hooks ON / spawn paths)
- `e2e/claude/hooks-on/basic.spec.ts:125` — external Claude session adopted via hook confirmation lifecycle (Hooks ON / spawn paths)
- `e2e/claude/hooks-on/worktrees.spec.ts:90` — a git workspace folder launches into a Worktree; closing its terminal in VS Code removes it (Worktrees (multi-root))
- `e2e/claude/hooks-on/worktrees.spec.ts:141` — a Worktree left with changes asks in the office; Commit to branch keeps them on the branch (Worktrees (multi-root))

### `@area:lifecycle` (22 tests)

- `e2e/claude/hooks-off/lifecycle.spec.ts:60` — /clear on internal agent reassigns the same character via JSONL polling (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:138` — /resume at startup reassigns the same agent via JSONL polling (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:184` — /clear edge case with a sibling agent in the same projectDir via JSONL polling (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:269` — /clear retains its character after the terminal editor moves (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:347` — heuristic late --resume after stale cleanup prevents zombie agents (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:411` — three parallel Task subagents in one turn render distinct sub-characters via polling (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:483` — inline teammate removed from team config disappears within one second via polling (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:545` — rapid /clear then new tool within 500ms lands on the reassigned agent via polling (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:606` — close via X prevents re-adoption of old JSONL during dismissal cooldown via polling (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:680` — external basic subagent with run_in_background but no teamName routes to basic path (Hooks OFF / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:84` — /clear on internal agent reassigns the same character to the new JSONL (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:146` — /resume reassigns the same agent within the grace window (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:213` — /clear edge case with a sibling agent in the same projectDir (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:304` — --resume after the grace window expires cleans up the old agent (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:389` — three parallel Task subagents in one turn render distinct sub-characters (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:462` — inline teammate removed from team config disappears within one second (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:524` — lead SessionEnd cascade-removes active inline teammates (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:610` — external basic subagent with run_in_background routes to basic path (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:679` — lead permission_prompt routes bubble to teammate not lead when teammates exist (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:768` — TeammateIdle marks only the targeted teammate done and leaves lead unchanged (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:882` — rapid /clear then new tool within 500ms lands on the reassigned agent (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:940` — close via X prevents re-adoption of old JSONL during dismissal cooldown (Hooks ON / lifecycle)

### `@area:cross-cutting` (22 tests)

- `e2e/claude/hooks-off/lifecycle.spec.ts:740` — agentToolsClear fires at turn end via turn_duration JSONL record (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:805` — heuristic permission timer is cancelled when an agent is closed via overlay (Hooks OFF / lifecycle)
- `e2e/claude/hooks-off/lifecycle.spec.ts:884` — sub-agent permission bubble fires on stalled non-exempt sub-tool via heuristic timer (Hooks OFF / lifecycle)
- `e2e/claude/hooks-on/consent.spec.ts:135` — fresh install: the Intro pages to the choices and Live updates writes the hooks (Hooks consent gate)
- `e2e/claude/hooks-on/consent.spec.ts:236` — Live updates left off warns first, writes nothing to ~/.claude, and persists hooks off (Hooks consent gate)
- `e2e/claude/hooks-on/consent.spec.ts:271` — the tour has no close and Escape writes nothing (Hooks consent gate)
- `e2e/claude/hooks-on/consent.spec.ts:302` — Back from the closing step lets unticking Live updates undo a landed install (Hooks consent gate)
- `e2e/claude/hooks-on/consent.spec.ts:347` — a failed install is reported, and unticking takes its grant back (Hooks consent gate › when settings.json cannot be parsed)
- `e2e/claude/hooks-on/consent.spec.ts:393` — clicking the office around the bubble neither answers nor dismisses (Hooks consent gate)
- `e2e/claude/hooks-on/consent.spec.ts:431` — a pre-consent 14-event install migrates to 12 with no prompt (Hooks consent gate / pre-consent install)
- `e2e/claude/hooks-on/consent.spec.ts:472` — Settings toggle removes the migrated hooks and keeps third-party entries (Hooks consent gate / pre-consent install)
- `e2e/claude/hooks-on/consent.spec.ts:524` — a failed uninstall does not persist hooks-off (Hooks consent gate / toggle-off failure)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1039` — done sound chime fires on agentStatus waiting (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1132` — restored agents skip the matrix spawn animation (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1216` — tool status text matches every PreToolUse tool name (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1311` — permission sound chime fires on agentToolPermission (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1433` — pixel-agents hook is installed in settings.json on extension startup (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1455` — hook install and uninstall round-trip via the Settings toggle (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1509` — permission bubble auto-clears when a fresh PreToolUse arrives (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1583` — settings toggles persist across a webview reload (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1636` — layout editor enter paint save persist and exit round-trip (Hooks ON / lifecycle)
- `e2e/claude/hooks-on/lifecycle.spec.ts:1716` — hook uninstall preserves a pre-existing third-party hook entry (Hooks ON / lifecycle)

### `@area:teams` (7 tests)

- `e2e/claude/hooks-on/teams.spec.ts:64` — internal terminal lead with inline teammate routes tools to teammate (Hooks ON / teams)
- `e2e/claude/hooks-on/teams.spec.ts:121` — internal terminal lead with tmux teammate routes tools to teammate (Hooks ON / teams)
- `e2e/claude/hooks-on/teams.spec.ts:195` — new-harness background agent becomes a named teammate character (Hooks ON / teams)
- `e2e/claude/hooks-on/teams.spec.ts:287` — unnamed background spawn stays a sub-agent with live activity and survives Stop (Hooks ON / teams)
- `e2e/claude/hooks-on/teams.spec.ts:358` — named background spawn becomes a teammate and badges the spawner LEAD (Hooks ON / teams)
- `e2e/claude/hooks-on/teams.spec.ts:422` — external session lead with inline teammate routes tools to teammate (Hooks ON / teams)
- `e2e/claude/hooks-on/teams.spec.ts:494` — external session lead with tmux teammate routes tools to teammate (Hooks ON / teams)

### `@area:matrix` (6 tests)

- `e2e/claude/hooks-off/matrix.spec.ts:49` — internal basic spawn adopted via JSONL polling (Hooks OFF / matrix)
- `e2e/claude/hooks-off/matrix.spec.ts:87` — internal inline teammate adopted via JSONL polling (Hooks OFF / matrix)
- `e2e/claude/hooks-off/matrix.spec.ts:143` — internal tmux teammate adopted via JSONL polling (Hooks OFF / matrix)
- `e2e/claude/hooks-off/matrix.spec.ts:208` — external basic spawn adopted via JSONL polling (Hooks OFF / matrix)
- `e2e/claude/hooks-off/matrix.spec.ts:253` — external inline teammate adopted via JSONL polling (Hooks OFF / matrix)
- `e2e/claude/hooks-off/matrix.spec.ts:312` — external tmux teammate adopted via JSONL polling (Hooks OFF / matrix)

### `@area:standalone` (101 tests)

- `e2e/standalone/agent-label-preview.spec.ts:58` — Labels, under Agents, opens the Agent Labels page; the Agents page holds none of it (Standalone / Agent Labels page)
- `e2e/standalone/agent-label-preview.spec.ts:129` — scrolled to its last row, the page keeps the preview in view, and it follows a change made down there (Standalone / agent label preview, pinned)
- `e2e/standalone/agent-label-preview.spec.ts:156` — the preview shows both forms, follows a changed setting and switches status (Standalone / agent label preview)
- `e2e/standalone/agent-label-preview.spec.ts:206` — in a Permission request the samples show the "…" speech bubble only while Show Permission Bubble is on; waiting for input shows none (Standalone / agent label preview, permission bubble)
- `e2e/standalone/agent-label-preview.spec.ts:242` — a label whose only part is the context gauge is the bar alone, with no empty box (Standalone / agent label preview, gauge only)
- `e2e/standalone/agent-label-preview.spec.ts:392` — no label setting and no status resizes the preview or moves its samples and the rows (Standalone / agent label preview, fixed size)
- `e2e/standalone/agent-labels.spec.ts:43` — a resting label shows only in the statuses switched on (Standalone / agent labels at rest)
- `e2e/standalone/agent-labels.spec.ts:84` — a change in one office reaches another office open on the same server (Standalone / agent labels at rest)
- `e2e/standalone/agent-labels.spec.ts:123` — each form carries the parts chosen for it, at the chosen size and opacity (Standalone / agent labels at rest)
- `e2e/standalone/agent-labels.spec.ts:188` — off, a permission request draws no "…" speech bubble and its label still reads Needs approval; on again, it returns (Standalone / the permission bubble switch)
- `e2e/standalone/agent-labels.spec.ts:240` — a finished turn left unanswered stays Done through the idle notice; a question makes the label read Waiting for input with no speech bubble (Standalone / an agent waiting for input)
- `e2e/standalone/characters.spec.ts:26` — a part picked in the Characters view is saved by Save and survives a reload (Standalone / Characters)
- `e2e/standalone/characters.spec.ts:87` — a piece saved as a new item is worn, saved beside the cast, and offered after a reload (Standalone / Characters items)
- `e2e/standalone/characters.spec.ts:143` — Agents opens the roster beside the + button: a click launches as that character, the pencil edits it (Standalone / Characters roster)
- `e2e/standalone/characters.spec.ts:217` — a narrow desktop window gets the phone strip but keeps its scrollbar (Standalone / Characters roster in a narrow window)
- `e2e/standalone/conversations.spec.ts:53` — a closed conversation is listed with its title and resumes as the same character in the same seat (Standalone / conversation sidebar)
- `e2e/standalone/conversations.spec.ts:152` — a Directory lists five past conversations, shows five more on request, and the search finds any of them (Standalone / conversation sidebar)
- `e2e/standalone/conversations.spec.ts:231` — a Directory added or deleted gains or loses its section at once, no reload (Standalone / conversation sidebar)
- `e2e/standalone/conversations.spec.ts:260` — the sidebar starts shut, opens from its button and stays as it was left (Standalone / conversation sidebar, as a new browser finds it)
- `e2e/standalone/directory-modal.spec.ts:45` — Enter on Cancel cancels and Enter on an Area toggles it; neither saves (Standalone / Directory modal keyboard)
- `e2e/standalone/directory-modal.spec.ts:79` — Enter in the path field saves (Standalone / Directory modal keyboard)
- `e2e/standalone/directory-modal.spec.ts:100` — an unnamed Directory keeps its Area under the name the host gave it (Standalone / Directory Area mapping)
- `e2e/standalone/external-assets.spec.ts:48` — a pack linked by path is listed with what it gave, in the palette, and removed (Standalone / External assets)
- `e2e/standalone/external-assets.spec.ts:93` — a broken pack shows its problem (Standalone / External assets)
- `e2e/standalone/external-assets.spec.ts:111` — a furniture folder linked by path is listed as furniture and placed from the palette (Standalone / External assets › one furniture, no pack around it)
- `e2e/standalone/external-assets.spec.ts:143` — a path that is no asset is refused with the reason, and nothing is listed (Standalone / External assets › one furniture, no pack around it)
- `e2e/standalone/external-assets.spec.ts:163` — a furniture picked from the device is imported, asked before it is replaced, in the palette, and deleted on remove (Standalone / External assets › imported from this device)
- `e2e/standalone/external-assets.spec.ts:218` — files that are no asset are refused with the reason, and nothing is kept (Standalone / External assets › imported from this device)
- `e2e/standalone/hooks.spec.ts:38` — propagates hook-driven lifecycle into the browser UI (Standalone / hooks)
- `e2e/standalone/hooks.spec.ts:132` — a cleared session shows a full gauge on the character and the card (Standalone / context after /clear)
- `e2e/standalone/hooks.spec.ts:205` — the tokened page shows the Intro and Live updates writes the hooks (Standalone / hooks consent)
- `e2e/standalone/hooks.spec.ts:247` — an untokened spectator page never sees the consent dialog (Standalone / hooks consent)
- `e2e/standalone/hooks.spec.ts:269` — an untokened spectator page shows no toolbar, only a View only label (Standalone / hooks consent)
- `e2e/standalone/hooks.spec.ts:296` — the hooks checkbox reflects install state, its disclosure is behind Read more, and the switch is the consent grant (Standalone / hooks consent)
- `e2e/standalone/hooks.spec.ts:412` — the choices step asks both, and Back revises the answer (Standalone / Pixel Office MCP consent)
- `e2e/standalone/hooks.spec.ts:450` — is greeted again, not welcomed, and offered only what is not on (Standalone / a returning user with the usage bars on)
- `e2e/standalone/hooks.spec.ts:481` — an office that finished the Intro earlier sees the step alone; Settings follows it (Standalone / Pixel Office MCP step alone)
- `e2e/standalone/launch-drawer.spec.ts:51` — the server start directory is a badged host row that launches an agent labeled with it (Standalone / launch drawer)
- `e2e/standalone/launch-drawer.spec.ts:96` — the start directory's pencil sets its default characters and nothing else (Standalone / host Directory characters)
- `e2e/standalone/launch-drawer.spec.ts:143` — a Directory added in the modal launches an agent and is still there after a reload (Standalone / user-defined Directories)
- `e2e/standalone/launch-drawer.spec.ts:200` — deleting a Directory drops its row and leaves its running agent alone (Standalone / user-defined Directories)
- `e2e/standalone/launch-drawer.spec.ts:248` — an invalid path is refused inline and nothing is persisted (Standalone / Directory validation)
- `e2e/standalone/launch-drawer.spec.ts:297` — a past session offers its working directory as a tap that fills the path (Standalone / Directory suggestions)
- `e2e/standalone/launch-drawer.spec.ts:353` — the start directory is hidden by default and Show Start Directory lists it (Standalone / host Directory setting)
- `e2e/standalone/launch-drawer.spec.ts:387` — the permission mode lands on disk and survives a reload (Standalone / permission mode)
- `e2e/standalone/launch-drawer.spec.ts:428` — choosing a permission mode in one office shows it in another already open (Standalone / permission mode)
- `e2e/standalone/launch-drawer.spec.ts:485` — the drawer fits the viewport, its rows scroll, and + Directory stays reachable (Standalone / long Directory lists)
- `e2e/standalone/message-dialogs.spec.ts:92` — a Message typed into an idle agent shows in a dialog for 8 s, held while hovered (Standalone / Message dialogs)
- `e2e/standalone/message-dialogs.spec.ts:131` — a Message typed into a busy agent is delivered and shown; a click dismisses the dialog (Standalone / Message dialogs)
- `e2e/standalone/message-dialogs.spec.ts:167` — keys answering a question on the recipient screen show the sender gist (Standalone / Message dialogs)
- `e2e/standalone/message-dialogs.spec.ts:211` — a message sent with the CLI's own session messaging shows the same way (Standalone / Message dialogs)
- `e2e/standalone/message-dialogs.spec.ts:251` — an agent launching another walks to its seat; it appears as the launcher arrives, and its gist of the first message shows (Standalone / Message dialogs)
- `e2e/standalone/multi-server-hooks.spec.ts:31` — extension and standalone both stay hook-driven without cross-contamination (Standalone / multi-server hooks)
- `e2e/standalone/office-mcp-characters.spec.ts:33` — an agent's create_character joins the open office's roster and the Characters view's undo reverts it (Standalone / Pixel Office MCP characters)
- `e2e/standalone/office-mcp.spec.ts:73` — an agent launches another with a first message and messages it; the office shows the walk and the gist (Standalone / Pixel Office MCP)
- `e2e/standalone/office-mcp.spec.ts:173` — picture_layout: the open office draws the room and the agent gets the picture, whole or cropped, with a numbered grid (Standalone / Pixel Office MCP)
- `e2e/standalone/office-mcp.spec.ts:227` — a tool group set to Off in Settings is refused to an agent's call, while the other groups still answer (Standalone / Pixel Office MCP tool groups)
- `e2e/standalone/office-mcp.spec.ts:269` — a tool switched off by hand inside its group makes the group read Custom and is refused to an agent's call, while its neighbours answer (Standalone / Pixel Office MCP tool groups)
- `e2e/standalone/pc-shells.spec.ts:114` — hover, the Directory selector, a shell that echoes, its card and lit PC, and × (Standalone / PC shells)
- `e2e/standalone/pc-shells.spec.ts:212` — deleting a PC closes its idle shell with no question (Standalone / PC shells)
- `e2e/standalone/settings.spec.ts:102` — each category opens its page; Settings opens on General, then on the category left open (Standalone / Settings window)
- `e2e/standalone/settings.spec.ts:198` — a switch changed in the window takes effect in the office at once (Standalone / Settings window)
- `e2e/standalone/settings.spec.ts:221` — Seat Sub-agents at PCs is off by default, and once on is kept across a reload (Standalone / Settings window)
- `e2e/standalone/settings.spec.ts:237` — the chime has a volume and a switch per moment, shown only while Sound Notifications is on, kept across a reload (Standalone / Settings window)
- `e2e/standalone/settings.spec.ts:299` — a switch that grants something turns on at once, its terms behind Read more, and moves only when the server says (Standalone / Settings window)
- `e2e/standalone/settings.spec.ts:339` — Usage Bars turns on at once, its terms behind Read more (Standalone / Settings window)
- `e2e/standalone/settings.spec.ts:373` — the volume slider chimes once when a drag lets go, never while it is held (Standalone / Settings window)
- `e2e/standalone/settings.spec.ts:411` — Help lists the two replays, the Intro first; About holds the version, the links and the contributors (Standalone / Settings window)
- `e2e/standalone/settings.spec.ts:468` — a replayed Intro closes at any step, on its x and on Escape, and changes nothing (Standalone / Settings window, the Intro replayed)
- `e2e/standalone/sign-in.spec.ts:18` — a signed-out Claude Code holds the Intro until a code signs it in (Standalone / sign-in)
- `e2e/standalone/sign-in.spec.ts:55` — a reload after signing in skips the step (Standalone / sign-in)
- `e2e/standalone/terminal.spec.ts:97` — browser-launched agent gets a PTY terminal, hooks route to its character, close cleans up (Standalone / terminal)
- `e2e/standalone/terminal.spec.ts:153` — an adopted session is a ghost with Display Headless as Ghosts on, an agent launched here never is, and it survives a reload (Standalone / terminal)
- `e2e/standalone/terminal.spec.ts:195` — every tab takes mouse input, and a narrow window keeps the cards and close reachable (Standalone / terminal)
- `e2e/standalone/terminal.spec.ts:230` — a card dragged on the desktop moves on an open phone too, and stays after a reload (Standalone / terminal)
- `e2e/standalone/terminal.spec.ts:271` — copies are verbatim; Alt+C copies the selection re-flowed as text (Standalone / terminal)
- `e2e/standalone/terminal.spec.ts:364` — a URL Claude Code broke across rows opens and copies whole (Standalone / terminal)
- `e2e/standalone/terminal.spec.ts:438` — a path printed in the terminal that exists on the host is a link that shows it in the file manager; one that does not is plain text (Standalone / terminal)
- `e2e/standalone/terminal.spec.ts:489` — a file dropped on the terminal is saved on the host and its path pasted in; one already on the host is not copied (Standalone / terminal)
- `e2e/standalone/terminal.spec.ts:544` — a screenshot pasted into the terminal is saved on the host and its path pasted in; pasted text stays text (Standalone / terminal)
- `e2e/standalone/terminal.spec.ts:590` — --no-terminal keeps the office watch-only: launch disabled, hook-driven agents still render (Standalone / terminal disabled)
- `e2e/standalone/terminal.spec.ts:616` — --no-terminal has no Display Headless as Ghosts: every agent there is adopted, so none is headless (Standalone / terminal disabled)
- `e2e/standalone/terminal.spec.ts:653` — a path printed in the terminal is plain text: the file manager would open where nobody is (Standalone / terminal opened from another address)
- `e2e/standalone/tutorial.spec.ts:40` — the closing step asks; the greeter sits and becomes the Guide, with a card and a terminal; quests skip in any order, and the finished checklist goes (Standalone / Tutorial)
- `e2e/standalone/tutorial.spec.ts:121` — No, thanks ends the Intro as before, launching nothing (Standalone / Tutorial)
- `e2e/standalone/tutorial.spec.ts:146` — Settings → Replay the Tutorial starts it at once: no ask, no greeter, the Guide seated with its card, terminal and checklist (Standalone / Tutorial replay)
- `e2e/standalone/ui.spec.ts:40` — closeAgent despawns the character (Standalone / UI)
- `e2e/standalone/ui.spec.ts:74` — Debug View renders JSONL diagnostics in standalone (Standalone / UI)
- `e2e/standalone/ui.spec.ts:108` — the layout editor's toolbar has Erase and More, More holding Export Layout and Import Layout (Standalone / UI)
- `e2e/standalone/ui.spec.ts:166` — browser Export Layout, through More, downloads the layout on screen, unsaved change included (Standalone / UI)
- `e2e/standalone/ui.spec.ts:200` — browser Import Layout, through More, applies the chosen file (Standalone / UI)
- `e2e/standalone/ui.spec.ts:240` — ConnectionIndicator appears when the WebSocket connection drops (Standalone / UI)
- `e2e/standalone/ui.spec.ts:267` — in a narrow office the radio stands clear of the toolbar, every button hit where it is drawn (Standalone / UI)
- `e2e/standalone/worktrees.spec.ts:83` — a git Directory row offers a worktree launch; its agent wears the worktree mark (Standalone / worktrees)
- `e2e/standalone/worktrees.spec.ts:144` — the worktree button asks for a name and a branch to start from (Standalone / worktrees)
- `e2e/standalone/worktrees.spec.ts:196` — closing a Worktree agent with changes asks before it stops; Commit to branch keeps them on the branch (Standalone / worktrees)
- `e2e/standalone/worktrees.spec.ts:269` — a kept Worktree with changes is removed from the list by an answer under its row, no dialog (Standalone / worktrees)
- `e2e/standalone/worktrees.spec.ts:327` — a Worktree agent that exits on its own with changes asks every office (Standalone / worktrees)
- `e2e/standalone/worktrees.spec.ts:379` — a parked Worktree's conversation resumes into its rebuilt folder, the saved changes uncommitted (Standalone / worktrees)
- `e2e/standalone/worktrees.spec.ts:463` — an agent that moves itself into a worktree and out again is followed, wearing the mark meanwhile (Standalone / worktrees)
- `e2e/standalone/worktrees.spec.ts:548` — one of Claude Code's worktrees is removed from the Worktrees list, folder and branch, after confirming what it loses (Standalone / worktrees)

### `@area:areas` (10 tests)

- `e2e/claude/hooks-off/areas-multiroot.spec.ts:85` — painting an area labels tiles in the layout (Areas (multi-root))
- `e2e/claude/hooks-off/areas-multiroot.spec.ts:113` — areas can be added and removed (Areas (multi-root))
- `e2e/claude/hooks-off/areas-multiroot.spec.ts:146` — a folder can be mapped to an area and the mapping persists (Areas (multi-root))
- `e2e/claude/hooks-off/areas-multiroot.spec.ts:181` — an agent for the MAPPED folder takes a seat inside its area (Areas (multi-root) › seat preference (alpha → Engineering))
- `e2e/claude/hooks-off/areas-multiroot.spec.ts:212` — an agent for an UNMAPPED folder is not forced into the area (Areas (multi-root) › seat preference (alpha → Engineering))
- `e2e/claude/hooks-off/areas-multiroot.spec.ts:256` — a Directory assigned an Area in its modal seats the agent it launches inside that Area (Areas (multi-root) › Area assignment from the Directory modal)
- `e2e/claude/hooks-off/areas-multiroot.spec.ts:309` — renaming a Directory carries its Area mapping to the new name (Areas (multi-root) › Area assignment from the Directory modal › rename)
- `e2e/claude/hooks-off/areas.spec.ts:40` — seeded areas + areaTiles load and showAreas is effective (Areas (single-folder) › seeded area data + show-areas state)
- `e2e/claude/hooks-off/areas.spec.ts:72` — the host-contributed workspace folder makes the Areas tool reachable (Areas (single-folder))
- `e2e/claude/hooks-off/areas.spec.ts:92` — the Areas tool button is visible with a seeded areas layout (Areas (single-folder) › seeded areas layout (positive gate))

### `@area:carpet` (8 tests)

- `e2e/claude/hooks-off/carpet.spec.ts:50` — carpet sprites load + broadcast, and the Carpet category renders variants (Carpet)
- `e2e/claude/hooks-off/carpet.spec.ts:71` — painting a tile records it in the carpet layer (Carpet)
- `e2e/claude/hooks-off/carpet.spec.ts:88` — autotiling: the junction case reflects neighboring carpet tiles (Carpet)
- `e2e/claude/hooks-off/carpet.spec.ts:129` — erasing removes a carpet tile (Carpet)
- `e2e/claude/hooks-off/carpet.spec.ts:152` — the carpet eyedropper copies a tile’s variant (Carpet)
- `e2e/claude/hooks-off/carpet.spec.ts:180` — a carpet stroke is a single undo entry (Carpet)
- `e2e/claude/hooks-off/carpet.spec.ts:201` — carpet tiles persist across a save + panel reload (Carpet)
- `e2e/claude/hooks-off/carpet.spec.ts:297` — a seeded carpet coexists with furniture on the same tile (Carpet surface placement (seeded))

### `@area:editor` (17 tests)

- `e2e/claude/hooks-off/editor.spec.ts:101` — erasing a tile deletes the furniture it passes through (Layout editor — erase)
- `e2e/claude/hooks-off/editor.spec.ts:124` — erasing away from an item leaves it in place (Layout editor — erase)
- `e2e/claude/hooks-off/editor.spec.ts:146` — one undo restores both the tiles and the furniture an erase stroke removed (Layout editor — erase)
- `e2e/claude/hooks-off/editor.spec.ts:184` — a right-drag erase stroke is a single undo entry (Layout editor — erase)
- `e2e/claude/hooks-off/editor.spec.ts:223` — a floor paint stroke is a single undo entry (Layout editor — stroke undo)
- `e2e/claude/hooks-off/editor.spec.ts:261` — a wall paint stroke is a single undo entry (Layout editor — stroke undo)
- `e2e/claude/hooks-off/editor.spec.ts:297` — separate strokes stay separate undo entries (Layout editor — stroke undo)
- `e2e/claude/hooks-off/editor.spec.ts:388` — dragging a desk moves the item standing on it (Layout editor — desks carry what stands on them)
- `e2e/claude/hooks-off/editor.spec.ts:413` — rotating a desk turns the item standing on it (Layout editor — desks carry what stands on them)
- `e2e/claude/hooks-off/editor.spec.ts:441` — alt-dragging a desk copies it with the item standing on it (Layout editor — desks carry what stands on them)
- `e2e/claude/hooks-off/editor.spec.ts:473` — an alt-drag copy that overlaps the original is refused (Layout editor — desks carry what stands on them)
- `e2e/claude/hooks-off/editor.spec.ts:498` — one undo removes the whole copied group (Layout editor — desks carry what stands on them)
- `e2e/claude/hooks-off/editor.spec.ts:516` — selecting a placed item closes the open tool panel, and R rotates it (Layout editor — desks carry what stands on them)
- `e2e/claude/hooks-off/editor.spec.ts:567` — a drag that would push the item on the desk off the grid is refused (Layout editor — a desk group fits as a whole or not at all)
- `e2e/claude/hooks-off/editor.spec.ts:621` — a rotation that would swing the item on the desk into a chair is refused (Layout editor — a rotation fits as a whole or not at all)
- `e2e/claude/hooks-off/editor.spec.ts:675` — a copy of an uncoloured item stays uncoloured under a Colorize palette (Layout editor — Furniture Copy)
- `e2e/claude/hooks-off/editor.spec.ts:738` — eyedropping the item on a desk copies its colour, as its own undo entry (Layout editor — colour eyedropper)

### `@area:mobile` (16 tests)

- `e2e/standalone/agent-label-preview.spec.ts:267` — the preview fits the phone form of Settings with no sideways scroll (Standalone / agent label preview on a phone)
- `e2e/standalone/agent-label-preview.spec.ts:420` — in the phone form too, the preview keeps one size whatever the setting (Standalone / agent label preview, fixed size on a phone)
- `e2e/standalone/external-assets.spec.ts:243` — a folder picked on the phone is imported and marked so (Standalone / External assets on a phone)
- `e2e/standalone/launch-drawer.spec.ts:516` — the phone drawer fits above the card bar and keeps + Directory reachable (Standalone / long Directory lists on a phone)
- `e2e/standalone/launch-drawer.spec.ts:540` — a long press on a row reveals its buttons instead of launching; a tap elsewhere hides them; the pencil edits (Standalone / Directory row buttons on a phone)
- `e2e/standalone/mobile.spec.ts:165` — phone shell: + card launches and slides to the terminal; toggle, card taps and edge swipe navigate (Standalone / mobile shell)
- `e2e/standalone/mobile.spec.ts:224` — the menu lists a finished conversation over Settings; a tap resumes it and slides to its terminal (Standalone / mobile shell)
- `e2e/standalone/mobile.spec.ts:263` — tapping a URL in the terminal opens it; a sideways drag from it does not (Standalone / mobile shell)
- `e2e/standalone/mobile.spec.ts:298` — the key bar shows while the software keyboard is up, under both viewport resize policies (Standalone / mobile shell)
- `e2e/standalone/mobile.spec.ts:327` — copy and paste work on a plain-http origin (no Clipboard API) (Standalone / mobile shell)
- `e2e/standalone/mobile.spec.ts:402` — a two-finger pan stops the camera following a character; a pure pinch does not (Standalone / mobile shell)
- `e2e/standalone/mobile.spec.ts:442` — the trackpad key follows the finger that pressed it, not touches[0] (Standalone / mobile shell)
- `e2e/standalone/mobile.spec.ts:502` — a trackpad drag from the pad to either screen edge sweeps a full line (Standalone / mobile shell)
- `e2e/standalone/mobile.spec.ts:562` — the arrow on the + card toggles the roster: a tap launches as that character, a hold edits it (Standalone / mobile shell)
- `e2e/standalone/pc-shells.spec.ts:255` — the first tap shows the label, the second opens the selector, and the shell slides in (Standalone / PC shells › on a phone)
- `e2e/standalone/settings.spec.ts:527` — Settings fills the screen with the category list; a tap opens a page, Back returns to the list (Standalone / Settings window on a phone)

### `@area:pets` (3 tests)

- `e2e/claude/hooks-off/pets.spec.ts:90` — pet sprites load, broadcast, and expose manifest names in the editor (Pets)
- `e2e/claude/hooks-off/pets.spec.ts:117` — placing a pet toggles it on/off and persists across a panel reload (Pets)
- `e2e/claude/hooks-off/pets.spec.ts:202` — clicking a pet shows a heart bubble that auto-dismisses and dismisses on re-click (Pets)

<!-- END:E2E-INVENTORY -->

## Coverage philosophy

We do not measure e2e via code coverage (too noisy, doesn't map to user-observable scenarios). Coverage is tracked by:

1. **The inventory section above** — every test in the suite with its area tag and file:line.
2. **The "What's NOT covered" gap list** — deliberately maintained; closing a gap removes the corresponding row.
3. **Allure dashboard** — `epic` / `feature` / `story` labels group tests by area without needing this file. Run `npm run test:report` after a suite run, then open `allure-report/allure/index.html` → Behaviors view.
