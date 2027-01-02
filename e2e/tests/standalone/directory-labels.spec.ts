import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '../../fixtures/standalone';
import { sendHookEvent, sessionStartStartup } from '../../helpers/hooks';
import { expectOverlayVisible } from '../../helpers/office';
import { setSettings } from '../../helpers/webview';

test.describe('Standalone / Directory labels', () => {
  test('a terminal session is named after the Directory holding its folder @area:standalone', async ({
    page,
    standalone,
  }) => {
    await setSettings(page, { labelsAtRest: true, watchAllSessions: true });
    const root = path.join(standalone.tmpHome, 'shop.example.com');
    const cwd = path.join(root, 'docs');
    fs.mkdirSync(cwd, { recursive: true });
    const configPath = path.join(standalone.tmpHome, '.pixel-agents', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    config.directories = [{ name: 'Example Shop', path: root }];
    fs.writeFileSync(configPath, JSON.stringify(config));

    const sessionId = 'standalone-directory-labels';
    const hooks = standalone.hookServerConfig;
    await sendHookEvent(hooks, sessionStartStartup(sessionId, cwd));
    await sendHookEvent(hooks, {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path: path.join(cwd, 'notes.md') },
    });

    await expectOverlayVisible(page, 'Example Shop');
  });
});
