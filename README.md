# Beads Board

A macOS desktop app for [Beads](https://github.com/steveyegge/beads) (`bd`), the
dependency-aware issue tracker built for coding agents. It runs
[beads-ui](https://github.com/mantoni/beads-ui) in its own window instead of a
browser tab, and adds:

- **A Graph tab:** pick one epic and see its child issues as a dependency graph
  (arrow = blocks). It updates live; click a box to open the issue.
- **Live refresh with the Dolt backend:** edits made by `bd` or by agents show
  up within a couple of seconds, with no reload.
- **Colorblind-safe graph colors**, from GitHub Primer's colorblind themes (see
  [the palette](#graph-colors)).
- **One window for every project:** it registers all your beads workspaces at
  launch, and you switch between them from bdui's workspace picker.

## Requirements

- macOS (Apple Silicon or Intel)
- Node.js 22 or newer, to build
- `bd` installed and on your shell's `PATH`

## Install

```sh
git clone <this repo> beads-board
cd beads-board
npm run install-app      # builds and copies "Beads Board.app" to ~/Applications
```

Run `npm run install-app` (or `npm start`) rather than a bare `npm install`
first: the build packs `beads-ui/` into `beads-ui.tgz`, which the app depends
on, so that file has to exist before dependencies are installed.

The app isn't code-signed. The first time, open it with **right-click > Open**
in Finder and confirm. After that it opens normally.

## Tell it where your beads are

On first launch, choose one of these from the **File** menu:

- **Add Workspace…**: a folder that has a `.beads/` directory.
- **Add Folder to Scan…**: a parent folder; every direct child with a `.beads/`
  directory is added (for example `~/code`).

Both are saved to `~/.config/beads-board/config.json`, which you can also edit
by hand (**File > Open Config File**):

```json
{
  "scan": ["~/code"],
  "workspaces": ["~/notes/planning"]
}
```

New projects are picked up at the next launch, or right away with
**View > Rescan Workspaces** (Cmd+Shift+R).

## Good to know

- **The bdui server keeps running after you quit the app.** That is on purpose,
  so the `bdui` command line keeps working. Stop it with `bdui stop`, or with
  `pkill -f beads-ui/server` if you don't have `bdui` installed globally.
- After updating the app, quit it, stop the server, and relaunch. Otherwise the
  old server keeps serving the old version.
- Port: `BEADS_BOARD_PORT` (default `3000`). `bd` location: `BD_BIN` (default:
  found on your login shell's `PATH`).

## Graph colors

Status is told apart mainly by lightness, and each box repeats it with an
icon and border, so the graph never relies on hue alone. Only blue and orange
carry color, the pair Primer's colorblind themes use in place of green and red.

| Status | Box | Icon |
|---|---|---|
| open | light (tan in dark mode) | ○ |
| in progress | solid blue, white text, thick border | ◐ |
| blocked | orange border and tint, thick border | ● |
| closed | blacked out, dim text | ✓ |
| deferred | light purple, dashed border | ❄ |
| outside the epic | no fill, dotted border | |

## How it fits together

```
Beads Board.app
 ├─ main.js       Electron window + launcher: finds bd, registers workspaces,
 │                starts the bdui server
 └─ beads-ui/     fork of mantoni/beads-ui (the server and web UI), bundled
                  into the app at build time
```

`beads-ui/` is a [git subtree](https://www.atlassian.com/git/tutorials/git-subtree)
of mantoni/beads-ui with these changes:

- `app/views/graph.js`: the Graph tab, and the `epic-children` subscription in
  `server/list-adapters.js` that feeds it (`bd children <epic> --json`)
- `server/watcher.js`: Dolt refresh. Dolt writes several levels below `.beads/`
  and touches files even on reads, so the watcher polls the contents of
  `noms/manifest`, which change only on writes.

To pull in a newer upstream beads-ui:

```sh
git subtree pull --prefix beads-ui https://github.com/mantoni/beads-ui main --squash
```

## Develop

```sh
npm start                          # build the UI and run the app without packaging
cd beads-ui && npm test            # beads-ui's own test suite
```

## License

MIT. `beads-ui/` is © Maximilian Antoni, also MIT (`beads-ui/LICENSE`).
