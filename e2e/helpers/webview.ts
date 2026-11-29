import type { Frame, Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * Settings/modal helpers work the same against a VS Code webview iframe
 * (Frame) and the standalone browser page (Page) — both expose Playwright's
 * Locator API. The settings UI is the same React component in both contexts.
 */
type WebviewSurface = Frame | Page;

const WEBVIEW_TIMEOUT_MS = 30_000;
const PANEL_OPEN_TIMEOUT_MS = 15_000;
const MIN_PANEL_HEIGHT_PX = 320;
/**
 * What only the Pixel Agents webview shows: the bottom toolbar's "+" (New
 * agent), or, while the Intro is up (it hides that toolbar), the Intro's
 * dialog box — the only role="dialog" an office opens by itself.
 */
const PIXEL_AGENTS_FRAME_MARKER = 'button[aria-label="New agent"], [role="dialog"]';

export interface WebviewSettings {
  watchAllSessions?: boolean;
  hooksEnabled?: boolean;
  /** Settings → Agents → Labels: the statuses the resting label shows
   *  in (true = every one, false = none). */
  labelsAtRest?: boolean | readonly LabelStatusRow[];
  /** Settings → Agents → Labels: the parts each form shows (the rest off). */
  labelParts?: { resting?: readonly LabelPartName[]; hovered?: readonly LabelPartName[] };
  /** Settings → Agents → Labels: Label Size. */
  labelSize?: 'Small' | 'Normal' | 'Large';
  /** Settings → Agents → Labels: Resting Opacity. */
  restingOpacity?: '50%' | '75%' | '100%';
  /** Settings → Agents → Labels: Show Permission Bubble (the "…" speech bubble). */
  permissionBubble?: boolean;
  ghostHeadlessAgents?: boolean;
  debugView?: boolean;
  /** The host's Permission mode, applied to every launch. */
  permissionMode?: PermissionModeSetting;
  /** Standalone: list the server's start directory in the launch drawer. */
  showStartDirectory?: boolean;
}

/** A Permission mode, as the Settings row's options name them. */
export type PermissionModeSetting = 'ask' | 'auto' | 'skip';

/** Settings row name of the Permission mode choice. */
export const PERMISSION_MODE_LABEL = 'Permission Mode';

/** Each Permission mode's option in that row. */
export const PERMISSION_MODE_OPTION: Readonly<Record<PermissionModeSetting, string>> = {
  ask: 'Ask',
  auto: 'Auto',
  skip: 'Skip',
};

/** Settings row name of standalone's host-Directory switch. */
export const SHOW_START_DIRECTORY_LABEL = 'Show Start Directory';

/** The statuses an agent's resting label can stay up in, as the Agent Labels
 *  page's Preview Status names them. */
export const LABEL_STATUS_ROWS = [
  'Active',
  'Permission Request',
  'Waiting for Input',
  'Done',
] as const;
export type LabelStatusRow = (typeof LABEL_STATUS_ROWS)[number];

/** Each status's switch under "Show agent labels when:", by row name. */
export const LABEL_STATUS_ROW_NAME: Readonly<Record<LabelStatusRow, string>> = {
  Active: 'Agent Is Working',
  'Permission Request': 'Waiting for Permission',
  'Waiting for Input': 'Waiting for Input',
  Done: 'Turn Is Done',
};

/** Settings row name of the permission request's speech bubble switch. */
export const PERMISSION_BUBBLE_LABEL = 'Show Permission Bubble';

/** The Agent Labels page's part checkboxes, by name (each form's row has all seven). */
export const LABEL_PART_NAMES = [
  'Status Dot',
  'Name',
  'Team Role',
  'Activity',
  'Directory',
  'Branch',
  'Context Gauge',
] as const;
export type LabelPartName = (typeof LABEL_PART_NAMES)[number];

export async function runCommand(window: Page, command: string, attempts = 3): Promise<void> {
  // Retry the full command palette interaction up to 3 times.
  // macOS CI can swallow keypresses or fail to populate results.
  //
  // Why keyboard automation instead of a direct API call: VS Code's
  // `vscode.commands.executeCommand` lives in the renderer's workbench,
  // not on globalThis, and is not exposed to Playwright's window.evaluate.
  // Electron's app.evaluate only reaches the main process. So we drive the
  // quick-pick via key events and accept the retry cost on flaky CI.
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    // Dismiss any previous quick-input state
    await window.keyboard.press('Escape');
    await window.waitForTimeout(300);

    let phase = 'open';
    try {
      phase = 'open';
      await window.keyboard.press('F1');
      await window.waitForSelector('.quick-input-widget .quick-input-filter input', {
        state: 'visible',
        timeout: 5_000,
      });
      phase = 'type';
      await window.keyboard.type(command);
      // Wait for a list row matching the typed command (not stale results)
      phase = 'list';
      await window.waitForSelector(`.quick-input-list .monaco-list-row[aria-label*="${command}"]`, {
        timeout: 5_000,
      });
      // Success: log a flake warning when we needed more than one attempt so CI
      // surfaces the timing problem before it turns into a hard failure.
      if (attempt > 1) {
        console.warn(`[e2e] runCommand("${command}") succeeded on attempt ${attempt}`);
      }
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(
        `[e2e] runCommand("${command}") attempt ${attempt} failed at phase=${phase}: ${message}`,
      );
      if (attempt === attempts) {
        throw new Error(
          `Command palette failed after ${attempts} attempts for "${command}" (last phase=${phase}): ${message}`,
        );
      }
    }
  }
  // Guard against TypeScript flow-narrowing forgetting the loop exit path.
  if (lastError) throw lastError;

  await window.keyboard.press('Enter');
  await window
    .waitForSelector('.quick-input-widget', {
      state: 'hidden',
      timeout: PANEL_OPEN_TIMEOUT_MS,
    })
    .catch(() => {
      // Some commands update layout without immediately dismissing quick input.
    });
}

async function getPanelHeight(window: Page): Promise<number> {
  return window.evaluate(() => {
    const panel =
      document.querySelector<HTMLElement>('[id="workbench.panel.bottom"]') ??
      document.querySelector<HTMLElement>('.part.panel');

    return Math.round(panel?.getBoundingClientRect().height ?? 0);
  });
}

async function ensurePanelIsLarge(window: Page): Promise<void> {
  if ((await getPanelHeight(window)) > MIN_PANEL_HEIGHT_PX) {
    return;
  }

  await runCommand(window, 'View: Toggle Maximized Panel');

  await expect
    .poll(() => getPanelHeight(window), {
      message: 'Expected the bottom panel to be resized for the Pixel Agents webview',
      timeout: PANEL_OPEN_TIMEOUT_MS,
      intervals: [250, 500, 1000],
    })
    .toBeGreaterThan(MIN_PANEL_HEIGHT_PX);
}

/**
 * Open the Pixel Agents panel via the Command Palette and wait for the
 * "Pixel Agents: Show Panel" command to execute.
 */
/**
 * Close the bottom panel. Triggers onDidChangeVisibility(false) on every
 * WebviewView hosted there; since PixelAgentsViewProvider does NOT set
 * retainContextWhenHidden, the webview is disposed and resolveWebviewView
 * is called fresh when the panel reopens. Used by the restored-agents test to exercise
 * the existingAgents restore path without a destructive iframe reload.
 *
 * Toggle (rather than Close) is used because the literal command name varies
 * by VS Code locale/version; "View: Toggle Panel" is stable. Caller must
 * ensure the panel is currently open before calling (it will be after a
 * preceding openPixelAgentsPanel + spawn flow).
 */
export async function closeBottomPanel(window: Page): Promise<void> {
  // Use the default Toggle Panel chord (⌘J / Ctrl+J) instead of the command
  // palette: the palette's fuzzy match can select the wrong command — typing
  // "View: Toggle Panel" is a subsequence of "View: Toggle MAXIMIZED Panel",
  // which maximizes instead of closing and leaves the webview alive. Chords
  // need workbench (not webview) focus, so click the empty status-bar middle
  // first (same trick as arrangeReviewLayout).
  const statusBox = await window
    .locator('.part.statusbar')
    .boundingBox()
    .catch(() => null);
  if (statusBox) {
    await window.mouse.click(statusBox.x + statusBox.width / 2, statusBox.y + statusBox.height / 2);
  }
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+J' : 'Control+J');
  // Wait until the Pixel Agents webview is actually DESTROYED, not merely
  // hidden. VS Code disposes a hidden WebviewView lazily; returning on a
  // fixed sleep lets a quick reopen re-show the SAME webview context, which
  // breaks tests whose premise is a fresh webview (e.g. restored-agents reads
  // the fresh context's addAgentLog). The old fixed 800ms only worked because
  // the reopen path used to be slow enough to mask this.
  await expect
    .poll(
      async () => {
        for (const frame of window.frames()) {
          if (!frame.url().startsWith('vscode-webview://')) continue;
          try {
            if ((await frame.locator(PIXEL_AGENTS_FRAME_MARKER).count()) > 0) return true;
          } catch {
            // Frame detached mid-check — treat as gone.
          }
        }
        return false;
      },
      {
        message: 'Expected the Pixel Agents webview to be disposed after closing the panel',
        timeout: 15_000,
      },
    )
    .toBe(false);
}

/**
 * Reopen the bottom panel with the same ⌘J/Ctrl+J toggle closeBottomPanel
 * used. Compared to openPixelAgentsPanel (palette "Show Panel" plus a
 * possible "Toggle Maximized Panel" resize), the chord restores the panel
 * exactly as it was — no command-palette overlays in the run video. Caller
 * must have closed the panel with closeBottomPanel first, and should follow
 * with getPixelAgentsFrame(window) to wait for the fresh webview.
 */
export async function reopenBottomPanel(window: Page): Promise<void> {
  const statusBox = await window
    .locator('.part.statusbar')
    .boundingBox()
    .catch(() => null);
  if (statusBox) {
    await window.mouse.click(statusBox.x + statusBox.width / 2, statusBox.y + statusBox.height / 2);
  }
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+J' : 'Control+J');
}

/**
 * Single-shot (non-waiting) check for the Pixel Agents webview frame.
 *
 * The iframe must be VISIBLE, not merely attached: after the panel is hidden
 * (View: Toggle Panel), VS Code keeps the dying webview's iframe in the DOM
 * briefly. Matching it would hand callers a stale frame whose state (e.g.
 * addAgentLog) belongs to the previous webview lifetime — the restored-agents
 * test reads a fresh webview's log and MUST NOT see the old one.
 */
async function findPixelAgentsFrameOnce(window: Page): Promise<Frame | null> {
  for (const frame of window.frames()) {
    if (!frame.url().startsWith('vscode-webview://')) continue;
    try {
      // count() resolves immediately (no waiting); a non-zero count means
      // this is the Pixel Agents frame.
      const buttonCount = await frame.locator(PIXEL_AGENTS_FRAME_MARKER).count();
      if (buttonCount === 0) continue;
      const frameElement = await frame.frameElement();
      const box = await frameElement.boundingBox();
      await frameElement.dispose();
      if (!box || box.width < 10 || box.height < 10) continue;
      return frame;
    } catch {
      // Frame detached mid-check (webview being disposed) — not a match.
      continue;
    }
  }
  return null;
}

export async function openPixelAgentsPanel(
  window: Page,
  opts: { autoShown?: boolean } = {},
): Promise<void> {
  // If the view is already showing (single non-waiting check), there is
  // nothing to open — mid-test callers hit this when the view never got
  // hidden (terminals open as editor tabs now; see launch.ts).
  //
  // autoShown: the seeded pixel-agents.autoShowPanel setting (see
  // e2e/helpers/launch.ts) focuses the view on activation, so at fixture
  // setup the webview surfaces without any command-palette interaction. Poll
  // for it and fall back to the palette only if it never appears. Mid-test
  // callers reopening a deliberately closed panel skip the poll (the view
  // won't auto-show again) and go straight to the palette.
  let shown = (await findPixelAgentsFrameOnce(window)) !== null;
  if (!shown && opts.autoShown) {
    const deadline = Date.now() + PANEL_OPEN_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (await findPixelAgentsFrameOnce(window)) {
        shown = true;
        break;
      }
      await window.waitForTimeout(250);
    }
    if (!shown) {
      console.warn(
        '[e2e] autoShowPanel did not surface the webview in time; falling back to the command palette',
      );
    }
  }
  if (!shown) {
    await runCommand(window, 'Pixel Agents: Show Panel');
  }

  // Wait for the panel container to appear
  await window
    .waitForSelector('[id="workbench.panel.bottom"], .part.panel', {
      timeout: PANEL_OPEN_TIMEOUT_MS,
    })
    .catch(() => {
      // Panel might not use this id; just continue
    });

  await ensurePanelIsLarge(window);
}

const PANEL_WIDTH_FRACTION = 2 / 3;
const PANEL_WIDTH_TOLERANCE_PX = 48;

interface PanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
  winW: number;
}

async function getPanelRect(window: Page): Promise<PanelRect | null> {
  return window.evaluate(() => {
    const panel =
      document.querySelector<HTMLElement>('[id="workbench.parts.panel"]') ??
      document.querySelector<HTMLElement>('.part.panel');
    if (!panel) return null;
    const r = panel.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, winW: globalThis.innerWidth };
  });
}

/**
 * Arrange the workbench into the run-video layout: Pixel Agents panel (docked
 * left via workbench.panel.defaultLocation, see launch.ts) at ~2/3 window
 * width, editor area (terminal tabs) in the remaining third, primary and
 * secondary side bars hidden. Called once per test by the pixelAgents fixture
 * right after the panel is shown.
 *
 * Side-bar visibility has no settings key, so hide-by-toggle with the default
 * chords, gated on a DOM visibility check (a toggle without the check could
 * SHOW a bar that started hidden). The panel resize drags the vertical sash
 * at the panel's right edge; sash hit-testing is ±px sensitive, so retry with
 * small offsets and verify by re-measuring.
 */
export async function arrangeReviewLayout(window: Page): Promise<void> {
  const isDarwin = process.platform === 'darwin';

  const isPartVisible = (selector: string): Promise<boolean> =>
    window.evaluate((sel) => {
      const el = document.querySelector<HTMLElement>(sel);
      return el !== null && el.offsetWidth > 0;
    }, selector);

  const hidePartIfVisible = async (selector: string, chord: string): Promise<boolean> => {
    if (!(await isPartVisible(selector))) return false;
    await window.keyboard.press(chord);
    await window.waitForTimeout(200);
    return true;
  };

  // Suppress VS Code notification toasts (e.g. "All installed extensions are
  // temporarily disabled" from --disable-extensions) for the whole session —
  // they pop up at arbitrary times and overlap the recording. This hides only
  // workbench chrome; webview-internal product toasts are unaffected, and no
  // test asserts on VS Code notifications.
  await window.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = '.notifications-toasts { display: none !important; }';
    document.head.appendChild(style);
  });

  const dragPanelToTarget = async (): Promise<boolean> => {
    const rect = await getPanelRect(window);
    if (!rect) return true;
    const targetWidth = Math.round(rect.winW * PANEL_WIDTH_FRACTION);
    if (Math.abs(rect.width - targetWidth) <= PANEL_WIDTH_TOLERANCE_PX) return true;
    const y = rect.y + Math.min(200, rect.height / 2);
    for (const offset of [0, -2, 2, -4, 4]) {
      const start = await getPanelRect(window);
      if (!start) return true;
      await window.mouse.move(start.x + start.width + offset, y);
      await window.mouse.down();
      await window.mouse.move(start.x + targetWidth, y, { steps: 8 });
      await window.mouse.up();
      await window.waitForTimeout(150);
      const after = await getPanelRect(window);
      if (after && Math.abs(after.width - targetWidth) <= PANEL_WIDTH_TOLERANCE_PX) return true;
    }
    return false;
  };

  // VS Code restores the side bars asynchronously during startup, so a single
  // hide pass can run before they mount (and a late-restored sidebar also
  // shifts the panel/editor widths). Verify-and-repair until one pass finds
  // nothing to fix, requiring at least one clean verification round.
  let arranged = false;
  for (let round = 0; round < 5; round++) {
    await window.waitForTimeout(round === 0 ? 400 : 250);
    let touched = false;
    // The hide chords need workbench (not webview) focus: webviews forward
    // only a whitelist of keybindings, and autoShowPanel leaves focus inside
    // the Pixel Agents webview. Clicking the empty middle of the status bar
    // moves focus to workbench chrome without triggering any action.
    const statusBox = await window
      .locator('.part.statusbar')
      .boundingBox()
      .catch(() => null);
    if (statusBox) {
      await window.mouse.click(
        statusBox.x + statusBox.width / 2,
        statusBox.y + statusBox.height / 2,
      );
    }
    if (await hidePartIfVisible('.part.sidebar', isDarwin ? 'Meta+B' : 'Control+B')) {
      touched = true;
    }
    if (await hidePartIfVisible('.part.auxiliarybar', isDarwin ? 'Alt+Meta+B' : 'Control+Alt+B')) {
      touched = true;
    }
    if (!(await dragPanelToTarget())) touched = true;
    if (!touched) {
      arranged = true;
      break;
    }
  }
  if (!arranged) {
    console.warn('[e2e] arrangeReviewLayout: layout did not settle after repair rounds');
  }
}

/**
 * Find and return the Pixel Agents webview frame.
 *
 * VS Code renders WebviewViewProvider content in an <iframe> whose URL
 * starts with "vscode-webview://". Because VS Code can have multiple
 * webviews, we wait until one frame exposes the "+" (New agent) button, or
 * the Intro that hides it, before returning it.
 */
export async function getPixelAgentsFrame(window: Page): Promise<Frame> {
  let foundFrame: Frame | null = null;

  await expect
    .poll(
      async () => {
        foundFrame = await findPixelAgentsFrameOnce(window);
        return foundFrame !== null;
      },
      {
        message: 'Pixel Agents webview frame with "+" (New agent) button or Intro not found',
        timeout: WEBVIEW_TIMEOUT_MS,
        intervals: [250, 500, 1000],
      },
    )
    .toBe(true);

  if (!foundFrame) {
    throw new Error('Internal error: poll succeeded but foundFrame is null');
  }
  return foundFrame;
}

/**
 * Launch an agent through the launch button: a plain press opens the Directory
 * drawer (it never launches by itself), and the launch is the click on a row.
 * Clicks the first row — the only one in a single-Directory office.
 */
export async function clickAddAgent(surface: WebviewSurface): Promise<void> {
  const btn = surface.locator('button[aria-label="New agent"]');
  await expect(btn).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  await btn.click();
  const drawer = getLaunchDrawer(surface);
  await expect(drawer).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  // The DropdownItem is the row's first button (a pencil may follow it).
  await drawer.locator('[data-testid="directory-row"]').first().locator('button').first().click();
}

/** The launch button's drawer, once opened. */
export function getLaunchDrawer(surface: WebviewSurface): Locator {
  return surface.locator('[data-testid="launch-drawer"]');
}

/**
 * Open the launch drawer with the desktop secondary gesture (hovering the
 * launch button) and return it. Rows are buttons named after their Directory,
 * so callers select one with `drawer.getByRole('button', { name, exact: true })`.
 */
export async function openLaunchDrawer(surface: WebviewSurface): Promise<Locator> {
  const btn = surface.locator('button[aria-label="New agent"]');
  await expect(btn).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  await btn.hover();
  const drawer = getLaunchDrawer(surface);
  await expect(drawer).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  return drawer;
}

/**
 * A user Directory row's edit pencil. It shows while the row is hovered, and
 * hangs outside the drawer's list (beside its right border), so it is looked
 * up on the surface rather than inside the drawer.
 */
export async function directoryPencil(
  surface: WebviewSurface,
  drawer: Locator,
  name: string,
): Promise<Locator> {
  await drawer.getByRole('button', { name, exact: true }).hover();
  return surface.getByRole('button', { name: `Edit ${name}` });
}

/** The Directory modal, once opened from the drawer's `+ Directory` / pencil. */
export function getDirectoryModal(surface: WebviewSurface): Locator {
  return surface.locator('[data-testid="directory-modal"]');
}

/**
 * Answer the new-worktree modal a row's worktree button opens: optionally
 * rename it and pick the branch to start from (`local:<name>` /
 * `origin:<name>`), then Launch. Returns the name it launched with.
 */
export async function confirmNewWorktree(
  surface: WebviewSurface,
  choices: { name?: string; from?: string } = {},
): Promise<string> {
  const modal = surface.locator('[data-testid="new-worktree-modal"]');
  await expect(modal).toBeVisible();
  const nameField = modal.locator('[data-testid="new-worktree-name"]');
  if (choices.name !== undefined) await nameField.fill(choices.name);
  if (choices.from !== undefined) {
    await modal.locator(`[data-testid="new-worktree-base"][data-branch="${choices.from}"]`).click();
  }
  const name = await nameField.inputValue();
  await modal.locator('[data-testid="new-worktree-launch"]').click();
  await expect(modal).toHaveCount(0);
  return name;
}

/** Open the drawer's `+ Directory` row and return the modal it opens. */
export async function openDirectoryModal(surface: WebviewSurface): Promise<Locator> {
  const drawer = await openLaunchDrawer(surface);
  await drawer.getByRole('button', { name: '+ Directory', exact: true }).click();
  const modal = getDirectoryModal(surface);
  await expect(modal).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  return modal;
}

export interface DirectoryModalValues {
  name: string;
  path: string;
  /** Areas to tick in the modal's multi-select (the Directory→Area mapping). */
  areas?: string[];
}

/**
 * Fill the open Directory modal and press Save. The host validates the path, so
 * this returns without asserting the outcome: callers assert either the new
 * drawer row (accepted) or the modal's inline error (refused).
 */
export async function submitDirectoryModal(
  modal: Locator,
  values: DirectoryModalValues,
): Promise<void> {
  await modal.getByPlaceholder('Project name').fill(values.name);
  await modal.getByPlaceholder('~/code/my-project').fill(values.path);
  for (const area of values.areas ?? []) {
    await getDirectoryAreas(modal).getByRole('button', { name: area, exact: true }).click();
  }
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
}

/** Add a Directory end to end: open the modal, fill it, and wait for the row to
 *  appear in the drawer (the rebroadcast list is the success signal). */
export async function addDirectory(
  surface: WebviewSurface,
  values: DirectoryModalValues,
): Promise<void> {
  const modal = await openDirectoryModal(surface);
  await submitDirectoryModal(modal, values);
  await expect(modal).toBeHidden({ timeout: WEBVIEW_TIMEOUT_MS });
  const drawer = await openLaunchDrawer(surface);
  await expect(drawer.getByRole('button', { name: values.name, exact: true })).toBeVisible({
    timeout: WEBVIEW_TIMEOUT_MS,
  });
}

/** The modal's tappable path suggestions (absent entirely when there are none). */
export function getDirectorySuggestions(modal: Locator): Locator {
  return modal.locator('[data-testid="directory-suggestions"]');
}

/** The modal's Area multi-select (absent entirely when the layout has no Areas). */
export function getDirectoryAreas(modal: Locator): Locator {
  return modal.locator('[data-testid="directory-areas"]');
}

// ── The Settings window ─────────────────────────────────────────────
//
// The window (webview-ui/src/settings/) is found by stable handles, the same
// in both shells and both forms (side panel, or list-then-page where the
// surface is narrow): `settings-window`; each category's entry
// `settings-category-<id>` and page `settings-page-<id>`; each row
// `settings-row` with `data-name` = its name; a switch by role `switch` and
// the row's name; a switch's Read more by role `button` and "Read more"
// inside its row, the terms it opens `settings-terms`. These helpers are the one way specs reach a setting.

/** The Settings window's categories (settingsCategories.ts ids). */
export type SettingsCategoryId =
  | 'general'
  | 'sound'
  | 'agents'
  | 'agent-labels'
  | 'claude-code'
  | 'pixel-office-mcp'
  | 'external-assets'
  | 'help'
  | 'about';

/** The category each setting's row lives in, by the row's name. */
export const SETTING_CATEGORY: Readonly<Record<string, SettingsCategoryId>> = {
  'Sound Notifications': 'sound',
  'Chime Volume': 'sound',
  'Turn Done': 'sound',
  // 'Waiting for Input' names both a sound moment's switch (Sound) and an
  // agent label status's (Agents → Labels): listed once, under Labels; specs
  // reach the sound moments' switches on the Sound page itself.
  'Permission Request': 'sound',
  'Music Player': 'sound',
  'Show Areas': 'general',
  'Watch All Sessions': 'general',
  'Display Headless as Ghosts': 'general',
  [PERMISSION_MODE_LABEL]: 'agents',
  [SHOW_START_DIRECTORY_LABEL]: 'general',
  'Show Workspace Folders': 'general',
  'Save Sent Files To': 'agents',
  'Agent Is Working': 'agent-labels',
  'Waiting for Permission': 'agent-labels',
  'Waiting for Input': 'agent-labels',
  'Turn Is Done': 'agent-labels',
  [PERMISSION_BUBBLE_LABEL]: 'agent-labels',
  'Resting Parts': 'agent-labels',
  'Hovered Parts': 'agent-labels',
  'Label Size': 'agent-labels',
  'Resting Opacity': 'agent-labels',
  'Reset Agent Labels': 'agent-labels',
  'Instant Detection (Hooks)': 'claude-code',
  'Usage Bars': 'claude-code',
  'Pixel Office MCP': 'pixel-office-mcp',
  'Set all': 'pixel-office-mcp',
  Layout: 'pixel-office-mcp',
  Characters: 'pixel-office-mcp',
  Agents: 'pixel-office-mcp',
  Directories: 'pixel-office-mcp',
  'PC shells': 'pixel-office-mcp',
  Help: 'pixel-office-mcp',
  'Link Asset': 'external-assets',
  'Import Asset': 'external-assets',
  'Replay the Intro': 'help',
  'Replay the Tutorial': 'help',
  'Open Sessions Folder': 'help',
  'Debug View': 'help',
};

function categoryOf(name: string): SettingsCategoryId {
  const category = SETTING_CATEGORY[name];
  if (!category) throw new Error(`No Settings category is known for "${name}" (SETTING_CATEGORY)`);
  return category;
}

/** The Settings window (open or not). */
export function settingsWindow(surface: WebviewSurface): Locator {
  return surface.getByTestId('settings-window');
}

/** A row of the Settings window, by its name, within `scope` (the window or a page). */
export function settingsRow(scope: Locator, name: string): Locator {
  return scope.locator(`[data-testid="settings-row"][data-name=${JSON.stringify(name)}]`);
}

/** The switch of the row named `name`, within `scope`. */
export function settingsSwitch(scope: Locator, name: string): Locator {
  return scope.getByRole('switch', { name, exact: true });
}

/** The Read more of the row named `name` (a switch whose terms are the server's), within `scope`. */
export function settingsReadMore(scope: Locator, name: string): Locator {
  return settingsRow(scope, name).getByRole('button', { name: 'Read more', exact: true });
}

/** The terms a Settings row's Read more opened (open or not). */
export function settingsTerms(surface: WebviewSurface): Locator {
  return surface.getByTestId('settings-terms');
}

/** Whether a switch reads on. */
export async function isSwitchOn(toggle: Locator): Promise<boolean> {
  return (await toggle.getAttribute('aria-checked')) === 'true';
}

/** Where a pointer holds a range input's thumb at a value, in page pixels. */
export type RangeThumbAt = (value: number) => readonly [x: number, y: number];

/**
 * Measure a range input once it holds still, and map a value to where its
 * thumb stands, for a pointer drag that presses on the thumb (pressing the
 * track jumps the value first). The thumb's own width can't be read (its
 * pseudo-element has no box), so a value's spot is its share of the input's
 * inner width: exact at the middle, within half a thumb at the ends. The Settings window pops in (`modal-pop-in`), its
 * rows sliding by up to 30 px for 320 ms: a box read while that runs puts
 * the press beside the slider, and the drag never takes. So this waits for
 * every animation on the input or around it to finish, then for its box to
 * read the same two frames running.
 */
export async function rangeThumbAt(range: Locator): Promise<RangeThumbAt> {
  await range.evaluate(async (el) => {
    const around = el.ownerDocument.getAnimations().filter((a) => {
      const effect = a.effect as KeyframeEffect | null;
      const target = effect?.target;
      // An endless one (a pulse) never finishes; only the ones that end move it.
      if (effect?.getComputedTiming().iterations === Infinity) return false;
      return target instanceof Element && target.contains(el);
    });
    await Promise.all(around.map((a) => a.finished.catch(() => undefined)));
  });
  await expect
    .poll(() =>
      range.evaluate(async (el) => {
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const read = () => JSON.stringify(el.getBoundingClientRect());
        const before = read();
        await frame();
        await frame();
        return before === read();
      }),
    )
    .toBe(true);
  const geometry = await range.evaluate((el) => {
    const input = el as HTMLInputElement;
    // Offsets inside the input; its box (below) places them on the page, frames included.
    return {
      left: input.clientLeft,
      inner: input.clientWidth,
      midY: input.getBoundingClientRect().height / 2,
      min: Number(input.min || 0),
      max: Number(input.max || 100),
    };
  });
  const box = (await range.boundingBox())!;
  return (value) => {
    const share = (value - geometry.min) / (geometry.max - geometry.min);
    return [box.x + geometry.left + geometry.inner * share, box.y + geometry.midY] as const;
  };
}

/**
 * Width the webview surface needs for the Settings window's side-panel form.
 * Narrower, the window fills the surface (list-then-page), which works too;
 * this only keeps the VS Code specs in the form they were written against.
 */
const SETTINGS_MODAL_MIN_SURFACE_WIDTH_PX = 520;

/**
 * Make sure the Settings window will fit in the surface before opening it.
 *
 * The fixture arranges the layout once, before the test body, but the sash
 * drag is ±px sensitive and gives up after its repair rounds (warning as it
 * does), so the body can still start un-arranged. Repair here, at the one
 * seam every Settings interaction passes through, rather than in each spec.
 * A standalone browser Page is always wide enough, and an already-arranged
 * panel costs one evaluate.
 */
async function ensureSettingsModalFits(surface: WebviewSurface): Promise<void> {
  if (!('parentFrame' in surface)) return; // a Page: standalone browser, full width
  const width = await surface.evaluate(() => globalThis.innerWidth);
  if (width >= SETTINGS_MODAL_MIN_SURFACE_WIDTH_PX) return;
  await arrangeReviewLayout(surface.page());
}

/**
 * Open Settings from wherever this office keeps it (the toolbar, the
 * conversation sidebar's foot, the phone's menu) and, given a category, go
 * to its page. Returns the page, or the window when no category is named.
 */
export async function openSettings(
  surface: WebviewSurface,
  category?: SettingsCategoryId,
): Promise<Locator> {
  await ensureSettingsModalFits(surface);
  const window = settingsWindow(surface);
  if (!(await window.isVisible())) {
    const settingsButton = surface.getByRole('button', { name: 'Settings', exact: true });
    // The phone keeps Settings at the foot of its menu.
    const menuButton = surface.getByRole('button', { name: 'Menu', exact: true });
    if (!(await settingsButton.isVisible()) && (await menuButton.isVisible())) {
      await menuButton.click();
    }
    await expect(settingsButton).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
    await settingsButton.click();
    await expect(window).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  }
  return category ? openSettingsCategory(window, category) : window;
}

/** In an open Settings window, go to a category's page (through Back to the
 *  list first in the list-then-page form) and return the page. */
export async function openSettingsCategory(
  window: Locator,
  category: SettingsCategoryId,
): Promise<Locator> {
  const page = window.getByTestId(`settings-page-${category}`);
  if (await page.isVisible()) return page;
  const entry = window.getByTestId(`settings-category-${category}`);
  if (!(await entry.isVisible())) {
    await window.getByRole('button', { name: 'Back', exact: true }).click();
  }
  await expect(entry).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  await entry.click();
  await expect(page).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  return page;
}

/** Open Settings on the page that holds the row named `name`; returns that row. */
export async function openSettingsRow(surface: WebviewSurface, name: string): Promise<Locator> {
  const page = await openSettings(surface, categoryOf(name));
  const row = settingsRow(page, name);
  await expect(row).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  return row;
}

/** Close the Settings window with its close button. */
export async function closeSettings(surface: WebviewSurface): Promise<void> {
  const window = settingsWindow(surface);
  const closeButton = window.getByRole('button', { name: 'Close', exact: true });
  await expect(closeButton).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  await closeButton.click();
  await expect(window).toBeHidden({ timeout: WEBVIEW_TIMEOUT_MS });
}

async function setSwitch(
  window: Locator,
  name: string,
  on: boolean,
  category: SettingsCategoryId = categoryOf(name),
): Promise<void> {
  const page = await openSettingsCategory(window, category);
  const toggle = settingsSwitch(page, name);
  await expect(toggle).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  if ((await isSwitchOn(toggle)) === on) return;
  await toggle.click();
}

/** Tick exactly `parts` in the parts row named `name` (each box is a toggle
 *  button, `aria-pressed` its state). */
async function setParts(
  window: Locator,
  name: string,
  parts: readonly LabelPartName[],
): Promise<void> {
  const page = await openSettingsCategory(window, categoryOf(name));
  const group = page.getByRole('group', { name, exact: true });
  await expect(group).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  for (const part of LABEL_PART_NAMES) {
    const box = group.getByRole('button', { name: part, exact: true });
    const on = (await box.getAttribute('aria-pressed')) === 'true';
    if (on !== parts.includes(part)) await box.click();
  }
}

/** Choose `option` in the choice row named `name`. */
async function setChoice(window: Locator, name: string, option: string): Promise<void> {
  const page = await openSettingsCategory(window, categoryOf(name));
  const choice = settingsRow(page, name).getByRole('radio', { name: option, exact: true });
  await expect(choice).toBeVisible({ timeout: WEBVIEW_TIMEOUT_MS });
  if ((await choice.getAttribute('aria-checked')) !== 'true') await choice.click();
}

/** The option a Settings choice row has lit, by its label, without changing it. */
export async function getSettingChoice(frame: WebviewSurface, name: string): Promise<string> {
  const row = await openSettingsRow(frame, name);
  const lit = row.getByRole('radio', { checked: true });
  await expect(lit).toHaveCount(1, { timeout: WEBVIEW_TIMEOUT_MS });
  const label = (await lit.textContent())?.trim() ?? '';
  await closeSettings(frame);
  return label;
}

/**
 * Read the state of a Settings switch without changing it.
 * Used by the settings-persistence test to assert state survives a panel reload.
 */
export async function getSettingChecked(frame: WebviewSurface, label: string): Promise<boolean> {
  const row = await openSettingsRow(frame, label);
  const checked = await isSwitchOn(settingsSwitch(row, label));
  await closeSettings(frame);
  return checked;
}

export async function setSettings(frame: WebviewSurface, settings: WebviewSettings): Promise<void> {
  const window = await openSettings(frame);

  if (settings.watchAllSessions !== undefined) {
    await setSwitch(window, 'Watch All Sessions', settings.watchAllSessions);
  }
  if (settings.hooksEnabled !== undefined) {
    await setSwitch(window, 'Instant Detection (Hooks)', settings.hooksEnabled);
  }
  if (settings.labelsAtRest !== undefined) {
    const shown = settings.labelsAtRest;
    for (const row of LABEL_STATUS_ROWS) {
      await setSwitch(
        window,
        LABEL_STATUS_ROW_NAME[row],
        shown === true || (shown !== false && shown.includes(row)),
        'agent-labels',
      );
    }
  }
  if (settings.labelParts?.resting) {
    await setParts(window, 'Resting Parts', settings.labelParts.resting);
  }
  if (settings.labelParts?.hovered) {
    await setParts(window, 'Hovered Parts', settings.labelParts.hovered);
  }
  if (settings.labelSize) await setChoice(window, 'Label Size', settings.labelSize);
  if (settings.restingOpacity) await setChoice(window, 'Resting Opacity', settings.restingOpacity);
  if (settings.permissionBubble !== undefined) {
    await setSwitch(window, PERMISSION_BUBBLE_LABEL, settings.permissionBubble);
  }
  if (settings.ghostHeadlessAgents !== undefined) {
    await setSwitch(window, 'Display Headless as Ghosts', settings.ghostHeadlessAgents);
  }
  if (settings.debugView !== undefined) {
    await setSwitch(window, 'Debug View', settings.debugView);
  }
  if (settings.permissionMode !== undefined) {
    await setChoice(window, PERMISSION_MODE_LABEL, PERMISSION_MODE_OPTION[settings.permissionMode]);
  }
  if (settings.showStartDirectory !== undefined) {
    await setSwitch(window, SHOW_START_DIRECTORY_LABEL, settings.showStartDirectory);
  }

  await closeSettings(frame);

  // Allow the extension host to process settings updates before the test continues.
  await frame.waitForTimeout(500);
}

/**
 * Enable Watch All Sessions so hooks-only external sessions are adopted.
 * (Labels at rest and hooks are already on via the fixture-seeded
 * config.json and the product default — see e2e/helpers/launch.ts.)
 */
export async function configureHookServerTestSettings(frame: WebviewSurface): Promise<void> {
  await setSettings(frame, {
    watchAllSessions: true,
  });
}
