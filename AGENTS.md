# Working on Foxfold

For contributors and coding agents. Read `README.md` first.

## Names that must not change

The mod is called **Foxfold** wherever people see it. These keep their old
`sine-workspaces` names, because existing profiles depend on them: the Sine key
and directory, `chrome://sine-workspaces/`, element IDs, `sine-workspaces.*`
preferences, session values on tabs, the IPC and snapshot folders, and `ffws`.
Renaming one loses settings or installs the mod twice.

The website's install commands use `mod/`, `mod.entry.json` and `deploy.sh` at
the repository root. Keep them there. The one-line installers are `install.sh`
and `install.ps1` at the root of `main`, and `install.ps1` expects the ZIP to
unpack to `foxfold-main`. Never ship `mod/config/`. It holds the
user's workspaces. Foxfold Home keeps its data in the profile's
`sine-workspaces-home/`, because an update replaces everything else in the mod.

`porcelain` (Porcelain Light) applies when no look is saved. Never write a
default into preferences or replace a saved look, `native` included.

## Rules

- Never run `install.sh`, `install.ps1`, `deploy.sh`, `bin/setup-sine`,
  `bin/ffws` or `shoot.sh` against someone's Firefox profile unless its owner
  asks. They change or drive a real browser.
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
python3 tests/test_install.py   # one-line installers, offline
node tests/tab-display.mjs      # names and icons, offline
node tests/home-model.mjs       # Foxfold Home's rules, offline
python3 tests/test_runner.py    # how the next one restores files, offline
python3 tests/run-firefox.py    # native checks in headless Firefox, Linux
```

`run-firefox.py` only accepts the closed, non-default `sine-workspaces-test`
profile and replaces its tabs and preferences. Keep that guard. To add a native
check, extend the module for its area in `tests/` and call it from
`tests/sine.sys.mjs`. A look must survive a restart, so checks for saved
appearance go in `tests/startup.sys.mjs`.

`install.sh` has to run in bash 3.2 and `install.ps1` in Windows PowerShell 5.1.
Keep both ASCII and keep their Sine digests equal to `bin/setup-sine`. The
PowerShell tests are skipped where there is no PowerShell. Run the same file on
macOS and on Windows to test there.

On macOS, `bash tests/launch-macos.sh` covers the launcher.
