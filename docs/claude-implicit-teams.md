# Claude implicit in-process teams (2.1.33x)

The CEO verified the structural evidence described here. Tests use synthetic
identifiers, prompts and content in `server/__tests__/fixtures/claudeImplicitTeam.ts`.
No production transcript, prompt, response, credential or configuration was copied.

## Observed format and historical formats

The observed team uses a `session-<8hex>` name, a UUID `leadSessionId` matching
the director's JSONL, and a `leadAgentId` of `team-lead@<team>`. The registry's
specialists have `agentType: general-purpose` and `backendType: in-process`;
their sidecars instead use the role name as agentType and general-purpose as
spawnedAgentType. `isActive` is absent.
Agent calls contain name, description, prompt and subagent_type. The background
flag is absent in one observation and the string `"true"` in another.

Each successful tool_result is a list of text blocks, correlated to its Agent call by tool_use_id. It
contains an individual `agent_id: a<name>-<suffix>`, not `agentId:`, the async launch
prefix, a team name, or the legacy `agent_id: name@team`. A corresponding
`agent-<individual-id>.jsonl` and `.meta.json` live under the director's own
session/subagents directory. The sidecar includes name, teamName, agentType,
isBuiltIn, description, spawnDepth, requestShape, requestNonInteractive, model,
pickedEffortModel, taskKind, color, planModeRequired, spawnedAgentType and
permissionMode. It has no toolUseId.

Historical Task/agent_progress, boolean-background/tmux, tagged independent
sessions, legacy name@team results, and teamless async launches retain their own
paths. Historical claims about opaque harness ids do not authorize bypassing the
verified UUID identity checks for the new format.

## Identity and generations

Individual task ids are correlation evidence, never proof of a team. Admission
requires all of:

1. A named Agent call with unspecified/background execution and a successful
   result correlated by tool_use_id.
2. Exactly one individual agent id in that result and its exact transcript path
   under the director's session directory.
3. A readable sidecar whose name matches the call and whose teamName selects the
   registry. If a sidecar also supplies toolUseId it must agree.
4. A registry whose name, leadSessionId and leadAgentId match the director and
   team-lead@team; unique member names, exact name@team agentIds, in-process
   backends and matching sidecar spawnedAgentType/member agentType. Missing
   spawnedAgentType rejects new-format admission. Missing isActive means active; non-boolean
   states or inconsistent identities invalidate the registry.

Only the most recent confirmed-team result batch can establish the current
generation; confirmed ordinary work does not compete with team evidence. Unresolved latest evidence waits for another scan, retaining the
previous cast. Different teams in an indistinguishable latest batch are ambiguous;
no generation is selected by directory order, timestamps or oldest/newest files.
Within a proven team, a later correlated launch can replace an earlier transcript
for the same role. A resume with no new team evidence retains the existing team.

The existing discovery/adoption and shared team-switch latch handle both initial
admission and generation changes. Switching removes the previous team's cast,
keeps the director's session route and persists the new team. Shared-session
members never register/unregister the director's session. Registry-backed shared
sessions override the historical boolean-flag tmux heuristic; the legacy tmux
predicate itself is unchanged.

## Incremental recovery and read failures

The activity parser already reads incrementally, but restoration intentionally
starts that parser at EOF. Replaying all historical activity to recover membership
would trigger stale lifecycle/UI effects. The provider therefore keeps a separate
bounded _evidence index_, consumed by the existing discovery method, not another
character discovery/adoption system. It stores only call/name/execution/task
identity and result order. Completed prompt/response bodies are not retained;
incomplete JSONL bytes are temporarily buffered within the stated line limit.

A query reads at most 1 MiB of new data per full transcript per discovery pass,
within an 8 MiB global new-data budget. Further
passes finish large initial recoveries. Unchanged files require no content read.
Append reads verify a small previous boundary and keep incomplete UTF-8/JSONL
records for the next append. Truncation, inode replacement and same-size rewrites
invalidate the index. Boundary mismatches also invalidate an apparent append.
Read errors discard cached proof and retry from the beginning. Incomplete or
skipped records cannot authorize ambiguous new membership; complete independent
call/result pairs after the last skipped-record barrier can recover. Removing an agent forgets
its index; stopping the runtime clears the provider's recovery state.

Each discovery pass shares one config/sidecar/transcript snapshot: the same config
is read once even for three specialists and multiple discovery queries. These
snapshots end after the pass; transient failures are never permanently cached.
The membership API distinguishes ready, confirmed missing, invalid/partial and
unavailable registries. Only ready membership or confirmed absence can remove a
current character. Missing registries require two consecutive membership passes;
a readable, invalid, or unavailable result interrupts that absence confirmation. Registry identity errors do not silently become empty teams.

## Lifecycle and flags

A persistent member survives TaskCompleted, SubagentStop, turn end and inactivity.
Those signals change activity, not membership. Departure requires a validated
member removal/inactivation, confirmed missing registry, applicable session end,
or a verified generation switch. A later active registry can reactivate a member.
A teamless background spawn retains its separate completion-notice lifecycle.

Execution and membership are distinct. Boolean/string true mean background;
boolean/string false mean foreground; absence is unspecified; other values are
invalid for admission. String false is a defensive test, not an observed format.
Named unspecified/background calls are pending teammate candidates in both hooks
and JSONL, so SubagentStart does not emit a temporary extra Subtask. Foreground
and ordinary unnamed work retain their ordinary subagent behavior.

## Limits

Automated validation uses synthetic fixtures and does not inspect real Claude files.
The separately reported real validation is recorded below. An adversarial
in-place rewrite preserving both the checked boundary and normal append metadata
cannot be distinguished from an append without rereading the file; Claude
transcripts are append-only under normal operation. Corrupt records establish a barrier and require independent, complete later
call/result evidence before they can establish new membership. No
age-based or name-only fallback is provided for missing correlation evidence.

## V3 corrections and operational limits

The refined CEO observations supersede the earlier sidecar assumptions. In the
observed sidecar, `agentType` is the specialist name, `spawnedAgentType` is
`general-purpose`, `taskKind` is `in_process_teammate`, `requestShape` is
`background`, `spawnDepth` is zero and `isBuiltIn` is false. The director registry
entry has `agentType: team-lead`; specialist registry entries have
`agentType: general-purpose`. Successful results are lists of text blocks with one
`agent_id: <taskId>` line, after an introductory line and followed by a newline.
Synthetic task ids follow the observed `a<role>-<16 lowercase hex>` shape; admission
does not restrict all supported ids to that shape.

Admission compares `spawnedAgentType` with the registry member's `agentType`, not
with the sidecar role label. The spawned type is mandatory for team-tagged
sidecars. Present taskKind/spawnDepth must identify an in-process teammate at
zero depth. A sidecar agentType matching neither the role nor the registered type
produces a bounded warning but is not, alone, grounds for rejection. Custom
subagent_type behavior is not inferred from these observations.

Candidates are explicitly confirmed-team, confirmed-non-team, pending or invalid.
Only a readable, identity-consistent sidecar without teamName can positively
identify ordinary work. Name/type/ownership contradictions are invalid evidence,
not ordinary work. A verified registry departure rejects that role without
blocking independently proven peers of the same generation. It cannot itself
establish a generation. More recent unresolved or invalid evidence for a role
prevents readopting its older transcript, including after a cold restore.

Removal uses an ownership-aware compatibility validator, separate from admission.
It accepts historical member schemas and tmux/independent run styles, rejects
contradictory modern director identities, and groups by director as well as team.
Missing, invalid and unavailable reads are distinct. Disappearance requires two
membership passes, not two directors queried within one pass. Registry departures
can reactivate; other dismissals retain the dismissal tracker's protection.

Full and header-only indexes have separate cursors, decoders and identity maps.
Recovery allows 1 MiB of new data per file per pass, sharing an 8 MiB global budget.
Header queries use at most 16 KiB and cache definitive headers by file identity,
size and timestamps. Unchanged historical headers require a stat, not repeated
content reads or opens. A 20 MiB synthetic history with trailing launches recovers
within 22 passes; 100 MiB needs approximately 101 uncontended one-second passes,
plus scheduling and competing-session delay. This is a bounded recovery budget,
not a real-time startup guarantee. Small anchor reads are additional bounded I/O.

Concurrent append preserves progress provisionally and returns pending. A later
query must verify the previous read boundary before using that evidence. Truncate,
inode replacement, incompatible modification and insufficient continuity still
invalidate recovery. Independent LRUs cap retained indexes at 512 full and 512 tags-only files (1,024 total); header traffic cannot evict full recovery cursors. Full cursors are queried for tracked directors, not historical header-only sessions. Eviction within the full budget
requires recovery before returning membership proof and does not prune identity
conflict checks within a retained full index.

Incomplete lines retain at most 1 MiB in at most sixteen 64 KiB buffer pages,
joined once at a complete record. Tiny appends do not accumulate unlimited string
objects. Oversized lines stream through a bounded structural JSON recognizer until the next newline. Only a complete valid object with no decoded team keys or tool-block type values preserves existing evidence. All other oversized/corrupt records warn once per reason and create an identity barrier: pre-gap call/result pairs cannot authorize new membership. Complete independent pairs after the barrier can
recover. Parsed identity conflicts remain invalid for the file epoch, including
both directions of tool_use_id/taskId correlation. Existing characters are not
removed because recovery is pending or unavailable.

Diagnostics accept a fixed reason vocabulary and optional validated team names;
no prompt, response, result body, exception text or credential is logged. A
128-key lifetime cap bounds deduplication and output; new warnings are suppressed
after the cap until runtime reset. This trades some diagnostic detail for bounded
memory/output. Admission errors and unexpected role labels are deduplicated across
specialists and scans.

Residual risks: identity maps within one live full index retain conflict evidence
and can grow with the number of Agent calls; pruning them without weakening
uniqueness guarantees is deferred (B1). Admission still validates recorded launch
sidecars per pass, so metadata work can grow with launch history; a persistent
metadata cache with additional invalidation policy is deferred (B2). A crash/resume without new launches can
recover the previous generation if its registry still exists; there is no new
launch evidence with which to distinguish a replacement (B4). Deliberate in-place
rewrites preserving checked boundaries remain indistinguishable from normal
append without rereading. Optional C improvements and S4/S5/S6 general work are
not included. Standalone E2E uses a separate Playwright config without VS Code
setup, isolated fixture HOME/USERPROFILE and registries, synthetic content and
OS-allocated loopback ports; it never invokes the active installation.

Historical opaque registry ids do not receive a general identity exemption. When
a full historical registry uses an opaque harness id, removal may use an explicit
legacy name@team result or director transcript tags from that same session as
ownership proof. A differing historical UUID additionally requires the team name to equal `session-` plus that registry UUID's first eight characters. Contradictory UUIDs without both this convention and own-director legacy proof are rejected. This removal-only exception never authorizes new-format admission. Legacy inline sidecar adoption also requires
a readable, compatible registry with that member; a persisted teamName alone
cannot resurrect sidecars after registry deletion. Async launches without a
registry keep their separate live-tool-correlated path.

The standalone E2E command is:

```sh
PLAYWRIGHT_BROWSERS_PATH=/tmp/pixel-v3-browser-cache \
PIXEL_AGENTS_E2E_RUN_ID=claude-v3-isolated \
node node_modules/playwright/cli.js test \
  --config e2e/playwright.standalone.config.ts implicit-teams.spec.ts \
  --workers=1 --retries=0
```

An earlier attempt failed during browser setup because `libatk-1.0.so.0` was
absent; no application assertions ran in that attempt. That historical setup
failure is superseded by the completed automated E2E results reported below.

## V4 audit stabilization

Historical result recovery accepts exactly one complete `agent_id: name@team`
line, correlated to a successful named Agent call with matching name and
unspecified/background execution. Foreground, anonymous, name-mismatched,
inline quotations and Markdown-quoted lines are not launch proof. The live
parser applies the same call correlation; a registry-confirmed shared-session
modern team is not replaced through the legacy result latch. Legitimate
historical-to-historical transitions keep append ordering. An unmarked exact
legacy result line is indistinguishable from that historical wire format;
no additional undocumented success prefix is invented.

The full/header LRUs have independent 512-entry budgets. Thus 1,100 historical
header queries cannot reset a tracked director's full offset. An uncontended
3 MiB history with trailing launches recovers in at most
`ceil(fileSize / 1 MiB) + 1` queries. Full cursors still recovering are also protected from competing full queries; a saturated full cache defers new cursors until a completed one can be evicted. More than 512 simultaneously queried full histories can still require deferred recovery or eviction of completed cursors; protection is deliberately bounded.
Zero-byte scan budgets do not create or evict indexes.

Across both modes, at most 32 incomplete lines reserve 1 MiB each (32 MiB global
partial-page budget). A new line is deferred when all reservations are occupied;
existing reservations can finish, release their pages and allow deferred files to
retry. The per-read buffer (at most 1 MiB), parsed small record, decoder and
bounded structural-recognizer state are additional transient memory. Identity
maps retain the separately documented B1 limitation.

The oversized-line recognizer validates JSON containers, separators, string
escapes (including decoded Unicode keys), literals and finite-state numbers
across chunks. It retains only 65-character token prefixes and a stack of at most
128 containers; it never retains oversized text bodies. It conservatively marks
any decoded teamName/agentName key or tool_use/tool_result string value as
potentially identity-relevant, even outside the paths used by the evidence
parser. A valid object lacking those structures cannot contain a team tag or a
tool block understood by that parser. Deep/invalid/identity-bearing lines retain
the existing barrier; complete later independent launches can recover, while
bidirectional identity conflicts remain invalid for the file epoch. Harmless
large conversational records also resolve the negative header latch. Persisted
characters survive pending recovery and are reconciled without duplicates.

V4 standalone cases assert each visible role and distinct character id, exactly
one LEAD on the director, stable identities after reload, registry-driven specialist
removal, director hook routing, and reactivation without duplicate roles.
The standalone cases remove all specialists together; the single-member native
QA departure and rejoin were confirmed in the separate real validation. These
assertions were subsequently reported passing in an environment with the required
browser runtime libraries; the earlier missing-lib setup attempt itself was not a pass.

## V4 closure: real validation reported by the operator

This is the operator's completed manual validation, supplied for the final
closure review. It was not rerun or independently observed during this review;
no real session, credential, registry or transcript was opened or copied.
The environment used Claude Code 2.1.337, a Claude Pro subscription, in-process
Agent Teams, an independent experimental HOME and Pixel Agents V4 on port 3101.
No private laboratory paths or real transcript identifiers are recorded here.

- Four simultaneous visible characters: director ID 1, developer ID 2, QA ID 3
  and security ID 4, with one director and three correctly associated specialists.
- Individual transcripts, visual persistence and identifiers preserved after a
  browser reload; parallel and sequential task execution.
- Individual activity routing visually confirmed.
- Native QA departure reduced the cast from four to three, preserving director,
  developer and security identifiers.
- Native QA rejoin created ID 5 and a new transcript. The final cast had four
  unique identifiers, one director and seats 1, 2, 4 and 5.
- No duplicates or identity loss were observed in that run.

These observations validate the reported workflow; they do not establish support
for every Claude version, custom subagent type, arbitrary transcript rewrite or
unbounded recovery workload.

## V4 closure: previous automated validation

The operator separately reported these completed automated results before the
closure review; they are distinct from the manual observations above:

- 1,682 tests passed, zero failures and zero skipped.
- 2/2 implicit-team E2E cases passed.
- 51/51 standalone E2E cases passed, excluding the multi-server case requiring
  VS Code. That case remains pending; standalone results do not validate it.
- Compilation, TypeScript, lint, formatting and npm package verification passed.

The final closure review reruns the requested npm checks and reports their actual
results separately. It does not rerun the real experiment or claim a new E2E run.

Known operational limitations remain: B1 identity maps can grow with Agent calls
within a retained full index; B2 per-pass sidecar work grows with launch history;
B4 a crash/resume without new launches cannot distinguish a replacement from the
previous still-registered generation. Recovery budgets, cache saturation, absence
confirmation, conservative gap barriers, diagnostic suppression and undetectable
boundary-preserving rewrites remain as described above. These are retained V4
limits, not changes scheduled or implemented as part of this closure.
