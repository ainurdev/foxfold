# Foxfold

A [Sine](https://github.com/CosmoCreeper/Sine) mod that adds **Sidebery-style
workspaces** to Firefox's native vertical tabs. Each workspace has its own
pins, tabs and folders. Foxfold manages tab visibility, so leave
Sidebery disabled. The built-in appearances run without Natsumi.

[Install or update](#install-or-update) ·
[Home and Welcome](#foxfold-home-and-welcome) · [Script API](#script-api-binffws) ·
[Develop](#develop)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-porcelain-dark.webp">
  <img src="docs/images/hero-porcelain-light.webp" alt="Firefox with the Porcelain look: a lake illustration above the tab list, shortcuts for a calendar, a shared-screen call and playing music, a nested Norway trip folder, and the workspace dock at the bottom">
</picture>

Porcelain Light, Graphite Dark and Copper Dark:

![Three sidebars side by side. Porcelain Light has a mountain lake header and a workspace dock at the bottom. Graphite Dark has a workspace rail on the left and All, Loaded and Sleeping filters. Copper Dark has the workspace strip on top and tab counts at the bottom](docs/images/looks.webp)

| Live Tabs and super-pins | Nested tabs |
|---|---|
| <img src="docs/images/live-tabs.webp" alt="A super-pinned calendar, a call sharing the screen with camera and microphone on, and a playing music tab, all above the pinned tabs"> | <img src="docs/images/nested-tabs.webp" alt="A Release 2.4 folder with two tabs nested under a pull request, and a sleeping tab marked with a moon"> |
| Calls and music stay in reach from every workspace, next to the tabs you super-pin | Links open under the page they came from, in folders too. Moons mark sleeping tabs |

Switching workspaces, in Copper Light:

![The same window in the Personal, Development and Photography workspaces: tabs and pins change, the super-pinned calendar, the call and the music stay](docs/images/switch-workspaces.webp)

## Install or update

One command sets up Sine and Foxfold, and the same command updates Foxfold.

**Linux and macOS**, in a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/ainurdev/foxfold/main/install.sh | bash
```

**Windows**, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/ainurdev/foxfold/main/install.ps1 | iex
```

You can read [install.sh](install.sh) and [install.ps1](install.ps1) first. On
Linux without `curl`, use `wget -qO-` in place of `curl -fsSL`. Linux also needs
`unzip`, `bsdtar` or `python3`. macOS and Windows need nothing extra.

1. The script asks for a profile. Open `about:profiles` in Firefox and copy the
   **Root Directory** of the one you want. A new profile has to be opened once first.
2. Quit Firefox. The script waits while the profile is in use.
3. It lists what it will change. Nothing changes until you type `y`.
4. If Firefox's own folder is protected, your system asks for permission:
   `sudo` on Linux and macOS, a permission window for PowerShell on Windows.
5. Open Firefox with that profile, right-click the tab strip and choose
   **Turn on Vertical Tabs**. Looks are in `about:preferences#workspaces`.

Disable Natsumi and Sidebery if you use them.

### What the script does

- Firefox needs a startup hook to load Sine. If it's missing, the script adds
  Sine's `config.js` and `defaults/pref/config-prefs.js` to the Firefox folder
  recorded in the profile. Other profiles are unaffected unless they have Sine too.
- If the profile has no Sine, it adds version 2.3.3 in `chrome/utils` and
  `chrome/JS`. An existing Sine is kept as it is.
- It adds or replaces `chrome/sine-mods/sine-workspaces` and that one entry in
  `mods.json`. Your workspaces, rules, look, other mods and `chrome` files stay.
  Foxfold is turned back on if you had disabled it in Sine.
- The previous mod and `mods.json` go to `foxfold-backups/` in the profile. To
  go back, quit Firefox and move them into `chrome/sine-mods`.
- It asks Firefox to rebuild its startup cache at the next start.

These are the steps of Sine's [manual installation](https://github.com/sineorg/docs/blob/main/src/installation.md).
Sine's own installer is a window without a command-line mode, so the script
doesn't use it. Sine's files come from its GitHub releases and must match the
SHA-256 digests in the script. Foxfold comes from this repository's `main`
branch over HTTPS. Its contents are checked for completeness, not against a digest.

The script stops without changing the profile if Firefox is open, a download is
wrong, `mods.json` is damaged, a folder is a link, or Firefox already has another
`config.js` or script loader.

### If something goes wrong

- **Snap, Flatpak, Nix and Microsoft Store Firefox** can't take the hook, because
  their program folder is read-only. Use Mozilla's build or a distribution package.
- **macOS refuses to change Firefox**: allow your terminal in **System Settings →
  Privacy & Security → App Management** and run the command again.
- **Foxfold is gone after a Firefox update or reinstall**: the hook may have been
  removed. Run the command again.
- **Foxfold is gone after a restart**: Sine updates itself after the first starts,
  and closing Firefox during that can leave Sine incomplete. Run the command
  again to repair it. Those updates are Sine's own and can include prereleases.

A full install with a real Firefox has only been run on Linux. The scripts
haven't been run on macOS or Windows yet. Their [tests](tests/test_install.py)
use fake profiles and Firefox folders. They have run on Linux only, with the
bash version macOS ships and with PowerShell 7.

## Install by hand

You need `bash`, `rsync`, `jq`, `node` and `python3`. Get the files with Git

```sh
git clone https://github.com/ainurdev/foxfold.git
cd foxfold
```

or download [the ZIP](https://github.com/ainurdev/foxfold/archive/refs/heads/main.zip),
which unpacks to `foxfold-main`. Run the commands below from that folder.

Open `about:profiles` in the Firefox instance you want to change. Copy the
**Root Directory** of the target profile. For a built-in appearance, disable
Natsumi if present and keep Sine enabled. Close that Firefox instance first.

### Fresh Linux profile

Sine has a browser startup hook and a separate loader in each profile. If the
same Firefox installation already runs Sine in another profile, open the new
profile once and close it, then run

```sh
./deploy.sh --setup-sine "/absolute/path/to/your/firefox/profile"
```

This checks the startup hook in the Firefox installation identified by
`compatibility.ini`. It downloads the official [profile bootloader](https://github.com/sineorg/bootloader/releases/tag/v0.1.4)
and [Sine engine](https://github.com/CosmoCreeper/Sine/releases/tag/v2.3.3),
verifies their SHA-256 digests, installs them under `chrome/utils` and
`chrome/JS`, then installs Foxfold. Existing loaders are never overwritten.
An empty `chrome/sine-mods` directory alone cannot load the mod. If Firefox
lacks the startup hook, follow the [Sine installation guide](https://github.com/sineorg/docs/blob/main/src/installation.md)
first. No other profile is needed as a source.

### Profiles already running Sine, and updates

```sh
./deploy.sh "/absolute/path/to/your/firefox/profile"
```

The script works offline. It runs the static checks, syncs the mod and updates
its entry in `mods.json`. It preserves `config/workspaces.json` and replaces any
other local edits inside the installed mod directory. Start that profile again
to load the updated browser hooks. If necessary, right-click the tab strip and
choose **Turn on Vertical Tabs**. Expand the sidebar and open
`about:preferences#workspaces`. The installer leaves Natsumi and other mods alone.
To return to your previous Natsumi setup, choose **Follow Firefox**,
re-enable Natsumi in Sine and restart Firefox.

### Coming from Sine Workspaces

Foxfold is the new name of Sine Workspaces, which lived in
[mpourismaiel/dotfiles](https://github.com/mpourismaiel/dotfiles). Get this
repository as a new folder, since pulling the old one won't switch to it, and
run the update command above. It replaces the old mod in place. Workspaces,
rules, tabs, nested trees, super-pins, snapshots and settings stay.

If you never picked a look, the sidebar changes from **Follow Firefox** to
**Porcelain Light**. Pick **Follow Firefox** under **Settings → Foxfold** to
change it back.

These names keep `sine-workspaces` on purpose, because existing profiles and
scripts depend on them:

- the key in `mods.json` and the folder `chrome/sine-mods/sine-workspaces/`
- `chrome://sine-workspaces/` and `about:preferences#workspaces`
- the `sine-workspaces.*` preferences and the workspace data saved with each tab
- `<profile>/sine-workspaces-ipc/`, `<profile>/sine-workspaces-snapshots/` and
  the `ffws` command

### Without `deploy.sh`

`deploy.sh` needs a Unix shell. On Windows, use the PowerShell command above. By
hand, with Firefox closed and Sine already
running in the profile, back up `chrome\sine-mods\mods.json` and then

1. copy everything inside `mod` into `chrome\sine-mods\sine-workspaces`,
   keeping the `config` folder that is already there
2. set the `sine-workspaces` key of `mods.json` to the contents of
   `mod.entry.json`, leaving the other keys alone. Save it as UTF-8 without a BOM

These steps haven't been run on Windows yet.

## Appearance

Enable vertical tabs and expand the sidebar. Open **Firefox Settings →
Foxfold** (`about:preferences#workspaces`) for previews and workspace editing. You can also
right-click a workspace icon and choose **Appearance**, or use the controls
at the top of **Manage workspaces…**. Appearance changes apply immediately across this
profile. Switching looks leaves unsaved workspace edits alone.

- **Porcelain Light** is the default. It has a light sage frame and a mountain
  lake. **Porcelain Dark** uses deep green and a moonlit landscape. Both put
  the workspace dock at the bottom. Click the sidebar icon on the illustration
  for reading mode. The page expands up to the slim rail, even after you resize
  the sidebar. Click the same button at the top of the rail to bring back the
  tab list at its previous width. Reading mode is local to the window.
- **Copper Light** and **Copper Dark** put the workspace strip above the pins. Click the loaded or
  sleeping count in the footer to open a list. Click it again to return.
- **Graphite Light** and **Graphite Dark** have a separate workspace rail, compact rows and **All**,
  **Loaded** and **Sleeping** filters. The rail scrolls if necessary.
- **Follow Firefox** uses Firefox’s layout and colors and keeps the workspace
  controls, tab guides and container indicators.

The default only applies while no look is saved. Foxfold never changes a look
you picked, **Follow Firefox** included.

### Porcelain sidebar images

With Porcelain Light or Dark selected, open **Settings → Foxfold → Sidebar
image**. **Apply to** starts at **All workspaces**. Pick a workspace there
to give it its own picture. For a shortcut, open **••• → Sidebar image…**
on the header. This starts with the current workspace selected. **Use shared
image** returns that workspace to the shared picture, color and lighting.

The gallery groups the drawings by subject.

- **Nature** includes Mountain lake (the default) and West light.
- **Alan Wake** includes The causeway, The old gate and Still water.
- **Dota 2** includes Mid lane, Radiant Ancient and Roshan’s pit.
- **General** includes Fox hollow.

**Image color** follows the sidebar’s color scheme until you pick Original,
Ocean, Iris, Rose or Sand. **Image lighting** follows Porcelain Light or Dark
until you choose Light or Dark yourself. For example, you can keep The
causeway at night in Sand while the rest of the sidebar stays light blue.
These settings apply immediately across windows and survive a restart.

**Choose image…** adds a picture Firefox can open to **My images**. Foxfold
saves a still WebP copy in the profile’s `sine-workspaces-porcelain/` folder.
It fits the picture to the header, cropping the edges as needed. Your picture
starts in its original colors. Lighting sets the text and shading over it.
Nothing is sent to a server. **Remove** in Settings deletes the saved copy
and clears choices that used it. The original file stays where it was.

### Sidebar controls

All six built-in looks include **Find a tab**, a new-tab button and a moon beside
unloaded tabs. Pins wrap as the sidebar narrows. A filter lists matching
tabs in the current workspace, including folded children. Choosing a
result opens that tab and reveals its ancestors. Filtering alone won't
load tabs. In Copper and Porcelain, open **Parked branches** to see
folded branches with sleeping roots. Pick one to expand it without loading it.
The original rows keep their native order for dragging and shortcuts.

### The ••• menu

Click **•••** beside the workspace name in any built-in look. Pick a color
circle to change the current appearance, or click its light or dark
counterpart, such as **Porcelain Dark**. Both save straight to your
preferences. Each mode keeps its own color, so the counterpart opens in the
one you last chose for it. **All appearance options** opens the full list of
looks, fonts, container indicators and Live Tabs. Tab search, unloading,
snapshots, settings and Manage are below the divider and act on the current
workspace. Right-click any workspace icon for the same commands there.

Left and right arrows pick a color. Up, down and Tab move through the rows.
Escape closes the menu and returns to the button. A click elsewhere, a
workspace switch or resizing the Firefox window also closes it. A page that
changes size on its own, such as Manage, leaves it open.

### Switching motion

Pins, folders and tabs slide in from the side of the workspace you chose:
from the right for a later one, from the left for an earlier one. The title and
count rise into place. This also applies to **Follow Firefox**, shortcuts
and jumps from search. Any tab to select is selected before the motion starts. Only
rows on screen move, the last one starts within 240 ms, and a new switch or a
drag cancels the rest. The page, search field, Live Tabs, super-pins and dock
stay still. Your system’s reduced motion setting turns it off.

### Colors and fonts

Choose **Original**, **Ocean**, **Iris**, **Rose** or **Sand** under
**Color scheme**. Each built-in light and dark appearance saves its choice
separately. For example, you can keep Porcelain Light in Rose and Porcelain
Dark in Ocean. **Follow Firefox** leaves colors to Firefox.

**Workspace font → Follow theme** starts on. Turn it off to choose a family
and a size from 12 to 18 px. The first custom setting is Inter at 14 px.
The other choices are System, IBM Plex Sans, Noto Serif and JetBrains Mono.
Firefox uses locally installed fonts and falls back to a system face if a
family is missing. The sample in Settings updates as you make changes.

The custom font applies across layouts to vertical tab titles, folders,
workspace controls, search, dialogs and Manage. Larger sizes give tabs
more height. Porcelain keeps its serif workspace title and only follows the
size. Narrow sidebars compact secondary controls to keep labels
readable. Web pages and the address bar keep their own fonts. Turning
**Follow theme** back on preserves the last custom family and size for later.

### Pinned tabs

**Settings → Foxfold → Pinned tabs** previews each style using the current
palette. **Framed** uses the search field’s surface with a subtle border.
**Filled** uses a tint of the theme accent. Both distinguish hover, selection
and unloaded tabs. **Minimal** keeps the previous look. The container
indicator is independent of these choices.

The default is six framed squares per row. Choose two to eight columns.
The squares resize with the sidebar and fill the same width as regular
tabs. A partial row starts at the first column and keeps the same tile size.
**Minimum tile size** controls when the grid wraps to fewer columns. It
defaults to 32 px and respects previously saved tile sizes as minimums.
The collapsed sidebar and reading mode use one column. Choose **Firefox
layout** to use Firefox’s automatic widths.

### Live Tabs and super-pins

Right-click a tab and choose **Super-pin tab** to put a shortcut above the
media rows in every workspace in this window. This also works for a
multi-selection, an ordinary pin or a sleeping tab. The original stays in
place. Click the shortcut to visit it, or click the pushpin to remove the
shortcut. You can also right-click the original and choose **Remove super-pin**.

Super-pins follow their tabs through workspace moves and session restore.
They stay visible when automatic Live Tabs are off. If a super-pinned tab
starts a call or plays audio, its shortcut shows the activity in place.

Every shortcut shows the same icon as its tab and follows it when the icon
changes. That includes SVG favicons and the colored initial or borrowed PNG
described under [Short names and sleeping tab icons](#short-names-and-sleeping-tab-icons).
Shortcuts never request an icon from the site or wake a sleeping tab.

The expanded vertical sidebar shows one shortcut per live tab across the
current window’s workspaces. Screen sharing comes first, followed by camera,
microphone and audio. Click a shortcut to reveal its original tab, even in a
folded branch or collapsed folder. Click the speaker to mute playback without
leaving your workspace. This keeps your microphone and camera unchanged.

A tab that has played audio keeps its shortcut when you pause it, mute it or
the audio ends, so the list doesn't jump. The row loses its live color, reads
**Paused**, **Not playing** or **Muted** (narrow sidebars show this in the tooltip), and
keeps its place when playback resumes. Its **×** takes the speaker's place and
dismisses the shortcut only: the tab stays open and as it is, and the shortcut
returns the next time the tab plays. Closing or unloading the tab also removes
it. Super-pins and super-bookmarks keep their own button instead. Firefox
forgets which tabs have played when it restarts, and a tab moved to another
window starts over there.

Opening another site in the tab removes the shortcut too, and it comes back only
when the tab plays again. The next video, a playlist, a reload and any other page
of the same site keep it. Subdomains count as the same site, so
`music.example.com` and `www.example.com` are one. A new tab page and Foxfold Home
count as another site. Players and ads inside the page don't count, nor do
downloads and loads you cancel. A super-pin or super-bookmark stays on another
site, but removing it there leaves no paused shortcut behind.

**Pause and play.** The button beside the speaker pauses the tab's media and
resumes it, without visiting the tab. It uses the same Firefox controls as the
media keys, so it works for ordinary video and audio, players embedded from
another site included. Rows don't show it for clips shorter than about three
seconds, sound a page generates itself (Web Audio, as in many games) and live
streams such as the voices in a call. A tab that uses your camera, microphone
or screen never shows it.

**Tab volume.** Rest the pointer on the speaker to open a slider for that tab
alone, from 5% to 100%. With the keyboard, focus the speaker and press
<kbd>↓</kbd>, then use the arrow keys and <kbd>Esc</kbd>. A right-click opens
it too. Clicking the speaker still mutes. The volume is relative to the page's
own slider, which keeps working: 50% here and 60% on the page play at 30%. It
holds for the next video and the next page in the tab, and a lowered row reads
**Playing at 50%**.

Firefox has no volume per tab, so Foxfold turns down the page's audio and video
elements. It can't reach Web Audio or a player that a page keeps outside its
document. The slider then says the sound can only be muted. A page that reads
its volume back sees the lowered value, so its own slider may show less than
you chose. Foxfold runs this code only in tabs whose volume you open, and it
sends nothing about the page anywhere. The volume stays with the tab when it is
unloaded or moved to another window. Closing the tab or restarting Firefox
forgets it.

The list scrolls when busy and disappears when empty. A divider separates
shortcuts from visible pins only when both are present. Collapsed sidebars
and reading mode keep the compact tab badges.

In **Settings → Foxfold → Live Tabs**, choose **All media** (default),
**Camera, mic and screen** to omit audio-only and paused tabs, or **Off** to keep just
the regular indicators. The same choices appear in the workspace
**Appearance** menu and **Manage workspaces…**.

### Super-bookmarks

A super-bookmark is a super-pin that stays after its tab closes. Right-click a
tab, open **Super-bookmark tab** and choose **Show in every workspace** or
**Show only in** the tab's workspace. The shortcut joins the super-pins
with a bookmark icon. Closing the tab leaves a dashed row marked **Not open**.
Click it to bring the page back in the bookmark's workspace and container.

Right-click a bookmark for its options.

- **Go to tab**, **Open** or **Open in background**, and **Close tab, keep bookmark**.
- **Back to bookmarked page** reloads the saved address after the tab has
  wandered. **Bookmark this page instead** saves the page the tab shows now.
- **Rename…** sets a name. Clear it to follow the page title again.
- **Show in every workspace** or **Show only in** one. A workspace bookmark
  is hidden everywhere else, and its tab still appears in Live Tabs when it plays.
- **Workspace** moves the bookmark, with its tab when open. **Container**
  chooses where it opens. An open tab is reopened there and loses its history.
- **Move up**, **Move down** and **Move to top** order the shortcuts. The
  bookmark icon or **Remove super-bookmark** removes one. Removing a closed
  bookmark asks first.

Super-bookmarks and super-pins share one order. Drag a shortcut up or down to
move it, or focus it and press <kbd>Alt</kbd>+<kbd>↑</kbd> or
<kbd>Alt</kbd>+<kbd>↓</kbd>. <kbd>Esc</kbd> cancels a drag. A super-pin has
the same **Move** commands on right-click, with **Keep after closing
(super-bookmark)**, which keeps its place. A bookmark's place is shared by
every window. A pin's place stays with its tab. Automatic Live Tabs follow
below in their own order.

A bookmark follows its tab to another workspace or container. A tab holds
one bookmark, and a bookmark replaces that tab's super-pin. Only web and file
addresses can be bookmarked. The list is `<profile>/sine-workspaces-super-bookmarks.json`,
shared by every window and kept across redeployment. Treat it as private
browsing data. Private windows neither show nor create super-bookmarks.

### Tab and page details

Inactive vertical tabs fade their icons and titles until you hover or select
them. Unloaded tabs fade a little more. Only parent tabs reserve space for
a chevron. These details also apply to **Follow Firefox**.

Playing tabs have a blue speaker. Click it to mute or unmute as usual.
Live microphone (amber), camera (purple) and screen, window or tab sharing
(red) each get a separate icon, even on the selected tab. Muted audio and
paused devices lose their live highlight. Pinned tabs and narrow rows use
small corner badges.

Other workspaces show their highest-priority activity on the workspace
button. Hover for the full list. To jump to the source, press
**Ctrl+Shift+F** and search for **playing audio**, **microphone**,
**camera** or **sharing screen**. The search includes folded tabs.

- **Container indicator** uses a **Left line** on ordinary tabs and a short
  underline below pinned icons. **Gradient** fades the container color from
  the left near the favicon and centers a soft tint behind pinned icons.
  **Circle** places a solid disk in the container color behind the favicon,
  extending 3 px on each side. The circle fades on unloaded tabs.
  Tabs outside a container stay untinted. Forced colors keep the line.
- **Round website corners** is off by default. Turn it on to inset single
  pages and round both panes of a split separately. Firefox keeps its native
  divider and active pane outline. Fullscreen suspends the custom corners.

These settings are Firefox profile preferences, separate from `workspaces.json`.

- `sine-workspaces.appearance` accepts `native`, `copper-light`, `copper`,
  `graphite-light`, `graphite`, `porcelain` or `porcelain-dark`. Without it,
  or with an unknown ID, Foxfold uses `porcelain` (Porcelain Light). Existing
  IDs keep their original light or dark mode.
- `sine-workspaces.palette.<appearance>` stores `ocean`, `iris`, `rose` or
  `sand`. Choosing Original clears the override for that appearance.
- `sine-workspaces.font.follow-theme` is a boolean. `sine-workspaces.font.family`
  stores `system`, `inter`, `plex`, `serif` or `mono`. `sine-workspaces.font.size`
  is an integer in pixels.
- `sine-workspaces.container-indicator` accepts `line`, `gradient` or `circle`.
  `sine-workspaces.rounded-websites` is a boolean.
- `sine-workspaces.live-tabs` accepts `all`, `capture` or `off`.
- `sine-workspaces.pins.style` accepts `framed`, `filled` or `minimal`.
  `sine-workspaces.pins.columns` accepts 2–8 or 0 for automatic widths.
  `sine-workspaces.pins.size` sets the minimum in pixels and accepts 32, 36, 40 or 48.

## Features

- **Workspace switcher** in the sidebar, with a navigation bar fallback.
  Switching reuses the chips and reads membership once for the whole window.
- **Hide/show engine** over native tabs (`tab.hidden`) — tags every tab with its
  workspace via `SessionStore` custom values, so membership survives restarts.
- **Switching** returns to the last selected tab if it is loaded, then tries
  the nearest loaded tab in that workspace. If nothing is loaded, it reuses a
  New Tab already in that workspace, waking it if necessary. Tabs in folded
  branches don't count, so a visit never expands a branch. Explicit clicks and
  tab shortcuts can still load a discarded page.
- **Viewing** an empty or fully unloaded workspace without a New Tab opens and
  wakes nothing. The sidebar lists its tabs with none selected, and the page you
  came from stays in front. See [Viewing a workspace](#viewing-a-workspace).
- **Closing the current tab** returns to the tab you had in front before it, and
  closing several in a row walks back through them. Only visible loaded tabs of
  this workspace count, so a close never switches workspace, opens a folder or
  branch, or wakes a tab. If none of them was in front since Firefox started,
  the next one below is selected, then the nearest above. If there is none, a
  fresh tab keeps the workspace open. Closing the last tab in the whole window follows Firefox's preference.
- **Nested tabs** use Firefox's real tabs, including inside folders. A related
  link opens as the first child. So does a tab the page opens itself after a
  plain click, with `target="_blank"`, a form or `window.open`. The page that
  opened it is the parent, even if another tab is in front by then. Links from
  a popup window or a sidebar open after the current branch. `Ctrl+T` makes a
  sibling after the current branch. From a pin, the new tab goes first below the pins, outside folders.
  Explicit script positions and restores are preserved.
  Firefox reports the address of a tab a page opened only once it loads, so a
  URL rule then moves just that tab. If the rule also changes its container, the
  tab is opened again there. It loses its link to the page (`window.opener`),
  and a submitted form is requested again without its data.
- **Branch controls** live on the arrow and the tab context menu. Dragging a
  parent in the strip carries its descendants. Closing just the parent
  promotes its children. The tree and folds follow Firefox session restore.
- **Global search** opens with `Ctrl+Shift+F` or **Find a tab…** on a workspace
  chip's context menu. Search by title, URL, workspace, folder or container.
  Space-separated terms can match different fields. Use ↑ / ↓ and Enter to
  jump, or Esc to cancel. Searching includes folded and unloaded tabs in
  other windows and keeps private windows separate.
- **Duplicate suggestions** appear when you open the same full web or file
  URL in the same workspace **and** container. Queries and fragments count.
  The first page after an HTTP redirect also counts. A background copy waits
  until selected. A notice in the bottom-right of Firefox offers **Switch
  and close copy** or **Keep both** for 12 seconds. Ignoring it keeps both.
  The switch checks both tabs again and leaves pinned copies and parents open.
  Later navigation in an existing tab does not trigger a new offer.
- **URL rules** (glob / regex) route a new tab to a workspace **and a
  container** (per rule: a container, "No container", or the workspace's
  default) — **on creation only**; manual moves are sticky.
- **External links** (Slack, Telegram, …) open in the first matching rule's
  workspace + container, else the active workspace + its default container —
  and take you there. The container is enforced (Firefox would otherwise reuse
  the container of a tab already open on that host).
- **Folders stay in their workspace.** Known links open directly in the
  destination. If a URL typed into a fresh tab matches a rule, only that
  tab moves. Changing containers at this point requires reopening the URL.
  A rule may override a workspace default. Explicit container choices and
  Multi-Account Containers assignments take precedence for internal links.
- **Script API + `ffws` CLI** — list / open / move / group / close tabs from a
  script or an agent, with dry runs, never stealing focus unless asked.
- **Shortcuts**: `Ctrl+1…9` activate the Nth tab in the active workspace (pinned
  first; 9 = last); `Ctrl+Shift+1…9` switch workspace.
- **Manage page** (`chrome://sine-workspaces/content/manage/manage.html`):
  create / rename / reorder / delete workspaces, set icon + container + rules.

### Viewing a workspace

Firefox always needs a selected tab. While you view a workspace without one,
the page from the previous workspace stays selected and on screen. It keeps its
workspace, folder and position, and its row stays out of the list on view.

- Pick a row, use `Ctrl+1…9` or choose a search result to select a tab and end
  the view. Choosing the page still in front, or switching back, returns to
  its workspace.
- `Ctrl+T`, the plus button and external links open at the end of the workspace
  on view, in its default container. Links on the page itself stay with it.
- The address bar, reload and `Ctrl+W` act on the page in front. Closing it
  brings up its next loaded neighbor and keeps the view. If that workspace has
  no other loaded tab, a tab opens or is reused in the workspace on view.
- `Ctrl`, `Shift` or `Alt` with a click on a row, and Firefox's commands for
  several tabs, leave the hidden page alone. Adding rows to a selection
  selects one of them, which loads it.
- Restarting Firefox during a view restores the page and its own workspace.

### Editing workspaces in Firefox Settings

Right-click a workspace and choose **Workspace settings…**. Edit names in
place, click an icon to change it, and drag rows or use the arrows to change
the workspace order. The first workspace receives tabs from removed
workspaces. You can also change the tab count badge color here.

The icon picker also takes a logo. **Choose image…** accepts an SVG, PNG,
JPEG, WebP or GIF under 48 KB and stores it inside `workspaces.json`. Tick
**Single color, follow the theme** to paint its shape in the sidebar's text
color, like the built-in symbols.

Open **Container & rules…** on a row to set the default container, add glob
or regex patterns and reorder them. A rule can inherit the default, force
no container or choose a different container. Paste a URL into the tester
to see the first matching workspace, container and rule in the draft.
**Cancel** or Escape discards that dialog’s edits. **Done** stages them.
Use **Save changes** on the list to apply the draft across windows or
**Reset** to discard it. The separate bulk editor remains available.

New tabs open in the workspace's default container. That includes the blank
tab Firefox itself opens with a new window or at startup: it is swapped for
one in the container while it still shows the new-tab page, so sites signed
in for that workspace stay signed in. A link, a detached tab and a restored
tab keep the container they have.

### Short names and sleeping tab icons

Right-click a tab and choose **Rename tab…**. Clear the name to show the
current page title again. Firefox session restore keeps the per-tab name.
**Find a tab** matches both names. The page title and URL are unchanged.

Tabs without an icon can reuse a PNG already present on a tab in the same
window, container and origin. Otherwise a colored initial (D for local
documents) fills the gap until Firefox supplies an icon. No icon service or
extra page load is required.

Run `node tests/tab-display.mjs` for the offline display checks.

### Branches and parking

Expand the vertical sidebar to see arrows and nested rows. Each level insets
the whole tab by 13 pixels, up to eight levels. Clicking the arrow folds or
expands a branch. A folded arrow shows the descendant count.

Drag one ordinary tab in the expanded vertical sidebar to move it and
its descendants together. Watch the outline or insertion line as you drag.

- **Middle of a row** outlines the target. Drop to become its first child.
  A folded target opens.
- **Upper or lower edge** shows a line where the branch will land. Use the
  edges of siblings to reorder them or join another branch. The gap below an
  expanded parent is the first child position. The gap after a folded parent
  skips its hidden descendants.
- **Outer gutter** to the left of the row in a left-to-right sidebar shows
  a full-width line. Drop to move to the top level, outside the enclosing
  branch or folder. Dropping at the end of the list also promotes a tab.

To create a native folder, Ctrl-click the tabs, right-click the selection
and choose Firefox’s new group command under **Add Tabs to Group** or
directly in the menu. Firefox still handles dragging multiple selected tabs,
native pins, split views, copies and tabs from other windows.

Right-click a parent and open **Branch** to collapse, expand, park, unload,
bookmark, move or close the entire branch. **Move to workspace** still moves
just the chosen tab or multi-selection. A URL rule that routes a child to
another workspace leaves the source branch and folder in place.

**Park branch** moves focus outside the branch if needed, folds it, then asks
Firefox to unload the parent and descendants. **Unload branch** leaves the
fold state alone. Branch unloading also keeps playing tabs loaded.
All Workspaces unload commands, including the script API, skip camera, mic
and screen capture sessions even when every track is paused.
Expanding a parked branch keeps its pages asleep. Selecting a result in
search reveals its folder and ancestors and opens that page.

### Workspace snapshots

Right-click the workspace chip and choose **Save workspace snapshot…** to
name a copy of that workspace in this window. Open **Workspace snapshots…**
from any chip to restore or delete a snapshot. **Restore copy** creates a
new workspace with the original icon, colour and default container. URL
rules stay with the original so the copy cannot compete for incoming links.

Snapshots save URLs, titles, order, containers, pins, super-pins, folders, nested tabs,
folds and the selected loaded tab. Background web pages open lazily. Firefox
internal pages outside the supported list and temporary URLs such as
`blob:` become blank tabs. If a required container is missing, restoration
stops before opening tabs. History, forms and cookies are outside the snapshot.

Snapshots are plain JSON under `<profile>/sine-workspaces-snapshots/`.
Treat the files as private browsing data, including any query strings in URLs.
They survive redeployment. Snapshot controls are disabled in private windows.

## Foxfold Home and Welcome

Foxfold Home is an optional page for new tabs. It's off until you turn it on in
**Settings → Foxfold → New Tab**. **Open Home** there shows it without turning
it on. Your homepage and startup stay as they are, and private windows keep
Firefox's own page.

Pick one of three layouts. They share the same shortcuts and clocks.

- **Lakeside** shows the lake under your main city's sky, by day or night. Drag
  the slider, or the sun itself, to compare times. Shortcuts are grouped by
  where they show. The boat, the water and the weather move a little, except with
  your system's reduced motion setting or in a background tab.
- **Switchboard** works from the keyboard. Press `/` to find a saved link, an
  open tab or a parked branch, `1`–`9` to open a row and `→` to change where a
  link shows. A board counts the links for each workspace and container, and
  bars show daylight in your cities.
- **Journal** starts with the tab you used last in this workspace. Drag a
  shortcut to another part of the page, use the arrow keys or open its menu to
  change where it shows.

Until you pick one, Foxfold suggests Lakeside with Porcelain or Follow Firefox,
Switchboard with Graphite and Journal with Copper. Your pick is separate from the
sidebar's look. The settings on the page itself also hold its light or dark
version and the way back to Firefox Settings.

If an extension already provides your New Tab, Home waits until you disable it.
Turning Home off gives new tabs back to whatever Firefox would show.

### Shortcuts

Each shortcut shows in one of four places: everywhere, in one workspace, in one
container or only in that container inside that workspace. Home looks at its own
tab to decide, also after you move it. If the same address is saved for several
places that apply, it shows once, for the most specific one. Addresses keep their
scheme, path, query and fragment, and count as different when any of them differ.

Type an address or copy one from your Firefox bookmarks, which stay as they are.
Only `http` and `https` addresses are accepted. Moves and removals can be undone.
Shortcuts of a deleted workspace or container show nowhere. Home's settings list
them so you can move or remove them.

A shortcut opens in the container of the Home tab. Your URL rules still apply.
Home never wakes a sleeping tab to show it.

### Clocks and weather

Add up to six cities or time zones, once for the whole profile. Unlike shortcuts,
they are the same in every workspace and container. Clocks work offline
and follow daylight saving time. Hours and temperatures use your system's format,
and you can choose Celsius or Fahrenheit.

Weather is off for every city until you tick it. Then Foxfold asks
[Open-Meteo](https://open-meteo.com/) for the current temperature and sky, at most
every half hour and only while Home is on screen. The request holds the listed
coordinates of the cities you ticked. It has no cookies, account or location of
yours, though Open-Meteo sees your IP address like any site does. Without a
connection, Home shows the last reading for up to three hours. Open-Meteo is
[free for non-commercial use](https://open-meteo.com/en/terms) and its data is
licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

### Welcome

A new install opens Welcome once, in the first normal window. Updates and
existing profiles never show it. It helps you choose where tabs go, a look, a
workspace and whether you want Home. Nothing changes until you finish, and
**Skip** or Escape leaves everything as it was. If something can't be saved,
Welcome says so and applies none of it. Each layout has its own Welcome, and
**Style** switches between them. Open it again with **Show Welcome again** in
Settings.

### Where it's kept

Shortcuts, cities and their settings are in
`<profile>/sine-workspaces-home/home.json`, outside the mod, so updates keep them.
The last weather readings are in `weather.json` beside it. Treat both as private
browsing data. If `home.json` is damaged, Foxfold keeps a copy and starts empty.
Three preferences belong to Home: `sine-workspaces.home.enabled`,
`sine-workspaces.home.layout` (`lakeside`, `switchboard` or `journal`) and
`sine-workspaces.welcome` (`pending` or `done`).

The pages use Noto Sans and Noto Serif, included under the
[SIL Open Font License](mod/home/fonts/OFL.txt).

## Layout

```
foxfold/
├── check.sh            # static validation (node --check, jq) — run before deploy
├── deploy.sh           # install or update: copy → profile sine-mods + register in mods.json
├── bin/ffws            # script-API CLI (see "Script API")
├── bin/setup-sine      # optional Linux profile setup used by --setup-sine
├── tests/              # offline tests, and native Firefox tests for the dedicated test profile
├── shoot.sh            # KDE dev helper: screenshot the Firefox window of SW_PROFILE
├── AGENTS.md           # rules for contributors and coding agents
├── VERIFY.md           # manual checks still waiting for a real Firefox
├── docs/images/        # README screenshots (synthetic demo tabs)
├── mod.entry.json      # the mods.json entry Sine reads to load this mod
└── mod/                # deployed payload → chrome/sine-mods/sine-workspaces/
    ├── sine-chrome.manifest   # registers chrome://sine-workspaces/content/
    ├── src/            # engine, tree, search, motion, ••• menu, snapshots, strip, preferences, routing, Home's data and API
    ├── home/           # the Foxfold Home and Welcome pages, their drawings and fonts
    ├── styles/         # base stylesheet, palettes, browser layouts and SVGs
    └── manage/         # manage page (html/js/css)
```

## Develop

Edit files under `mod/` in this repo. Run `./check.sh` for static checks and
`python3 tests/test_setup.py` for the offline install checks.
The optional native tests run with `python3 tests/run-firefox.py` on Linux.
They require Firefox's Sine autoconfig hook and the closed, non-default
profile `~/.mozilla/firefox/sine-workspaces-test` registered with that name.
Reserve this profile for tests. The runner replaces its tabs with synthetic
fixtures, changes its preferences and temporarily maps the repository modules
through a test loader. It opens normal and private test windows, checks
Settings, rule editing, pin grids, palettes, font switching, container styles,
split panes, fullscreen, tab filters, reading mode, nested tab drops, links clicked in web pages,
Live Tabs, paused audio rows, leaving a site that played, pausing and turning down real media, super-pins and their favicons, super-bookmarks, the order of shortcuts, the ••• menu, switching motion,
viewing workspaces without a tab
and a snapshot round trip, then restarts Firefox to check session and
appearance restore. Two more starts check Foxfold Home and Welcome as a new
install and after a restart, with weather answered by the test. Four more cover
the default look and saved choices. `python3 tests/run-firefox.py home` runs only
the Home part, `python3 tests/run-firefox.py links` only the clicks on links in
web pages, `python3 tests/run-firefox.py media` only the playback and volume
controls and leaving a site that played, with real but nearly silent sound, and `node tests/home-model.mjs` checks its rules without a browser.
`python3 tests/test_runner.py` checks that the runner puts back what it moves.
Each run first deletes the session that the previous run left in this profile. The runner gives up when Firefox reports no new check for
60 seconds, so a busy machine makes a run slower but doesn't fail it. When a
check simulates sound or sharing on a new tab, wait for the tab's first page
first. Firefox resets that state when the page arrives, even for `about:blank`.
The runner refuses to overwrite an existing loader. Keep personal profiles out of testing
and always specify a profile for `ffws` or `shoot.sh`.

## Script API (`bin/ffws`)

The mod watches a file mailbox in the profile
(`<profile>/sine-workspaces-ipc/`, no network socket). `bin/ffws` (Python,
stdlib only) talks to it and finds the running profile on its own
(`--profile DIR` / `$FFWS_PROFILE` to override).

For an unexpected browser exit on recent Arch Linux, start Firefox normally,
then run `./bin/ffws watch-exit` from the repo root.
Leave the terminal open. It prints the time and exit code or terminating
signal once, then stops. Ctrl+C stops only the watcher. It reads the mod’s
process ID and kernel status without requesting tab or call information.
This helps distinguish a signal from a normal exit path. It cannot retrieve
an earlier exit or identify the cause on its own.

```sh
ffws state --tree                 # workspaces → folders → tabs (ids, urls, containers)
ffws state                        # same as JSON — what an agent reads
ffws apply plan.json --dry-run    # validate + describe, change nothing
ffws apply plan.json              # run it (in the background)
ffws open URL… -w Work -c Personal --new-folder "Reading list" --color green
ffws ops                          # the op reference below
```

A plan is `{"ops": [...]}`, run in order. **Every op is validated first; if
any is invalid nothing changes.** Tab ids come from `state` and are valid for
the current browser session; a tab ref may be `{"id", "url"}` to fail on a
stale plan. Workspaces and containers take an id or a name; folders take a
group id, a unique label, or `"$name"` for one created earlier in the plan.

| op | fields | does |
|---|---|---|
| `open` | `urls` (str or `{url,title}`), `workspace?`, `container?`, `group?`, `newGroup?{label,color,ref}`, `load?` | open tabs, **unloaded** unless `load: true`; container defaults to the workspace's |
| `group` | `tabs`, `label`, `color?`, `workspace?`, `ref?` | new folder from tabs |
| `move` | `tabs`, `workspace?`, `group?` (null = out of folder), `position?: "end"` | move between workspaces / into folders / reorder |
| `close` / `unload` | `tabs` | close, or free memory keeping the tab |
| `container` | `tabs`, `container` | reopen in another container (loses history) |
| `editGroup` | `group`, `label?`, `color?`, `collapsed?` | |
| `ungroup` | `group` | dissolve the folder, tabs stay |
| `createWorkspace` | `name`, `icon?`, `container?`, `id?` | |

**Focus:** a request never selects a tab or switches workspace unless it sets
`"focus": true` (`--focus`) — then the last touched tab comes to the front.
So an agent can open 50 tabs while you keep working. Turn the mailbox off with
the pref `sine-workspaces.api.enabled = false`.

## How it plugs into Sine

- Scripts load from `chrome://sine/content/sine-workspaces/…` (Sine maps
  `chrome://sine/content/` → `sine-mods/`). Only the entry `workspaces.uc.mjs`
  is declared in `mods.json`; the helper modules are pulled in via its ES import
  graph.
- Sine lists the mod as **Foxfold**. Its key stays `sine-workspaces`.
- `"no-updates": true` keeps Sine's auto-updater from ever fetching/clobbering
  this local mod; `"origin": "store"` lets its scripts load.

## Optional macOS launcher

If Firefox opens a different profile after you quit, the workspace tabs can appear
to be gone. With the macOS Command Line Tools installed, use the same command
each time, including in any shortcut you create. Supply your actual app and
profile paths (see the Root Directory in `about:profiles`).

```sh
./bin/launch-macos.swift "/Applications/Firefox.app" "/absolute/path/to/profile"
```

This activates the matching Firefox instance or starts a separate instance
with an explicit profile. If another process has the profile lock open and
the requested app cannot be identified, the launcher stops. Add `--dry-run` before the two paths to
preview the decision. Enable **Open previous windows and tabs** in Firefox
for session restore. The launcher leaves the default profile and other windows
alone. It does not install Sine or recover deleted session files.

Run `bash tests/launch-macos.sh` on macOS to check argument handling with a
temporary fixture.

## Credits

Made by [Mahdi Pourismaiel](https://github.com/mpourismaiel), with the macOS
launcher, tab nicknames and offline icon fallbacks by
[Amir Salari](https://github.com/amirtl). Foxfold runs on
[Sine](https://github.com/CosmoCreeper/Sine) by CosmoCreeper and its
[bootloader](https://github.com/sineorg/bootloader).
[Sidebery](https://github.com/mbnuqw/sidebery) inspired the workspaces.

The Git history up to the first Foxfold commit was extracted from
`firefox/sine-workspaces` in
[mpourismaiel/dotfiles](https://github.com/mpourismaiel/dotfiles) at commit
`7c68fec4ff0d7e548537a8e4d357a3fc54701314`. Firefox is a trademark of the
Mozilla Foundation. Foxfold is not affiliated with Mozilla.
