# Changelog

## v1.7.0

### Features

- **Pixel Office MCP** ([#479](https://github.com/pixel-agents-hq/pixel-agents/pull/479), [#480](https://github.com/pixel-agents-hq/pixel-agents/pull/480), [#481](https://github.com/pixel-agents-hq/pixel-agents/pull/481), [#482](https://github.com/pixel-agents-hq/pixel-agents/pull/482)) — The agents you launch from the office can now see it and act on it, once you say yes in the Intro or Settings. They list who is working and on what, read and rearrange the layout (and take a picture of it to check their work), launch helpers into other Directories, read each other's terminals and message them, walk over to visit, design characters and set up Directories. You watch it happen: a layout edit builds outward from where the agent stands, and a messenger walks to its recipient. Nothing is installed: each launch gets `--mcp-config` with a key made for that agent alone, and agents started outside the office never get it. Agents' layout and character edits have an **Undo <agent>'s edit** button and wait while you have unsaved changes.
- **Tool groups** ([#502](https://github.com/pixel-agents-hq/pixel-agents/pull/502)) — **Settings → Pixel Office MCP** sets each group of tools (layout, characters, agents, Directories, shells, help) to off, read-only or full, and any single tool by hand inside its group. An older read-only switch reads as every group at read-only.
- **A hands-on tutorial** ([#483](https://github.com/pixel-agents-hq/pixel-agents/pull/483)) — At the end of the Intro, the greeter can become a real Claude Code session, the Guide, that sits down and shows you around: create a character, add a Directory, put an agent to work, make the office yours. A checklist tracks the four steps, each ticked when the office sees it happen; **Skip** and **Quit** are always there.
- **Messages between agents** — A message one agent sends another opens in a dialog at the office's foot, with the sender's face and name and the recipients as mentions, as the sender reaches its recipient. Messages sent with Claude Code's own SendMessage show the same way, and an agent launched by another appears as its launcher reaches its seat.
- **Worktrees** ([#477](https://github.com/pixel-agents-hq/pixel-agents/pull/477)) — A git Directory can launch an agent into a new Worktree: a checkout on a branch of its own, named and started from the branch you pick. When the agent leaves, a clean Worktree is removed, one with commits is parked with its branch kept, and one with uncommitted changes asks you to save, keep or discard. Each Directory lists its Worktrees with their state, size, files and commits, to resume or remove; worktrees Claude Code made itself are listed too. An agent that moves into or out of a worktree mid-session is followed.
- **PCs open a shell** ([#484](https://github.com/pixel-agents-hq/pixel-agents/pull/484)) — Click a free PC to open a terminal on the host in its Area's Directory: a lit PC and a card of its own, in the browser or as a VS Code terminal. Furniture can now declare how it reacts (a label, a panel, states) in its manifest's `interactive` block, so an external piece can do the same; hovering one shows its label ("Free", "Byte works here", "Shell in api").
- **Sign in from the Intro, now a dialog box** ([#486](https://github.com/pixel-agents-hq/pixel-agents/pull/486), [#488](https://github.com/pixel-agents-hq/pixel-agents/pull/488)) — The Intro is a game-style dialog box along the office's foot, with the greeter's face on its border. If Claude Code is installed but signed out, a sign-in step comes first; on a remote office you paste the code the sign-in page ends on. Usage bars, live updates and the Pixel Office MCP are asked on one step. **Settings → Help** replays the Intro or the tutorial.
- **Walls like floors** ([#476](https://github.com/pixel-agents-hq/pixel-agents/pull/476)) — Eight new wall sets (brick, wood planks, stone, wainscot, office panel, glass partition, half panel, cubicle), painted with a set and a colour per tile like floors, with a Copy tool to pick one up off a wall.
- **Select many at once** ([#475](https://github.com/pixel-agents-hq/pixel-agents/pull/475)) — Pick a whole floor or wall section to restyle it live, and select several furniture items with Shift+click or a box drag to recolour, turn, toggle, delete, move or copy them together.
- **Send files to a terminal** ([#474](https://github.com/pixel-agents-hq/pixel-agents/pull/474), [#489](https://github.com/pixel-agents-hq/pixel-agents/pull/489)) — Drop a file on an agent's terminal, attach it on a phone, or paste a screenshot or copied files: it is saved on the host and its path typed in. **Settings → Save Sent Files To** picks the folder; the office's own uploads folder is cleaned after 7 days.
- **Paths in the terminal** — A file or folder path an agent prints is a link that shows it in Finder or Explorer, when the office is open on the host itself.
- **A Settings window** ([#500](https://github.com/pixel-agents-hq/pixel-agents/pull/500), [#501](https://github.com/pixel-agents-hq/pixel-agents/pull/501)) — Settings is a window of categories: General, Sound, Agents, Agent Labels, Claude Code, Pixel Office MCP, External assets, Help and About. Agents launch in a permission mode of ask, auto or skip; the chime has a volume and a switch per moment; and the agent label's statuses, parts, size and opacity are settings, previewed live.
- **External assets, one at a time** ([#503](https://github.com/pixel-agents-hq/pixel-agents/pull/503)) — Link a single furniture folder or image beside whole packs, or import one from the device you are on (the office keeps its own copy, so it works from a phone). Settings lists what each one gave and what is wrong with it.
- **Agents pick up after a dropped connection** — When Claude Code's response breaks off with "Connection lost mid-response", the standalone office types `continue` into the agent after 30 s of quiet, at most 3 times in a row.
- **`--trust-directories`** ([#486](https://github.com/pixel-agents-hq/pixel-agents/pull/486)) — A `pixel-agents` flag for a machine whose folders are all yours (a remote server): it answers Claude Code's "do you trust this folder?" for the agents the office launches.

### Changes

- **One bar per reported limit** ([#487](https://github.com/pixel-agents-hq/pixel-agents/pull/487)) — The usage bars draw the windows your plan reports: a weekly bar alone on a plan with no 5-hour limit, none for an account without plan limits, and nothing until the first report.
- **A PC is its agent's between turns** ([#489](https://github.com/pixel-agents-hq/pixel-agents/pull/489)) — An idle agent's PC reads "Byte works here", not "Free"; with an agent selected, clicking a PC seats it at that PC's chair. A Directory added from the host (the start directory, a workspace folder) can now have default characters.
- **Waiting for input wears no bubble** ([#501](https://github.com/pixel-agents-hq/pixel-agents/pull/501)) — Claude Code's idle notice follows every turn left unanswered for a minute, so the "…" no longer stands over every agent that simply finished; a real question still arrives as a permission request.
- **The default cast is renamed** ([#483](https://github.com/pixel-agents-hq/pixel-agents/pull/483)) — Byte, Nova, Pip, Echo, Dot and Volt; the default office has two Areas, Studio and Lounge.
- **The conversation sidebar starts shut** ([#489](https://github.com/pixel-agents-hq/pixel-agents/pull/489)) and remembers how you left it; an empty history says how to add a Directory.
- **The pixel font loads fast** ([#485](https://github.com/pixel-agents-hq/pixel-agents/pull/485)) — 71 KB instead of 1 MB, kept by the browser, and text no longer flashes in the system font.
- **Furniture authors**: seats pair only with furniture that declares `agentUse: "workstation"`, no longer with anything in `electronics`. An external laptop or monitor with on/off art needs the block to pair again; [docs/external-assets.md](docs/external-assets.md) says what to add.
- **Outside clients**: `setHooksInfoShown` and `settingsLoaded.hooksInfoShown` are removed from the protocol ([#483](https://github.com/pixel-agents-hq/pixel-agents/pull/483)).

### Fixes

- **A `/resume` typed in a launched terminal is followed** ([#490](https://github.com/pixel-agents-hq/pixel-agents/pull/490)), in standalone too, and **a broken state file is never saved over**: the office starts empty and leaves the file for you to repair.
- **Agents' status is right more often** ([#490](https://github.com/pixel-agents-hq/pixel-agents/pull/490)): a compaction, a local command or a notice no longer marks an idle agent active, an Esc interrupt ends the turn, and an office reloaded during a question no longer shows a stale permission request.
- **Launching on Windows** ([#490](https://github.com/pixel-agents-hq/pixel-agents/pull/490)) — the launch command is looked up over `PATH` and `PATHEXT`, so `claude.exe` and npm's `claude.cmd` are found.
- **VS Code's terminal listeners** are registered once, instead of once more each time the panel is shown ([#490](https://github.com/pixel-agents-hq/pixel-agents/pull/490)).
- **External assets** ([#503](https://github.com/pixel-agents-hq/pixel-agents/pull/503)): a load never runs between a change's steps, and two loose pets with the same file name are both kept.

### Maintenance

- The layout and character models live in `core/`, shared by the office and the server ([#478](https://github.com/pixel-agents-hq/pixel-agents/pull/478)); the settings, label facts, Intro steps and launch rules each have one owner ([#504](https://github.com/pixel-agents-hq/pixel-agents/pull/504)).
- Every recursive delete in the tests goes through a guard, enforced by a lint rule, and `e2e/` is linted ([#490](https://github.com/pixel-agents-hq/pixel-agents/pull/490)).
- Server tests put a stub `claude` first on `PATH`, so no test can start the real CLI ([#474](https://github.com/pixel-agents-hq/pixel-agents/pull/474)).
- New ADRs: the MCP injected per launch (0003), the tutorial as a real agent (0004), the furniture contract (0005).

### Contributors

Thank you to the contributors who made this release possible:

- [@pablodelucca](https://github.com/pablodelucca) — The Pixel Office MCP, the tutorial, Worktrees, PC shells, the Intro's dialog box and sign-in, walls and selections, the Settings window, and the rest of the release

## v1.6.0

### Features

- **Characters** ([#449](https://github.com/pixel-agents-hq/pixel-agents/pull/449)) — Agents are now drawn from a cast you design. The new **Characters** view dresses each character from a wardrobe (body, hair, eyes, clothes, accessories), with colour pickers and colourways, a pixel editor for touch-ups, and custom items you save from it. It edits a draft with undo and redo and an explicit **Save**, and exports a character as a PNG or a config, or the whole roster as a zip. The cast lives in `~/.pixel-agents/characters.json`, shared by VS Code and the browser.
- **Launch as a character** ([#450](https://github.com/pixel-agents-hq/pixel-agents/pull/450)) — The arrow beside **+** opens the roster: pick a character, then a Directory, and the new agent wears it. A second copy of a character gets the next clothes colour. Each Directory can also list default characters for its launches, in priority or random order.
- **Recent conversations** ([#451](https://github.com/pixel-agents-hq/pixel-agents/pull/451)) — The standalone office lists each Directory's recent Claude Code conversations, titled the way Claude Code titles them, in a left sidebar (desktop) or a slide-in menu (phone). Click one to resume it with the character and seat it had. "Show 5 more" and a title search reach older ones.
- **Usage bars** ([#448](https://github.com/pixel-agents-hq/pixel-agents/pull/448)) — A weekly and a 5-hour bar in the office's corner show how much of your Claude Code plan is left, with reset times on hover. Turn them on in **Settings → Usage Bars**: after a confirmation, Pixel Agents wraps your Claude Code status line (your own keeps printing unchanged) to read the limits, and turning them off restores it byte for byte.
- **Context health bars** ([#448](https://github.com/pixel-agents-hq/pixel-agents/pull/448)) — Every agent's context shows as a health bar on its character and its card: full after a launch or `/clear`, draining as the context fills.
- **A livelier office** ([#452](https://github.com/pixel-agents-hq/pixel-agents/pull/452)) — Characters blink, and an idle agent back from a walk rests in its chair instead of typing at nothing. A loading screen shows a lamp-lit corner of the office while it loads.
- **Office radio** ([#452](https://github.com/pixel-agents-hq/pixel-agents/pull/452)) — Procedural 8-bit background music in the office's corner: moods, volume, and song codes (`TOWN-5-8F3A21C0`) that replay a tune anywhere. It never plays until you press play, and **Settings → Music Player** hides it.
- **Pixel UI** ([#447](https://github.com/pixel-agents-hq/pixel-agents/pull/447)) — Icons are 8×8 pixel art and numbers use a pixel font, crisp at any browser zoom. Desktop and phone show the same agent cards in one order: reorder them on one device and every open office follows.
- **Terminal** ([#445](https://github.com/pixel-agents-hq/pixel-agents/pull/445), [#447](https://github.com/pixel-agents-hq/pixel-agents/pull/447)) — A URL or path that Claude Code broke across rows opens and copies whole. On a phone: long-press the input area to paste, a Tab key, a forward-delete key, and an arrow-key trackpad on the key bar.

### Changes

- **Bundled character sprites are gone** ([#449](https://github.com/pixel-agents-hq/pixel-agents/pull/449)) — The six characters are now profiles you can edit. External `char_N.png` sheets from an asset directory still load after them.
- **Repeats change clothes, not hue** ([#449](https://github.com/pixel-agents-hq/pixel-agents/pull/449)) — When two agents wear the same character, the copy is told apart by its clothes colour instead of a hue shift over the whole sprite. A new agent picks among the characters with the fewest copies in the office.
- **One PC per seat** ([#447](https://github.com/pixel-agents-hq/pixel-agents/pull/447)) — Each seat pairs with the one computer facing it, and only that screen turns on while its agent types. Sub-agents stay by their lead's seat instead of trailing it around.
- **Settings in the sidebar** ([#451](https://github.com/pixel-agents-hq/pixel-agents/pull/451)) — Where the conversation sidebar exists (standalone), **Settings** sits at its foot instead of in the toolbar.
- **Usage Bars on Windows** ([#465](https://github.com/pixel-agents-hq/pixel-agents/pull/465)) — A custom status line is not wrapped on Windows yet (the wrapper would run it in `cmd.exe`); Usage Bars connect there only when you have no status line of your own.

### Fixes

- **Agents survive resume, restart and reconnect** ([#446](https://github.com/pixel-agents-hq/pixel-agents/pull/446)) — A resumed or restarted agent keeps only the background agents that are really still running; a background agent that pauses on its own background work is no longer treated as finished; one revived with SendMessage shows up again. A browser that reconnects (a phone waking up) resyncs the whole office, so finished sub-agents no longer linger and a stale browser can't reshuffle characters for everyone.
- **Reconnects keep what agents are doing** ([#465](https://github.com/pixel-agents-hq/pixel-agents/pull/465)) — A permission bubble and a turn in progress between two tools both survive a reload or reconnect.
- **Launches don't inherit the office's Claude Code session** ([#445](https://github.com/pixel-agents-hq/pixel-agents/pull/445)) — An agent launched from an office that itself runs inside Claude Code no longer picks up its session markers, which made it save no transcript.
- **Symlinked Directories** ([#446](https://github.com/pixel-agents-hq/pixel-agents/pull/446)) — Agents launched through a symlinked path are tracked, and found again after a restart.
- **Roster and cast edits from two offices** ([#465](https://github.com/pixel-agents-hq/pixel-agents/pull/465)) — A roster pick stays on its character when another office edits the cast, and a save that replaces every character renumbers agents, Directory defaults and conversation looks.
- **The radio never covers the toolbar** ([#465](https://github.com/pixel-agents-hq/pixel-agents/pull/465)) — In a narrow office it gives up its visualizer, then the tune's name, instead of sitting on the toolbar's buttons.
- Terminal links keep a trailing space a soft-wrapped row ends on, and a wrapped URL after an emoji or an accented letter ([#465](https://github.com/pixel-agents-hq/pixel-agents/pull/465)); a teammate sharing its lead's session no longer takes over the lead's conversation ([#465](https://github.com/pixel-agents-hq/pixel-agents/pull/465)); cast saves in VS Code reach browsers on its embedded server ([#465](https://github.com/pixel-agents-hq/pixel-agents/pull/465)).

### Maintenance

- `npm audit fix`, the unused root `@types/ws` dropped, and knip entries for the PTY host and the status line bridge ([#452](https://github.com/pixel-agents-hq/pixel-agents/pull/452)).
- `pixel-agents --pty-host` (development only) keeps agents' terminals in a separate process, so a server restart leaves them running ([#445](https://github.com/pixel-agents-hq/pixel-agents/pull/445)).

### Contributors

Thank you to the contributors who made this release possible:

- [@pablodelucca](https://github.com/pablodelucca) — Characters, roster launch, recent conversations, usage bars, the office radio, and the lifecycle fixes
- [@florintimbuc](https://github.com/florintimbuc) — Review of the whole release and its review fixes ([#465](https://github.com/pixel-agents-hq/pixel-agents/pull/465))

## v1.5.0

### Features

- **Embedded terminal in the browser** ([#347](https://github.com/pixel-agents-hq/pixel-agents/pull/347)) — `npx pixel-agents` is now a full surface: **+ Agent** launches Claude Code in a server-side terminal that streams into a drawer beside the office, so you can launch, watch, type into and close agents without VS Code. Terminals outlive the page, so a reload reattaches to the running session with its current screen. Pass `--no-terminal` to keep the office watch-only.
- **Mobile web app** ([#404](https://github.com/pixel-agents-hq/pixel-agents/pull/404)) — On a phone the standalone office becomes a home-screen web app: office and terminal as two pages you swipe between, a bar of agent cards, touch gestures on the office, touch scrolling and long-press selection in the terminal, and an accessory key bar above the keyboard (esc, shift+tab, paste, a trackpad key).
- **Agent cards in VS Code** ([#404](https://github.com/pixel-agents-hq/pixel-agents/pull/404)) — Every agent gets a mug shot and status dot along the office's right edge; clicking one raises its terminal and selects the character.
- **Directories** ([#405](https://github.com/pixel-agents-hq/pixel-agents/pull/405)) — **+ Agent** opens a drawer of Directories to launch into, on both hosts: your workspace folders (or the directory the CLI started in) plus your own, each with a name, a path and optionally the Areas its agents should sit in. Paths are suggested from your past Claude Code sessions. The host's own Directories are listed only when **Show Workspace Folders** (VS Code) or **Show Start Directory** (standalone) is on in Settings; both are off by default.
- **Layout editor upgrades** ([#426](https://github.com/pixel-agents-hq/pixel-agents/pull/426)) — Alt+drag drops a copy; desks carry the items standing on them when moved, rotated or copied; Erase removes furniture it passes over; each floor, wall or erase stroke is one undo step; the colour sliders gain an eyedropper, and selecting a placed item opens its colours directly.

### Changes

- **Skip permissions is a setting** ([#405](https://github.com/pixel-agents-hq/pixel-agents/pull/405)) — Launching with `--dangerously-skip-permissions` is no longer chosen per launch: a **Settings** toggle (off by default) applies it to every launch, including auto-spawned agents.
- **Standalone access token** ([#347](https://github.com/pixel-agents-hq/pixel-agents/pull/347)) — The standalone URL carries a `?token=` that is now kept across restarts in `~/.pixel-agents/standalone-token`, so bookmarks and home-screen apps keep working. Launching, terminals and hook installs need it; a browser without it can only watch. Treat the URL as a secret. `--rotate-token` replaces it, and `--allowed-host` admits a reverse proxy's hostname (such as Tailscale Serve).
- Agents restored from v1.4.x keep their labels and Area assignments.

### Maintenance

- `@vscode/test-electron` 3.1 so the VS Code e2e tests launch the renamed macOS binary ([#428](https://github.com/pixel-agents-hq/pixel-agents/pull/428)).

### Contributors

Thank you to the contributors who made this release possible:

- [@pablodelucca](https://github.com/pablodelucca) — Embedded terminal, mobile web app, agent cards, Directories, and layout editor upgrades

## v1.4.1

### Features

- **Render headless agents as ghosts** ([#369](https://github.com/pixel-agents-hq/pixel-agents/pull/369)) — Agents adopted from outside the office (`claude -p`, Watch All Sessions) have no terminal to focus; a new **Display Headless as Ghosts** setting renders them translucent so they read differently from clickable agents. Off by default.

### Fixes

- **Never overwrite user settings** ([#378](https://github.com/pixel-agents-hq/pixel-agents/pull/378)) — The hook installer now aborts instead of rewriting `~/.claude/settings.json` when the file is unparseable or holds shapes it did not author, takes a one-time backup before the first write, verifies every write, and serializes consent answers. Closes [#377](https://github.com/pixel-agents-hq/pixel-agents/issues/377).
- **Sync agent state on standalone webview connect** ([#371](https://github.com/pixel-agents-hq/pixel-agents/pull/371)) — A standalone browser client that connects while agents are mid-work now receives active tool statuses, waiting status, and team metadata instead of showing every agent as idle until its next update.
- **Consistent palette and hue for every client** ([#370](https://github.com/pixel-agents-hq/pixel-agents/pull/370)) — Character palette and hue shift are now assigned server-side at agent creation, so every connecting webview (including read-only viewers) sees the same colors instead of each connection rolling its own.

### Maintenance

- Dependency updates: Vitest 4, ESLint 10, and GitHub Actions bumps, with the accompanying test and lint fixes.

### Contributors

Thank you to the contributors who made this release possible:

- [@giawa](https://github.com/giawa) — Standalone connect state sync and server-side palette assignment
- [@pablodelucca](https://github.com/pablodelucca) — Merge-safe hook installer and headless-agent ghosts
- [@florintimbuc](https://github.com/florintimbuc) — Merge-safe hook installer review and fixes

## v1.4.0

### Features

- **Claude Code Agent Teams visualization** ([#218](https://github.com/pixel-agents-hq/pixel-agents/pull/218)) — Renders team leads and teammates as coordinated characters in both tmux and inline modes, with role labels, lead badges, token fuel gauges, tool activity, persistence, and coordinated cleanup. Builds on the early implementations in [#79](https://github.com/pixel-agents-hq/pixel-agents/pull/79) and [#177](https://github.com/pixel-agents-hq/pixel-agents/pull/177). Closes [#65](https://github.com/pixel-agents-hq/pixel-agents/issues/65).
- **Claude Code sub-agents and teammates compatible up to v2.1.220** ([#351](https://github.com/pixel-agents-hq/pixel-agents/pull/351)) — Supports the newer Claude harness, where every `Agent` spawn runs in the background against an implicit per-session team. Named spawns become seated teammate characters with their own hook routing; unnamed spawns stay Subtask sub-agents whose transcripts are watched for live tool activity. Resumed leads re-latch to their newest team instead of stranding departed teammates or showing a phantom lead, and teammates take the free seat closest to their lead.
- **Context gauge on every agent** ([#351](https://github.com/pixel-agents-hq/pixel-agents/pull/351)) — Shows each agent's context occupancy above its character, sized to the context window of the model that session actually runs.
- **Animated pets** ([#315](https://github.com/pixel-agents-hq/pixel-agents/pull/315)) — Adds Claudio and Gitcat to the layout editor, autonomous walking and idle animations, petting interactions, saved placement, and custom pets loaded from external asset directories. Reimplements and supersedes [#219](https://github.com/pixel-agents-hq/pixel-agents/pull/219) on the new architecture.
- **Carpets and workspace Areas** ([#316](https://github.com/pixel-agents-hq/pixel-agents/pull/316)) — Adds three auto-tiling carpet styles with WYSIWYG color controls, paint/erase/eyedropper tools, undo, and persistence. Named Areas can be painted onto the office, mapped to workspace folders, and used to seat agents in the right part of the layout. Integrates the original carpet work from [#213](https://github.com/pixel-agents-hq/pixel-agents/pull/213) and Areas work from [#259](https://github.com/pixel-agents-hq/pixel-agents/pull/259).
- **Optional startup automation** ([#221](https://github.com/pixel-agents-hq/pixel-agents/pull/221)) — Adds `pixel-agents.autoShowPanel` and `pixel-agents.autoSpawnAgent` settings to open the panel and launch an agent automatically when VS Code starts. Both remain off by default.

### Standalone and Architecture

- **Layered architecture and provider-ready core** ([#236](https://github.com/pixel-agents-hq/pixel-agents/pull/236), [#238](https://github.com/pixel-agents-hq/pixel-agents/pull/238), [#273](https://github.com/pixel-agents-hq/pixel-agents/pull/273), merged through [#275](https://github.com/pixel-agents-hq/pixel-agents/pull/275)) — Separates shared contracts, the runtime server, the VS Code adapter, and the webview; centralizes lifecycle state in `AgentRuntime` and `AgentStateStore`; and removes runtime VS Code dependencies from the server. Provider, adapter, transport, and state interfaces now give future clients and agent providers stable integration points.
- **Standalone browser app and npm package** ([#273](https://github.com/pixel-agents-hq/pixel-agents/pull/273), [#344](https://github.com/pixel-agents-hq/pixel-agents/pull/344)) — `npx pixel-agents` starts a local Fastify server and browser office with WebSocket state delivery. The standalone UI now covers the core VS Code experience, including settings, diagnostics, asset reloads, layout import/export, Areas, carpets, and pets, while user state is centralized under `~/.pixel-agents/`. Closes [#120](https://github.com/pixel-agents-hq/pixel-agents/issues/120).
- **Multi-server hook discovery and fan-out** ([#344](https://github.com/pixel-agents-hq/pixel-agents/pull/344)) — Lets the VS Code extension and one or more standalone servers run together. Each server registers independently, Claude hook events fan out to every live server, and each surface adopts only the sessions in its configured scope.
- **Published WebSocket protocol contract** ([#273](https://github.com/pixel-agents-hq/pixel-agents/pull/273)) — Makes `core/asyncapi.yaml` the authoritative AsyncAPI contract and generates the shared TypeScript message bindings with CI drift detection.

### Fixes

- **Agent and teammate lifecycle reliability** ([#287](https://github.com/pixel-agents-hq/pixel-agents/pull/287), [#344](https://github.com/pixel-agents-hq/pixel-agents/pull/344)) — Fixes idle/done state regressions, aligns teammate lifecycle behavior, and preserves agent tracking when terminals move between VS Code locations.
- **Standalone server and development reliability** ([#316](https://github.com/pixel-agents-hq/pixel-agents/pull/316), [#344](https://github.com/pixel-agents-hq/pixel-agents/pull/344)) — Honors an explicit `--port`, restores browser-mock hot reload, adds connection-state feedback, and fixes Windows e2e startup behavior.
- **Areas editor and seating polish** ([#316](https://github.com/pixel-agents-hq/pixel-agents/pull/316)) — Correctly seats agents from custom-named workspace folders, fits four Area cards per row, and prevents the folder picker from being clipped.
- **File watching and session adoption** ([#352](https://github.com/pixel-agents-hq/pixel-agents/pull/352)) — Fixes duplicate agent adoption on Windows, where case-sensitive path comparison let the same session be adopted twice, and closes a `/clear` race in which the external scanner could adopt a replacement transcript before `SessionStart` reassigned it.
- **Hook install failures and restored-agent rendering** ([#351](https://github.com/pixel-agents-hq/pixel-agents/pull/351)) — Hook installation now reports failure instead of logging false success, and restored agents render regardless of the order in which `layoutLoaded` and `existingAgents` arrive. Closes [#333](https://github.com/pixel-agents-hq/pixel-agents/issues/333), [#334](https://github.com/pixel-agents-hq/pixel-agents/issues/334).
- **Standalone rendering of already-running agents** ([#349](https://github.com/pixel-agents-hq/pixel-agents/pull/349)) — Sends `layoutLoaded` after `existingAgents` on `webviewReady`, so a standalone client that connects once agents already exist renders their characters instead of an empty office.
- **Workspace transcript discovery with hooks enabled** ([#330](https://github.com/pixel-agents-hq/pixel-agents/pull/330)) — Keeps workspace JSONL discovery active when hooks are installed, so sessions are still found by file path rather than relying on hook delivery alone.
- **Cross-platform build and server tests** ([#289](https://github.com/pixel-agents-hq/pixel-agents/pull/289)) — Fixes `npm run build` failing outright on Windows for paths containing spaces, and server tests that bypassed temp-home isolation and wrote to the real `~/.pixel-agents`.

### Testing and Release Infrastructure

- **Comprehensive Playwright e2e suite** ([#287](https://github.com/pixel-agents-hq/pixel-agents/pull/287), [#344](https://github.com/pixel-agents-hq/pixel-agents/pull/344)) — Expands coverage across VS Code and standalone, hooks-on and hooks-off lifecycles, Agent Teams, pets, carpets, Areas, and multi-server behavior. Adds a deterministic mock Claude process, narrated run videos, an in-repo coverage inventory, and combined Allure reporting.
- **Verified npm publishing pipeline** ([#344](https://github.com/pixel-agents-hq/pixel-agents/pull/344)) — Adds package-contract tests, installed-tarball smoke verification, release tag/version checks, and provenance-ready npm publishing for the standalone package.
- **CI gating and platform coverage** ([#352](https://github.com/pixel-agents-hq/pixel-agents/pull/352)) — Adds a single aggregate `Required Checks` job so branch protection can gate on one stable check instead of every shard name, and unblocks the e2e suite on macOS Tahoe by making video recording optional.

### Maintenance

- **Move project links to `pixel-agents-hq`** ([#274](https://github.com/pixel-agents-hq/pixel-agents/pull/274)) — Updates repository, issue, and community links after the GitHub organization migration.
- Dependency and release-action updates ([#224](https://github.com/pixel-agents-hq/pixel-agents/pull/224), [#225](https://github.com/pixel-agents-hq/pixel-agents/pull/225), [#226](https://github.com/pixel-agents-hq/pixel-agents/pull/226), [#227](https://github.com/pixel-agents-hq/pixel-agents/pull/227))

### Contributors

Thank you to the contributors who made this release possible:

- [@itsManeka](https://github.com/itsManeka) — Animated pet system, bundled pet sprites, and pet interactions
- [@NNTin](https://github.com/NNTin) — Carpet system and foundational Playwright e2e infrastructure
- [@balgaly](https://github.com/balgaly) — Automatic panel display and agent startup settings
- [@elietwd](https://github.com/elietwd) — Cross-platform Windows build script and server test isolation
- [@snvtac](https://github.com/snvtac) — Workspace JSONL discovery with hooks enabled
- [@bezzborodth-tech](https://github.com/bezzborodth-tech) — Standalone rendering fix for agents that already exist on connect
- [@srasantos](https://github.com/srasantos) — Reported the hook-install and restored-agent rendering bugs
- [@ErickGross-19](https://github.com/ErickGross-19), [@ZenidX](https://github.com/ZenidX) — Early Agent Teams implementations that informed the shipped design
- [@pablodelucca](https://github.com/pablodelucca) — Claude 2.1.220 sub-agent and teammate support, context gauge, Workspace Areas, layout-editor polish, and watchable narrated e2e review
- [@modtanoii](https://github.com/modtanoii) — Architecture refactor collaboration, server and WebSocket design, and extensibility hardening
- [@florintimbuc](https://github.com/florintimbuc) — Architecture refactor, Agent Teams integration, standalone and npm package, multi-server support, file-watcher and CI hardening, e2e expansion, and release coordination

### Community acknowledgements

#### Architecture and standalone direction

Earlier standalone implementations from [@rollecode](https://github.com/rollecode) ([#156](https://github.com/pixel-agents-hq/pixel-agents/pull/156)), [@MikaelDDavidd](https://github.com/MikaelDDavidd) ([#166](https://github.com/pixel-agents-hq/pixel-agents/pull/166)), and [@TimpiaAI](https://github.com/TimpiaAI) ([#63](https://github.com/pixel-agents-hq/pixel-agents/pull/63)) demonstrated community demand and validated the browser SPA, WebSocket, and server discovery direction. These PRs were closed as superseded, with many thanks to their authors.

#### Independent fixes

Several community PRs independently diagnosed or fixed issues resolved in v1.4.0. Some overlapped with the final implementation, but each helped validate and strengthen the release:

- **Standalone hook path:** [@sakuramoon44](https://github.com/sakuramoon44) ([#283](https://github.com/pixel-agents-hq/pixel-agents/pull/283)), [@joemanat1997](https://github.com/joemanat1997) ([#292](https://github.com/pixel-agents-hq/pixel-agents/pull/292)), [@Ralphive](https://github.com/Ralphive) ([#295](https://github.com/pixel-agents-hq/pixel-agents/pull/295)), [@AxlLinares](https://github.com/AxlLinares) ([#306](https://github.com/pixel-agents-hq/pixel-agents/pull/306)), [@mariopablobarron](https://github.com/mariopablobarron) ([#325](https://github.com/pixel-agents-hq/pixel-agents/pull/325)), and [@NatVich](https://github.com/NatVich) ([#326](https://github.com/pixel-agents-hq/pixel-agents/pull/326)).
- **Windows message generation:** [@sakuramoon44](https://github.com/sakuramoon44) ([#280](https://github.com/pixel-agents-hq/pixel-agents/pull/280)) and [@joemanat1997](https://github.com/joemanat1997) ([#291](https://github.com/pixel-agents-hq/pixel-agents/pull/291)).
- **Standalone agent rendering:** shipped through [@bezzborodth-tech](https://github.com/bezzborodth-tech) ([#349](https://github.com/pixel-agents-hq/pixel-agents/pull/349)), with independent fixes and tests from [@miguemlima-creator](https://github.com/miguemlima-creator) ([#324](https://github.com/pixel-agents-hq/pixel-agents/pull/324)), [@Ralphive](https://github.com/Ralphive) ([#297](https://github.com/pixel-agents-hq/pixel-agents/pull/297)), [@meganechan](https://github.com/meganechan) ([#299](https://github.com/pixel-agents-hq/pixel-agents/pull/299)), [@SichAlexander](https://github.com/SichAlexander) ([#336](https://github.com/pixel-agents-hq/pixel-agents/pull/336)), and [@yshyuk](https://github.com/yshyuk) ([#338](https://github.com/pixel-agents-hq/pixel-agents/pull/338)).
- **Windows test isolation:** [@sakuramoon44](https://github.com/sakuramoon44) ([#281](https://github.com/pixel-agents-hq/pixel-agents/pull/281)), consolidated by [@elietwd](https://github.com/elietwd) ([#289](https://github.com/pixel-agents-hq/pixel-agents/pull/289)).
- **Dependency audit cleanup:** [@Suoriks](https://github.com/Suoriks) ([#345](https://github.com/pixel-agents-hq/pixel-agents/pull/345)).

Special thanks to [@sakuramoon44](https://github.com/sakuramoon44), [@Ralphive](https://github.com/Ralphive), and [@joemanat1997](https://github.com/joemanat1997) for contributing multiple fixes during this release cycle.

## v1.3.0

### Features

- **Hooks-first session management with dual-mode architecture** ([#214](https://github.com/pablodelucca/pixel-agents/pull/214)) — Splits agent detection into a preferred hooks path and a heuristic fallback. When Claude Code hooks are available, session lifecycle, tool activity, permissions, and sub-agent events are reported instantly via a local HTTP server; when unavailable, the extension transparently falls back to JSONL polling. Builds on [#187](https://github.com/pablodelucca/pixel-agents/pull/187). Closes [#188](https://github.com/pablodelucca/pixel-agents/issues/188), [#201](https://github.com/pablodelucca/pixel-agents/issues/201).
- **Claude Code hooks for instant agent status detection** ([#187](https://github.com/pablodelucca/pixel-agents/pull/187)) — Adds a standalone HTTP server and hook installer that routes 11 Claude Code hook events (SessionStart, Stop, PreToolUse, PostToolUse, SubagentStart, Notification, and others) to the webview for sub-second status updates, replacing filesystem polling when hooks are installed.
- **External session support and Agent tool recognition** ([#115](https://github.com/pablodelucca/pixel-agents/pull/115)) — Detects Claude sessions launched outside the extension (external CLIs, other editors) and recognizes the renamed `Agent` sub-agent tool so sub-agent characters spawn correctly with current Claude Code versions. Closes [#184](https://github.com/pablodelucca/pixel-agents/issues/184), [#74](https://github.com/pablodelucca/pixel-agents/issues/74), [#9](https://github.com/pablodelucca/pixel-agents/issues/9), [#8](https://github.com/pablodelucca/pixel-agents/issues/8), [#1](https://github.com/pablodelucca/pixel-agents/issues/1). Supersedes [#2](https://github.com/pablodelucca/pixel-agents/pull/2), [#77](https://github.com/pablodelucca/pixel-agents/pull/77), [#101](https://github.com/pablodelucca/pixel-agents/pull/101), [#141](https://github.com/pablodelucca/pixel-agents/pull/141).
- **Multi-root workspace agent detection** ([#102](https://github.com/pablodelucca/pixel-agents/pull/102)) — Scans all workspace folders in multi-root workspaces instead of only the first, so agents launched in any folder are discovered and adopted. Closes [#30](https://github.com/pablodelucca/pixel-agents/issues/30). Supersedes [#103](https://github.com/pablodelucca/pixel-agents/pull/103), [#157](https://github.com/pablodelucca/pixel-agents/pull/157).
- **Load custom characters from external asset directories** ([#208](https://github.com/pablodelucca/pixel-agents/pull/208)) — Users can drop custom character PNGs into an external asset directory and have them loaded alongside the built-in palettes, enabling community-contributed character skins without forking the extension.
- **Tailwind CSS v4 migration for the webview UI** ([#204](https://github.com/pablodelucca/pixel-agents/pull/204)) — Modernizes the webview styling stack to Tailwind v4, simplifying theming, reducing custom CSS, and improving build times.

### Fixes

- **Prevent duplicate restores, fix tool status reconnect, and improve agent tool detection** ([#197](https://github.com/pablodelucca/pixel-agents/pull/197)) — Stops agents being restored twice on reload, restores tool status correctly after a reconnect, and tightens the tool-name detection heuristics so active tool animations match the running tool.

### Maintenance

- **Add `shared/` to lint, format, and lint-staged** ([#212](https://github.com/pablodelucca/pixel-agents/pull/212)) — Brings the shared package under the project's lint, format, and pre-commit pipeline so cross-package code stays consistent.
- Dependabot dev-dependency group bumps ([#209](https://github.com/pablodelucca/pixel-agents/pull/209), [#210](https://github.com/pablodelucca/pixel-agents/pull/210))

### Contributors

Thank you to the contributors who made this release possible:

- [@drewf](https://github.com/drewf) — External session support and Agent tool recognition
- [@Commandershadow9](https://github.com/Commandershadow9) — Multi-root workspace agent detection
- [@mitre88](https://github.com/mitre88), [@noam971](https://github.com/noam971) — Duplicate restore, tool status reconnect, and tool detection fixes
- [@itsManeka](https://github.com/itsManeka) — Custom characters from external asset directories
- [@pablodelucca](https://github.com/pablodelucca), [@NNTin](https://github.com/NNTin) — Claude Code hooks integration, Tailwind v4 migration
- [@florintimbuc](https://github.com/florintimbuc) — Hooks-first dual-mode architecture, review coordination

## v1.2.0

### Features

- **External asset packs** ([#169](https://github.com/pablodelucca/pixel-agents/pull/169)) — Load furniture assets from user-defined directories outside the extension, enabling third-party asset packs alongside built-in furniture. Add/remove directories via Settings modal with live palette refresh.
- **Bypass permissions mode** ([#170](https://github.com/pablodelucca/pixel-agents/pull/170)) — Right-click the "+ Agent" button to launch with `--dangerously-skip-permissions`, skipping all tool-call approval prompts.
- **Improved seating, sub-agent spawning, and background agents** ([#180](https://github.com/pablodelucca/pixel-agents/pull/180)) — Agents prefer seats facing electronics (PCs, monitors). Sub-agents spawn on the closest walkable tile to their parent instead of claiming seats. Background agents stay alive until their queue-operation completes.
- **Agent connection diagnostics and JSONL parser resilience** ([#183](https://github.com/pablodelucca/pixel-agents/pull/183)) — Debug View shows agent connection state with diagnostic info. JSONL parser handles malformed/partial records gracefully. Simplified file watching to single poll for reliability.
- **Browser preview mode** ([#143](https://github.com/pablodelucca/pixel-agents/pull/143)) — Preview the Pixel Agents webview in a browser for development and review.
- **Always show overlay setting** — Option to keep agent overlay labels visible at all times, with reduced opacity for non-focused agents.

### Fixes

- **Agents not appearing on Linux Mint and macOS without a folder open** ([#70](https://github.com/pablodelucca/pixel-agents/pull/70)) — Falls back to `os.homedir()` when no workspace folder is open, matching Claude Code's own behavior.

### Testing

- **Playwright e2e tests** ([#161](https://github.com/pablodelucca/pixel-agents/pull/161)) — End-to-end test infrastructure using Playwright's Electron API with a mock Claude CLI, validating agent spawn flow in a real VS Code instance.

### Maintenance

- Add feature request template and update community docs ([#164](https://github.com/pablodelucca/pixel-agents/pull/164))
- Bump Vite 8.0, ESLint 10, and various dependency updates
- CI improvements: skip PR title check for Dependabot, restrict badge updates to main repo ([#181](https://github.com/pablodelucca/pixel-agents/pull/181))

### Contributors

Thank you to the contributors who made this release possible:

- [@marctebo](https://github.com/marctebo) — External asset packs support
- [@dankadr](https://github.com/dankadr) — Bypass permissions mode
- [@d4rkd0s](https://github.com/d4rkd0s) — Linux/macOS fix for no-folder workspaces
- [@daniel-dallimore](https://github.com/daniel-dallimore) — Always show overlay setting
- [@NNTin](https://github.com/NNTin) — Playwright e2e tests, browser preview mode
- [@florintimbuc](https://github.com/florintimbuc) — Agent diagnostics, JSONL resilience, CI improvements, code review

## v1.1.1

### Fixes

- **Fix Open VSX publishing** — Created namespace on Open VSX and added `skipDuplicate` to publish workflow for idempotent releases.

## v1.1.0

### Features

- **Migrate to open-source assets with modular manifest-based loading** ([#117](https://github.com/pablodelucca/pixel-agents/pull/117)) — Replaces bundled proprietary tileset with open-source assets loaded via a manifest system, enabling community contributions and modding.
- **Recognize 'Agent' tool name for sub-agent visualization** ([#76](https://github.com/pablodelucca/pixel-agents/pull/76)) — Claude Code renamed the sub-agent tool from 'Task' to 'Agent'; sub-agent characters now spawn correctly with current Claude Code versions.
- **Dual-publish workflow for VS Code Marketplace + Open VSX** ([#44](https://github.com/pablodelucca/pixel-agents/pull/44)) — Automates extension releases to both VS Code Marketplace and Open VSX via GitHub Actions.

### Maintenance

- **Add linting, formatting, and repo infrastructure** ([#82](https://github.com/pablodelucca/pixel-agents/pull/82)) — ESLint, Prettier, Husky pre-commit hooks, and lint-staged for consistent code quality.
- **Add CI workflow, Dependabot, and ESLint contributor rules** ([#116](https://github.com/pablodelucca/pixel-agents/pull/116)) — Continuous integration, automated dependency updates, and shared linting configuration.
- **Lower VS Code engine requirement to ^1.105.0** — Broadens compatibility with older VS Code versions and forks (Cursor, Antigravity, Windsurf, VSCodium, Kiro, TRAE, Positron, etc.).

### Contributors

Thank you to the contributors who made this release possible:

- [@drewf](https://github.com/drewf) — Agent tool recognition for sub-agent visualization
- [@Matthew-Smith](https://github.com/Matthew-Smith) — Open VSX publishing workflow
- [@florintimbuc](https://github.com/florintimbuc) — Project coordination, CI workflow, Dependabot, linting infrastructure, publish workflow hardening, code review

## v1.0.2

### Bug Fixes

- **macOS path sanitization and file watching reliability** ([#45](https://github.com/pablodelucca/pixel-agents/pull/45)) — Comprehensive path sanitization for workspace paths with underscores, Unicode/CJK chars, dots, spaces, and special characters. Added `fs.watchFile()` as reliable secondary watcher on macOS. Fixes [#32](https://github.com/pablodelucca/pixel-agents/issues/32), [#39](https://github.com/pablodelucca/pixel-agents/issues/39), [#40](https://github.com/pablodelucca/pixel-agents/issues/40).

### Features

- **Workspace folder picker for multi-root workspaces** ([#12](https://github.com/pablodelucca/pixel-agents/pull/12)) — Clicking "+ Agent" in a multi-root workspace now shows a picker to choose which folder to open Claude Code in.

### Maintenance

- **Lower VS Code engine requirement to ^1.107.0** ([#13](https://github.com/pablodelucca/pixel-agents/pull/13)) — Broadens compatibility with older VS Code versions and forks (Cursor, etc.) without code changes.

### Contributors

Thank you to the contributors who made this release possible:

- [@johnnnzhub](https://github.com/johnnnzhub) — macOS path sanitization and file watching fixes
- [@pghoya2956](https://github.com/pghoya2956) — multi-root workspace folder picker, VS Code engine compatibility

## v1.0.1

Initial public release.
