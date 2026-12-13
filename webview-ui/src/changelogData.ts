interface ChangelogSection {
  title: string;
  items: string[];
}

interface ChangelogContributor {
  name: string;
  url: string;
  description: string;
}

interface ChangelogEntry {
  version: string;
  sections: ChangelogSection[];
  contributors: ChangelogContributor[];
}

/** Extract "major.minor" from a semver string (e.g. "1.1.1" → "1.1") */
export function toMajorMinor(version: string): string {
  const parts = version.split('.');
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : version;
}

export const CHANGELOG_REPO_URL = 'https://github.com/pixel-agents-hq/pixel-agents';

export const PROJECT_WEBSITE_URL = 'https://pixel-agents.com';

export { DISCORD_INVITE_URL } from '../../core/src/constants.js';

/** The project's author, named in About's own words rather than among its contributors. */
const AUTHOR = '@pablodelucca';
/** Listed first among About's contributors, in this order. */
const LEAD_CONTRIBUTORS: readonly string[] = ['@florintimbuc', '@NNTin'];

/**
 * People CHANGELOG.md credits whom the entries below do not list: the
 * releases before the in-app changelog began, a patch release, and the
 * acknowledgements of work that informed a release without shipping in it.
 * By the release that first credits them, each in the file's order
 * (aboutContributors.test.ts fails when the file names someone neither this
 * nor the entries do).
 */
const CHANGELOG_FILE_CREDITS: ReadonlyArray<{ version: string; names: readonly string[] }> = [
  { version: '1.0.2', names: ['@johnnnzhub', '@pghoya2956'] },
  { version: '1.1', names: ['@Matthew-Smith'] },
  {
    version: '1.4',
    names: [
      '@modtanoii',
      '@rollecode',
      '@MikaelDDavidd',
      '@TimpiaAI',
      '@sakuramoon44',
      '@joemanat1997',
      '@AxlLinares',
      '@mariopablobarron',
      '@NatVich',
      '@miguemlima-creator',
      '@meganechan',
      '@SichAlexander',
      '@yshyuk',
      '@Suoriks',
    ],
  },
  { version: '1.4.1', names: ['@giawa'] },
];

/** A version as numbers, for ordering ("1.4" before "1.4.1" before "1.5"). */
function versionParts(version: string): number[] {
  return version.split('.').map(Number);
}

function olderFirst(a: string, b: string): number {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * About's contributors: everyone the changelogs credit (the entries below and
 * `CHANGELOG_FILE_CREDITS`), once each, the author left out. The leads first,
 * then the rest by the release that first credits them, oldest first, in that
 * release's own order.
 */
export function creditedContributors(
  entries: ReadonlyArray<Pick<ChangelogEntry, 'version' | 'contributors'>> = changelogEntries,
  fileCredits: ReadonlyArray<{
    version: string;
    names: readonly string[];
  }> = CHANGELOG_FILE_CREDITS,
): Array<{ name: string; url: string }> {
  const releases = [
    ...entries.map((entry) => ({
      version: entry.version,
      names: entry.contributors.map((c) => c.name),
    })),
    ...fileCredits,
  ].sort((a, b) => olderFirst(a.version, b.version));
  const names = new Set<string>();
  for (const release of releases) {
    for (const name of release.names) if (name !== AUTHOR) names.add(name);
  }
  const leads = LEAD_CONTRIBUTORS.filter((name) => names.has(name));
  const rest = [...names].filter((name) => !leads.includes(name));
  // A handle is its profile: @name → github.com/name.
  return [...leads, ...rest].map((name) => ({
    name,
    url: `https://github.com/${name.slice(1)}`,
  }));
}

export const changelogEntries: ChangelogEntry[] = [
  {
    version: '1.7',
    sections: [
      {
        title: 'Features',
        items: [
          'Pixel Office MCP: agents you launch can see the office, rearrange it, launch helpers and message each other',
          'A hands-on tutorial: the greeter becomes a real agent and shows you around',
          'Worktrees: launch an agent into a branch of its own, tidied up when it leaves',
          'PCs open a shell on the host, and furniture can say how it reacts',
          'The Intro is a dialog box, and signs Claude Code in when it needs it',
          'Eight new wall sets, and select whole sections or several items at once',
          'Send files to a terminal by dropping, attaching or pasting them',
          'A Settings window: permission mode, chime volume, agent labels, MCP tool groups',
        ],
      },
      {
        title: 'Fixes',
        items: [
          'Agents follow a typed /resume, and a broken state file is never saved over',
          'An agent whose response broke off is told to continue',
        ],
      },
    ],
    contributors: [
      {
        name: '@pablodelucca',
        url: 'https://github.com/pablodelucca',
        description:
          'The Pixel Office MCP, the tutorial, Worktrees, PC shells, the Intro, walls and Settings',
      },
    ],
  },
  {
    version: '1.6',
    sections: [
      {
        title: 'Features',
        items: [
          'Characters: design your cast with a wardrobe, colours, a pixel editor and custom items',
          'Launch as a character from the roster, and give each Directory its default characters',
          'Recent conversations: resume past Claude Code sessions from the sidebar or the phone menu',
          'Usage bars for your Claude Code plan, and a context health bar on every agent',
          'Office radio: procedural 8-bit music with moods and shareable song codes',
          'A livelier office: characters blink and rest in their chairs, and a new loading screen',
          'Pixel icons and numbers, and one agent card order shared by every device',
        ],
      },
      {
        title: 'Fixes',
        items: [
          'Agents and their sub-agents stay correct across resume, restart and reconnect',
          'Links and paths wrapped across terminal rows open and copy whole',
        ],
      },
    ],
    contributors: [
      {
        name: '@pablodelucca',
        url: 'https://github.com/pablodelucca',
        description:
          'Characters, roster launch, recent conversations, usage bars, the office radio, and the lifecycle fixes',
      },
      {
        name: '@florintimbuc',
        url: 'https://github.com/florintimbuc',
        description: 'Review of the whole release and its review fixes',
      },
    ],
  },
  {
    version: '1.5',
    sections: [
      {
        title: 'Features',
        items: [
          'Embedded terminal in the browser: launch, watch and drive agents from npx pixel-agents',
          'Mobile web app: swipe between office and terminal, touch input, and a key bar above the keyboard',
          'Agent cards with mug shots and status, in VS Code and the browser',
          'Directories: launch agents into workspace folders or your own, with path suggestions and Areas',
          'Layout editor: Alt+drag copies, desks carry their items, stroke undo, and a colour eyedropper',
        ],
      },
      {
        title: 'Changes',
        items: [
          'Skip permissions is now a Settings toggle applied to every launch (off by default)',
          'Workspace folders and the standalone start directory are listed in the drawer only when turned on in Settings',
          'The standalone access token survives restarts; --rotate-token replaces it',
        ],
      },
    ],
    contributors: [
      {
        name: '@pablodelucca',
        url: 'https://github.com/pablodelucca',
        description:
          'Embedded terminal, mobile web app, agent cards, Directories, and layout editor upgrades',
      },
    ],
  },
  {
    version: '1.4',
    sections: [
      {
        title: 'Features',
        items: [
          'Claude Code Agent Teams visualization with lead badges, role labels, and coordinated lifecycle',
          'Claude Code 2.1.220 support: named spawns become seated teammates, unnamed spawns stay watched sub-agents',
          'Context gauge on every agent, sized to the model its session runs',
          'Animated pets with saved placement, petting interactions, and external pet packs',
          'Auto-tiling carpets with color controls, painting tools, undo, and persistence',
          'Workspace Areas that map folders to office zones and guide agent seating',
          'Optional settings to show the panel and spawn an agent automatically at startup',
        ],
      },
      {
        title: 'Standalone and Architecture',
        items: [
          'Run the browser office with npx pixel-agents',
          'Layered architecture with a shared runtime, provider contracts, and transport adapters',
          'Multi-server hook fan-out lets VS Code and standalone run together',
          'Published AsyncAPI WebSocket contract with generated TypeScript bindings',
        ],
      },
      {
        title: 'Fixes',
        items: [
          'Preserve agent tracking across terminal moves and align teammate lifecycle behavior',
          'Honor explicit standalone ports and restore browser-mock hot reload',
          'Improve Areas seating for custom-named folders and polish editor layouts',
          'Fix duplicate agent adoption on Windows and a /clear session reassignment race',
          'Render restored agents reliably, in VS Code and on standalone reconnect',
          'Surface hook install failures instead of logging false success',
          'Fix the Windows build for paths with spaces and keep JSONL discovery active with hooks',
        ],
      },
      {
        title: 'Testing and Release Infrastructure',
        items: [
          'Comprehensive narrated Playwright e2e coverage for VS Code and standalone',
          'Verified npm packaging and provenance-ready publishing pipeline',
        ],
      },
    ],
    contributors: [
      {
        name: '@itsManeka',
        url: 'https://github.com/itsManeka',
        description: 'Animated pet system, bundled pet sprites, and pet interactions',
      },
      {
        name: '@NNTin',
        url: 'https://github.com/NNTin',
        description: 'Carpet system and foundational Playwright e2e infrastructure',
      },
      {
        name: '@balgaly',
        url: 'https://github.com/balgaly',
        description: 'Automatic panel display and agent startup settings',
      },
      {
        name: '@elietwd',
        url: 'https://github.com/elietwd',
        description: 'Cross-platform Windows build script and server test isolation',
      },
      {
        name: '@snvtac',
        url: 'https://github.com/snvtac',
        description: 'Workspace JSONL discovery with hooks enabled',
      },
      {
        name: '@bezzborodth-tech',
        url: 'https://github.com/bezzborodth-tech',
        description: 'Standalone rendering fix for agents that already exist on connect',
      },
      {
        name: '@Ralphive',
        url: 'https://github.com/Ralphive',
        description: 'Restored-agent rendering fix',
      },
      {
        name: '@srasantos',
        url: 'https://github.com/srasantos',
        description: 'Reported the hook-install and restored-agent rendering bugs',
      },
      {
        name: '@ErickGross-19',
        url: 'https://github.com/ErickGross-19',
        description: 'Early Agent Teams implementation that informed the shipped design',
      },
      {
        name: '@ZenidX',
        url: 'https://github.com/ZenidX',
        description: 'Early Agent Teams implementation that informed the shipped design',
      },
      {
        name: '@pablodelucca',
        url: 'https://github.com/pablodelucca',
        description:
          'Claude 2.1.220 sub-agents and teammates, context gauge, Workspace Areas, layout-editor polish, narrated e2e review',
      },
      {
        name: '@florintimbuc',
        url: 'https://github.com/florintimbuc',
        description:
          'Architecture, Agent Teams, standalone, multi-server, file-watcher and CI hardening, e2e, and release work',
      },
    ],
  },
  {
    version: '1.3',
    sections: [
      {
        title: 'Features',
        items: [
          'Hooks-first session management with dual-mode architecture (hooks + heuristic fallback)',
          'Claude Code hooks for instant agent status detection',
          'External session support and Agent tool recognition',
          'Multi-root workspace agent detection across all workspace folders',
          'Load custom characters from external asset directories',
          'Tailwind CSS v4 migration for the webview UI',
        ],
      },
      {
        title: 'Fixes',
        items: [
          'Prevent duplicate restores, fix tool status reconnect, improve agent tool detection',
        ],
      },
      {
        title: 'Maintenance',
        items: [
          'Add shared/ to lint, format, and lint-staged',
          'Dependabot dev-dependency group bumps',
        ],
      },
    ],
    contributors: [
      {
        name: '@drewf',
        url: 'https://github.com/drewf',
        description: 'External session support and Agent tool recognition',
      },
      {
        name: '@Commandershadow9',
        url: 'https://github.com/Commandershadow9',
        description: 'Multi-root workspace agent detection',
      },
      {
        name: '@mitre88',
        url: 'https://github.com/mitre88',
        description: 'Duplicate restore, tool status reconnect, tool detection fixes',
      },
      {
        name: '@noam971',
        url: 'https://github.com/noam971',
        description: 'Duplicate restore, tool status reconnect, tool detection fixes',
      },
      {
        name: '@itsManeka',
        url: 'https://github.com/itsManeka',
        description: 'Custom characters from external asset directories',
      },
      {
        name: '@pablodelucca',
        url: 'https://github.com/pablodelucca',
        description: 'Claude Code hooks integration, Tailwind v4 migration',
      },
      {
        name: '@NNTin',
        url: 'https://github.com/NNTin',
        description: 'Claude Code hooks integration, Tailwind v4 migration',
      },
      {
        name: '@florintimbuc',
        url: 'https://github.com/florintimbuc',
        description: 'Hooks-first dual-mode architecture, review coordination',
      },
    ],
  },
  {
    version: '1.2',
    sections: [
      {
        title: 'Features',
        items: [
          'Bypass permissions mode — right-click "+ Agent" to skip tool approvals',
          'External asset packs — load furniture from user-defined directories',
          'Improved seating, sub-agent spawning, and background agent support',
          'Always show overlay setting for agent labels',
          'Agent connection diagnostics and JSONL parser resilience',
          'Browser preview mode for development and review',
        ],
      },
      {
        title: 'Fixes',
        items: ['Agents not appearing on Linux Mint/macOS when no folder is open'],
      },
      {
        title: 'Testing',
        items: ['Playwright e2e tests with mock Claude CLI'],
      },
      {
        title: 'Maintenance',
        items: [
          'Bump Vite 8.0, ESLint 10, and various dependency updates',
          'CI improvements for Dependabot and badge updates',
        ],
      },
    ],
    contributors: [
      {
        name: '@marctebo',
        url: 'https://github.com/marctebo',
        description: 'External asset packs support',
      },
      {
        name: '@dankadr',
        url: 'https://github.com/dankadr',
        description: 'Bypass permissions mode',
      },
      {
        name: '@d4rkd0s',
        url: 'https://github.com/d4rkd0s',
        description: 'Linux/macOS fix for no-folder workspaces',
      },
      {
        name: '@daniel-dallimore',
        url: 'https://github.com/daniel-dallimore',
        description: 'Always show overlay setting',
      },
      {
        name: '@NNTin',
        url: 'https://github.com/NNTin',
        description: 'Playwright e2e tests, browser preview mode',
      },
      {
        name: '@florintimbuc',
        url: 'https://github.com/florintimbuc',
        description: 'Agent diagnostics, JSONL resilience, CI improvements',
      },
    ],
  },
];
