# Working on Foxfold

For contributors and coding agents. Read `README.md` first.

## Names that must not change

The mod is called **Foxfold** wherever people see it. These keep their old
`sine-workspaces` names, because existing profiles depend on them: the Sine key
and directory, `chrome://sine-workspaces/`, element IDs, `sine-workspaces.*`
preferences, session values on tabs, the IPC and snapshot folders, and `ffws`.
Renaming one loses settings or installs the mod twice.

The website's install commands use `mod/`, `mod.entry.json` and `deploy.sh` at
the repository root. Keep them there. Never ship `mod/config/`. It holds the
user's workspaces.

`porcelain` (Porcelain Light) applies when no look is saved. Never write a
default into preferences or replace a saved look, `native` included.

## Rules

- Never run `deploy.sh`, `bin/setup-sine`, `bin/ffws` or `shoot.sh` against
  someone's Firefox profile unless its owner asks. They change or drive a real
  browser.
- Every `.mjs` file starts with a comment that says what it is for. Keep it true.
- Use the tokens in `mod/styles/palettes.css` instead of new colors.
- Keep Firefox's own tabs, order and selection. Foxfold hides and decorates them.
- Update `README.md` with behavior changes, and add a row to `VERIFY.md` for
  anything that needs a real browser. Only a person who tried it ticks a row.
- Put scratch files in `.mystical/` or outside the repository. Tests and docs use
  synthetic data such as `https://example.invalid/`, never real tabs or profiles.

## Checks

```sh
./check.sh                      # JS, JSON and Python syntax
python3 tests/test_setup.py     # install contract, offline
node tests/tab-display.mjs      # names and icons, offline
python3 tests/run-firefox.py    # native checks in headless Firefox, Linux
```

`run-firefox.py` only accepts the closed, non-default `sine-workspaces-test`
profile and replaces its tabs and preferences. Keep that guard. To add a native
check, extend the module for its area in `tests/` and call it from
`tests/sine.sys.mjs`. A look must survive a restart, so checks for saved
appearance go in `tests/startup.sys.mjs`.

On macOS, `bash tests/launch-macos.sh` covers the launcher.
