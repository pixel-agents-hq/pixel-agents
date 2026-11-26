# External Assets

Pixel Agents can load art that did not ship with it: furniture, characters and pets you made or downloaded. Each thing you add is an **external asset**, of one of three kinds:

- a **pack** — a folder holding any of `assets/furniture/`, `assets/characters/` and `assets/pets/` (see [Pack Structure](#pack-structure));
- **one furniture** — a single furniture's folder, its `manifest.json` and images, with no pack around it;
- **one image** — a single character sheet (`char_N.png`) or pet sheet (`pet.png`).

An external asset is either:

- **linked** — the office reads it where it lives on the machine it runs on, and never writes to it; or
- **imported** — the office keeps its **own copy**, in `~/.pixel-agents/imported-assets/` on that machine (one folder per import), so it can come from any device: a phone, a laptop browsing a cloud office. Removing an imported asset deletes the copy.

## The External assets tab

Open **Settings → External assets**.

- **Import Asset** copies any of the three into the office. In the browser, drop files or a folder anywhere on the tab, or press **Files** (pick a manifest and its images, or one image) or **Folder** (pick a whole folder, where the browser offers it; phones often don't — pick its files instead). The files are sent from the device you hold, with a progress line, and the office checks them exactly as it checks a linked path: only an asset that loads is kept, anything else is refused with the reason in place, and nothing is kept. In VS Code, **Import** opens the picker (a file or a folder) and copies what you pick. An import named as an earlier one (its folder name, below) asks **Replace it?** first; **Replace** swaps the old copy for the new one.
- **Link Asset** adds any of the three. In VS Code, **Add** opens a picker that takes a file or a folder (on Windows and Linux, where a dialog picks one or the other, it first asks which); in the browser (`npx pixel-agents`), type the full path on the host (`~/…` works) and press **Add**. What the path is is decided as it is added (see [What a path is](#what-a-path-is)); a path that is none of the three is refused, with the reason under the control, and nothing is saved. Its furniture appears in the layout editor's palette at once, its characters in the roster and its pets in the editor's Pets tab, in every office open on the host.
- **Reload All Assets** reads every asset again, so an edit to your files reaches the office without a restart. Each entry has its own **Reload** too.
- **Remove** forgets the entry. A linked asset's files stay exactly where they are. An imported asset's copy is deleted — the tab says so and asks **Delete** first. Furniture already placed from it shows as any furniture whose art is missing does.

Each entry shows:

- its name (a folder's name; an image's folder and file, as `whiskers/pet.png`) and **full path**, and what it is: **linked pack**, **linked furniture**, **linked image**, or **imported** pack, furniture or image;
- **what it gave the office**: how many furniture (pieces, not their orientations or on/off states), characters and pets, and a row of thumbnails of them (`+N` when there are more);
- **every problem the loader found** in it, one line each: a `manifest.json` that does not parse, an `interactive` block that was dropped (see below), an image of the wrong size for its manifest (or for a character or pet sheet), a missing image. The rest of the pack still loads. The same lines are written to the server's log;
- **Loaded nothing** when it gave nothing, with why: **Not found** (its files were moved or deleted, an unmounted drive), **Not readable** (permissions), or **Nothing recognised** (a pack whose subfolders were emptied). An entry keeps its kind, decided when it was added: one whose files go away stays listed, saying so, until you remove it — put them back and press **Reload**.

The list is saved in `~/.pixel-agents/config.json` (`externalAssets`) and loaded on every start, by VS Code and the standalone server alike. Asset directories saved by earlier versions are listed as linked packs. A view-only office (the standalone URL without its token) has no Settings: it sees the art, never the list, and cannot add or remove anything.

Later furniture with the same `id` replaces earlier furniture (the built-ins come first, then the external assets in the order they were added). Characters (`char_N.png`) are worn after the character profiles, asset by asset.

## Importing from another device

The browser office imports by sending the files to the machine the office runs on, over the same server it talks to (`POST /api/external-assets/import`). Only an office opened with its token can do it — the same as sending a file to a terminal; a view-only office has no Import. One import is at most 50 MB and 2000 files.

What is sent is decided like a linked path: loose files (a `manifest.json` with its images, or one `char_N.png` / `pet.png`), or one folder sent whole (a furniture's folder, a pet's folder, or a pack's folder holding `assets/…`). The folder the office keeps it in is named after the asset, in lower case with only letters, digits, `_` and `-`: a furniture or a pet by its manifest's `id`, a pack by the folder you sent (a pet with no manifest too), a loose character sheet by its file name (`char_4`), a `pet.png` picked on its own in VS Code by the folder it is in. Sending an asset by a name already kept asks before replacing it.

A path inside an import that would leave it (`..`, an absolute path, a drive letter, a backslash) refuses the whole import, as does a body that holds more or fewer bytes than its list says. In VS Code, a picked folder holding a symbolic link is refused: only plain files are copied.

## What a path is

When you add a path, the office looks at it once and records what it is:

| The path is                                                                  | It is linked as |
| ---------------------------------------------------------------------------- | --------------- |
| a folder holding `assets/furniture/`, `assets/characters/` or `assets/pets/` | a pack          |
| a folder holding a `manifest.json` (and its images)                          | one furniture   |
| a PNG named `char_N.png` that is a character sheet (128×96, or 112×96)       | one image       |
| a PNG named `pet.png` that is a pet sheet (96×96, at most 512 KB)            | one image       |

Anything else is refused with the reason: a path not found or not readable, a folder holding none of these, a file that is not a PNG, a PNG named otherwise (rename it `char_N.png` or `pet.png` to say which it is), a sheet of the wrong size for its name. A pet's own folder (a `manifest.json` beside a `pet.png`) is refused too: link its `pet.png`.

A furniture folder whose manifest does not parse is still linked, with the problem on its entry, so you can fix it and press **Reload**, as in a pack.

### One furniture

```
my-lamp/
  manifest.json
  MY_LAMP.png
```

Exactly one item of a pack's `assets/furniture/` folder, on its own: the same `manifest.json` (see [Manifest Format](#manifest-format)), the same images, the same `interactive` block and checks. Problems are reported under the folder's name.

### One image

```
sheets/
  char_0.png          ← a character sheet
whiskers/
  pet.png             ← a pet sheet
  manifest.json       ← optional: { "id": "my-cat", "name": "Whiskers" }
```

A character sheet is any `char_N.png` (the number does not matter on its own). A pet takes its name from a `manifest.json` beside its `pet.png` when one names it (as in a pack's pet folder), else from the folder it is in (`whiskers` above). After it is linked, an edit to the image reaches the office on **Reload**; one changed to the wrong size is still read, with the problem on its entry, as in a pack.

## Pack Structure

A pack must follow this structure:

```
my-assets/
  assets/
    furniture/
      MY_CHAIR/
        manifest.json
        MY_CHAIR.png
      MY_DESK/
        manifest.json
        MY_DESK_FRONT.png
        MY_DESK_SIDE.png
    characters/
      char_0.png
      char_1.png
    pets/
      my-cat/
        manifest.json
        pet.png
```

Any of the three subfolders may be left out. Each furniture item gets its own subfolder containing a `manifest.json` and one or more PNG sprite files. The folder name doesn't matter — the `id` field in the manifest is what identifies the item. A character is a `char_N.png` character sheet (128×96: 8 frames of 16×32 per row, rows down, up, right; a 112×96 sheet from before the seated frame still loads). A pet is a folder holding `manifest.json` (`{ "id": "my-cat", "name": "Whiskers" }`) and `pet.png` (96×96, at most 512 KB).

## Manifest Format

### Simple asset (single sprite, no rotation)

```json
{
  "id": "MY_ITEM",
  "name": "My Item",
  "category": "decor",
  "type": "asset",
  "file": "MY_ITEM.png",
  "width": 16,
  "height": 16,
  "footprintW": 1,
  "footprintH": 1,
  "canPlaceOnWalls": false,
  "canPlaceOnSurfaces": false,
  "backgroundTiles": 0
}
```

### Rotation group (2-way)

```json
{
  "id": "MY_DESK",
  "name": "My Desk",
  "category": "desks",
  "type": "group",
  "groupType": "rotation",
  "rotationScheme": "2-way",
  "canPlaceOnWalls": false,
  "canPlaceOnSurfaces": false,
  "backgroundTiles": 1,
  "members": [
    {
      "type": "asset",
      "id": "MY_DESK_FRONT",
      "file": "MY_DESK_FRONT.png",
      "width": 32,
      "height": 32,
      "footprintW": 2,
      "footprintH": 2,
      "orientation": "front"
    },
    {
      "type": "asset",
      "id": "MY_DESK_SIDE",
      "file": "MY_DESK_SIDE.png",
      "width": 16,
      "height": 32,
      "footprintW": 1,
      "footprintH": 2,
      "orientation": "side"
    }
  ]
}
```

### Rotation group (3-way with mirrored side)

Use `"rotationScheme": "3-way-mirror"` and add `"mirrorSide": true` to the side member — the engine auto-generates the mirrored left variant so you only need one side sprite.

```json
{
  "id": "MY_CHAIR",
  "name": "My Chair",
  "category": "chairs",
  "type": "group",
  "groupType": "rotation",
  "rotationScheme": "3-way-mirror",
  "canPlaceOnWalls": false,
  "canPlaceOnSurfaces": false,
  "backgroundTiles": 0,
  "members": [
    {
      "type": "asset",
      "id": "MY_CHAIR_FRONT",
      "file": "MY_CHAIR_FRONT.png",
      "width": 16,
      "height": 16,
      "footprintW": 1,
      "footprintH": 1,
      "orientation": "front"
    },
    {
      "type": "asset",
      "id": "MY_CHAIR_BACK",
      "file": "MY_CHAIR_BACK.png",
      "width": 16,
      "height": 16,
      "footprintW": 1,
      "footprintH": 1,
      "orientation": "back"
    },
    {
      "type": "asset",
      "id": "MY_CHAIR_SIDE",
      "file": "MY_CHAIR_SIDE.png",
      "width": 16,
      "height": 16,
      "footprintW": 1,
      "footprintH": 1,
      "orientation": "side",
      "mirrorSide": true
    }
  ]
}
```

## Field Reference

### Root fields (all manifests)

| Field                | Type                   | Description                                                                            |
| -------------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| `id`                 | string                 | Unique identifier. Must be unique across all loaded assets                             |
| `name`               | string                 | Display name shown in the palette                                                      |
| `category`           | string                 | Palette category: `desks`, `chairs`, `electronics`, `storage`, `decor`, `misc`, `wall` |
| `type`               | `"asset"` \| `"group"` | Single sprite or grouped (rotation/state/animation)                                    |
| `canPlaceOnWalls`    | boolean                | Whether the item can be placed on wall tiles                                           |
| `canPlaceOnSurfaces` | boolean                | Whether the item can be placed on top of desk surfaces                                 |
| `backgroundTiles`    | number                 | Number of floor tiles the sprite extends below its footprint (for tall sprites)        |

### Asset-only fields

| Field        | Type   | Description                              |
| ------------ | ------ | ---------------------------------------- |
| `file`       | string | PNG filename relative to the item folder |
| `width`      | number | Sprite width in pixels                   |
| `height`     | number | Sprite height in pixels                  |
| `footprintW` | number | Footprint width in tiles (1 tile = 16px) |
| `footprintH` | number | Footprint height in tiles                |

### Group fields

| Field            | Type                                       | Description                      |
| ---------------- | ------------------------------------------ | -------------------------------- |
| `groupType`      | `"rotation"` \| `"state"` \| `"animation"` | How members relate to each other |
| `rotationScheme` | `"2-way"` \| `"3-way-mirror"` \| `"4-way"` | Rotation variants available      |
| `members`        | array                                      | Child assets or nested groups    |

### Member orientation values

`"front"`, `"back"`, `"side"`, `"left"`, `"right"`

## Interactive furniture (`interactive` block)

Furniture can also say how it takes part in the office, with one optional `interactive` block at the root of its manifest. It works the same for bundled furniture and for yours; the bundled PC (`assets/furniture/PC/manifest.json`) is built entirely on it. Every part is optional, so a label-only or reaction-only piece is valid; furniture with no block is plain furniture.

```json
"interactive": {
  "agentUse": "workstation",
  "label": {
    "name": "PC",
    "lines": [
      { "when": "panelInUse", "text": "Shell in {panel}" },
      { "when": "agentSeated", "text": "{agent} works here" },
      { "when": "free", "text": "Free" }
    ]
  },
  "panel": "terminal",
  "states": [{ "state": "on", "when": ["agentWorking", "panelInUse"] }]
}
```

| Part       | Values              | What it does                                                                                                                                                                                                                                                                       |
| ---------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agentUse` | `"workstation"`     | Agents work here: a seat whose desk holds this piece (screen facing the seat, within reach) is paired with it, and agents are seated at it as at a PC                                                                                                                              |
| `label`    | `{ name, lines? }`  | The Furniture label shown while the piece is hovered (or, on a phone, tapped once): the **first** line whose `when` holds, alone — one line at most. With no line holding, the `name` instead                                                                                      |
| `panel`    | `"terminal"`        | What a click opens, a panel the office provides. Without a panel the piece can be hovered but offers nothing to click (no pointer cursor)                                                                                                                                          |
| `states`   | `[{ state, when }]` | Which declared state the piece shows: the first rule whose `when` holds wins; with none holding, the usual sprite. `state` must be a state the manifest declares (a member's `"state"`, e.g. `"on"`); a piece with no art for it in its current orientation keeps its usual sprite |

**Conditions** (`when`: one condition, or a list where any one holding is enough) are a closed set of facts the office holds about a piece:

- `agentWorking` — an agent is working at it (active, sitting in its paired seat and typing; walking there or resting in the chair between turns doesn't count)
- `agentSeated` — an agent's seat is its paired seat, whether it is working or idle between turns (the desk is that agent's)
- `panelInUse` — its panel is in use (for `terminal`: the piece has a live PC shell)
- `free` — no agent seated at it and its panel not in use

**Placeholders** in a label line: `{agent}` (the agent working at it, else the one seated at it — its Nickname, else its character's name, else its Directory) only on a line shown on `agentWorking` and/or `agentSeated` alone, and `{panel}` (a PC shell's Directory, or `Home`) only on a line shown on `panelInUse` alone.

**What a click on a `terminal` piece opens**, in order: its live PC shell; else the terminal of the agent working at it; else a new PC shell — the user's login shell on the host — in the Directory mapped to the Area the piece stands in (several: a small selector over the piece asks which; none: the home folder, in VS Code the first workspace folder). Only the Directories the office lists count: with Settings → Show host Directories off (the default), the host's own folder is neither offered nor picked. Clicks do nothing while the layout editor is open, and a read-only office offers none.

**Validation**: the block is checked once, where manifests are read (bundled furniture and external assets alike). An unknown key, agent use, panel, condition or placeholder, a state the furniture doesn't declare, or a misplaced placeholder drops the whole block with a `[Furniture] <id>: interactive block dropped (…)` warning in the log and on the pack's entry in the External assets tab, and the furniture loads as plain furniture — never removed from the catalogue.

**Migrating from earlier versions**: before the `interactive` block, every `electronics` piece paired with seats and turned on while its agent worked, by its category alone. That rule is gone: only a block makes a piece a workstation. To keep an existing laptop or monitor with on/off art working as before, add

```json
"interactive": {
  "agentUse": "workstation",
  "states": [{ "state": "on", "when": "agentWorking" }]
}
```

Until it has one, an `electronics` piece with states and no block loads as plain furniture, with a `[Furniture] <id>: electronics no longer pair with seats by category …` warning in the log.

## Using Third-Party Asset Packs

If you have a pixel art asset pack (such as **[Office Interior Tileset (16x16)](https://donarg.itch.io/officetileset)** by [Donarg](https://donarg.itch.io/) — highly recommended), you'll need to slice the tileset into individual PNGs and create a `manifest.json` for each item.

The manifest format is simple enough that an AI assistant like Claude Code can generate them for you — just describe your sprites or share the PNGs and ask it to write the manifests.

The `scripts/asset-manager.html` in this repo also provides a visual editor for creating and editing manifests.
