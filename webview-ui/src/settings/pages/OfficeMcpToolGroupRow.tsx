import { useId, useState } from 'react';

import type {
  OfficeMcpToolGroup,
  OfficeMcpToolLevel,
  OfficeMcpToolState,
} from '../../../../core/src/messages.js';
import { Button } from '../../components/ui/Button.js';
import { PixelIcon } from '../../components/ui/PixelIcon.js';
import { Switch } from '../../components/ui/Switch.js';
import { SETTINGS_TOOLS_ARROW_SCALE } from '../../constants.js';
import { type ChoiceOption, SettingRow } from '../rows.js';

/** A tool group's three levels (docs/adr/0010). */
const TOOL_LEVELS: ReadonlyArray<ChoiceOption<OfficeMcpToolLevel>> = [
  { value: 'off', label: 'Off' },
  { value: 'readOnly', label: 'Read-only' },
  { value: 'full', label: 'Full' },
];

/** What a group whose tools were switched by hand reads. */
const CUSTOM_LABEL = 'Custom';

/**
 * One tool group on the Pixel Office MCP page: its name and line, its level
 * (Off | Read-only | Full, as a `radiogroup` named by the group, the choice a
 * ChoiceRow makes), and on that line, at its right end, a Tools button (a
 * small arrow after the word) that opens the group to show each of its tools, marked as reading or changing, with its own switch (named by the
 * tool's title). A group with a tool switched by hand reads Custom, a lit
 * option that is no choice: picking a level clears the hand switches (the
 * server does, in the same write). Everything follows the server's status,
 * never the click.
 */
export function OfficeMcpToolGroupRow({
  group,
  onLevel,
  onTool,
}: {
  group: OfficeMcpToolGroup;
  onLevel: (level: OfficeMcpToolLevel) => void;
  onTool: (tool: string, on: boolean) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const custom = group.level === 'custom';
  return (
    <SettingRow
      name={group.title}
      description={group.description}
      descriptionId={`${id}-description`}
      below={
        <>
          {/* The levels, and at the line's right end the way into the group's tools. */}
          <div className="flex items-center justify-between gap-8">
            <div
              role="radiogroup"
              aria-label={group.title}
              aria-describedby={`${id}-description`}
              className="flex flex-wrap gap-4"
            >
              {TOOL_LEVELS.map((option) => (
                <Button
                  key={option.value}
                  role="radio"
                  aria-checked={option.value === group.level}
                  variant={option.value === group.level ? 'active' : 'default'}
                  size="sm"
                  onClick={() => onLevel(option.value)}
                >
                  {option.label}
                </Button>
              ))}
              {custom && (
                <Button role="radio" aria-checked aria-disabled variant="active" size="sm">
                  {CUSTOM_LABEL}
                </Button>
              )}
            </div>
            <ToolsButton open={open} controls={`${id}-tools`} onToggle={() => setOpen(!open)} />
          </div>
          {open && (
            <div
              id={`${id}-tools`}
              role="group"
              aria-label={`${group.title} tools`}
              className="flex flex-col border-2 border-bg-dark"
            >
              {group.tools.map((tool) => (
                <ToolSwitchRow
                  key={tool.name}
                  tool={tool}
                  onChange={(on) => onTool(tool.name, on)}
                />
              ))}
            </div>
          )}
        </>
      }
    />
  );
}

/** Opens and shuts a group's tools: "Tools" and, after it, a small arrow
 *  (right while shut, down while open). */
function ToolsButton({
  open,
  controls,
  onToggle,
}: {
  open: boolean;
  controls: string;
  onToggle: () => void;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className="shrink-0 pr-0!"
    >
      <span className="inline-flex items-center gap-4 align-middle">
        Tools
        <PixelIcon name={open ? 'down' : 'next'} scale={SETTINGS_TOOLS_ARROW_SCALE} />
      </span>
    </Button>
  );
}

/** One tool inside its open group: its title, whether it reads or changes,
 *  and its switch. */
function ToolSwitchRow({
  tool,
  onChange,
}: {
  tool: OfficeMcpToolState;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div
      data-testid="settings-tool"
      data-name={tool.name}
      className="flex items-center justify-between gap-12 py-4 px-8 border-b-2 border-bg-dark last:border-b-0"
    >
      <label htmlFor={`${id}-switch`} className="flex flex-col gap-2 min-w-0 cursor-pointer">
        <span className="text-sm leading-tight">{tool.title}</span>
        <span id={`${id}-kind`} className="text-sm text-text-muted leading-tight">
          {tool.changes ? 'Changes' : 'Reads'}
        </span>
      </label>
      <Switch
        id={`${id}-switch`}
        checked={tool.on}
        ariaDescribedBy={`${id}-kind`}
        onChange={onChange}
      />
    </div>
  );
}
