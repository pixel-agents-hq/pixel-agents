# Pixel Office MCP tools are set by group, and a new tool follows its group

The Pixel Office MCP used to have two switches: on or off, and read-only for everything. Users want finer control (let agents edit the layout but never close other agents), and every release adds tools. We decided that the user sets each **Tool group** (layout, characters, agents, Directories, PC shells, help) to off, read-only or full, and may switch any one tool by hand inside its group. We store the level of each group plus the tools switched by hand, so a tool added by a later release takes its group's level: a reading tool is on where the group is read-only or full, a changing tool only where it is full. The master switch stays, with its consent; the global read-only switch is gone (an office that had it on gets every group at read-only).

A tool that is off is left out of the list agents are given, and a call to it by name (an agent still holding an older list) is refused with the reason. The `tutorial` tool is never a setting: it is the Tutorial's plumbing, on whenever the MCP is on, and the Guide otherwise gets exactly what the user set.

## Considered options

- **Storing the tools that are allowed**: rejected. Nothing new would reach agents without a press, so each release's tools would sit unused until the user found them in Settings.
- **Storing the tools that are switched off**: rejected. A new changing tool would arrive on in a group the user had set to read-only or off, which breaks what they asked for.
- **Listing every tool and refusing the off ones when called** (how read-only worked): rejected. Agents plan around tools they cannot use and pay context for every description.
- **Giving the Guide the full MCP whatever the switches say**: rejected. An agent would act beyond what the user set in Settings.

## Consequences

A group whose tools were switched by hand reads "Custom" rather than one of the three levels. Which group a tool belongs to, and whether it reads or changes, is now part of what a tool declares and cannot be changed lightly: moving a tool to another group changes whether it is on for existing users.
