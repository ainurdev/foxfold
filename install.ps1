# Install or update Foxfold, and Sine when it is missing, on Windows.
#
#   irm https://raw.githubusercontent.com/ainurdev/foxfold/main/install.ps1 | iex
#
# It asks for one Firefox profile, shows what will change and waits for a yes.
# Sine is set up the way its manual guide describes, from official release files
# checked against the SHA-256 digests below:
# https://github.com/sineorg/docs/blob/main/src/installation.md
#
# Two small files go into Firefox's own folder. Windows asks for permission when
# that folder needs it. Nothing that was downloaded ever runs here.
# Everything is inside one block, so a download that stops halfway does nothing.
# Works with the Windows PowerShell 5.1 that comes with Windows. Keep this file
# ASCII: 5.1 misreads anything else.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  Set-StrictMode -Version 2

  $Bootloader = 'https://github.com/sineorg/bootloader/releases/download/v0.1.4'
  $Engine = 'https://github.com/CosmoCreeper/Sine/releases/download/v2.3.3'
  $Foxfold = 'https://github.com/ainurdev/foxfold/archive/refs/heads/main.zip'
  $ProgramSha256 = '55cc14ebd141a32d746cfe93fc8ad9856eb0d553cc3727d3e408617e73d4ac4d'
  $ProfileSha256 = '285b3d589cc979f11f01c9c77410b717694ccc4f32cc1cb08bd6d8909fb98e00'
  $EngineSha256 = 'c98be8e0234e8c4d5b41dc277bd201a365a2dcc418dcba82d4749d27a64a3d65'
  $Hook = 'chrome://userscripts/content/sine.sys.mjs'
  $Utf8 = New-Object Text.UTF8Encoding $false

  function Exists($Path) { Test-Path -LiteralPath $Path }
  function IsFile($Path) { Test-Path -LiteralPath $Path -PathType Leaf }
  function IsLink($Path) {
    (Exists $Path) -and ([IO.File]::GetAttributes($Path) -band [IO.FileAttributes]::ReparsePoint)
  }

  # --- checks that only read ----------------------------------------------

  # Returns the profile folder and its Firefox, or a Problem to show.
  function Read-Profile($Typed) {
    $path = $Typed.Trim().Trim('"', "'")
    if ($path -match '[\x00-\x1f]') { return @{ Problem = 'That path has control characters in it.' } }
    $full = ''
    try { if ([IO.Path]::IsPathRooted($path)) { $full = [IO.Path]::GetFullPath($path) } } catch { $full = '' }
    if (-not $full) { return @{ Problem = 'Paste the full path. It starts with a drive, like C:\.' } }
    if ($full.Length -gt 3) { $full = $full.TrimEnd('\', '/') }
    if (-not (Test-Path -LiteralPath $full -PathType Container)) { return @{ Problem = "There is no folder at $full" } }
    if (-not (IsFile (Join-Path $full 'prefs.js')) -or -not (IsFile (Join-Path $full 'compatibility.ini'))) {
      if ($full -match '\\AppData\\Local\\') {
        return @{ Problem = 'That is the Local Directory, which only holds cache. Copy the Root Directory.' }
      }
      return @{ Problem = "That isn't a used Firefox profile. If it's new, open it in Firefox once, quit, and try again." }
    }
    foreach ($name in '', 'prefs.js', 'compatibility.ini', 'chrome', 'chrome/utils', 'chrome/JS', 'chrome/sine-mods',
      'chrome/sine-mods/mods.json', 'chrome/sine-mods/sine-workspaces', 'chrome/sine-mods/sine-workspaces/config',
      'foxfold-backups') {
      $item = if ($name) { Join-Path $full $name } else { $full }
      if (IsLink $item) { return @{ Problem = "$item is a link to somewhere else, so this script won't write through it." } }
    }
    # Firefox records which installation last opened the profile.
    $app = ''
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $full 'compatibility.ini'))) {
      if ($line -like 'LastPlatformDir=*') { $app = $line.Substring(16).Trim(); break }
    }
    if ($app -match '\\WindowsApps\\') {
      return @{ Problem = "This profile uses the Microsoft Store Firefox. Its program folder is read-only, so Sine can't be added. Use the installer from mozilla.org." }
    }
    if (-not $app -or -not [IO.Path]::IsPathRooted($app) -or -not (IsFile (Join-Path $app 'application.ini'))) {
      return @{ Problem = "Can't find the Firefox that uses this profile. Open the profile once, quit, and try again." }
    }
    @{ Problem = ''; Path = $full; App = $app }
  }

  # Firefox keeps parent.lock open with no sharing while a profile is in use.
  function Test-InUse {
    $lock = Join-Path $Profile_ 'parent.lock'
    if (-not (Exists $lock)) { return $false }
    try { [IO.File]::Open($lock, 'Open', 'ReadWrite', 'None').Dispose(); return $false }
    catch [IO.FileNotFoundException] { return $false }
    catch { return $true }
  }

  # ready, missing or conflict
  function Get-HookState {
    $config = Join-Path $App 'config.js'
    $prefs = Join-Path $App 'defaults/pref'
    $hasConfig = Exists $config
    if ($hasConfig -and -not [IO.File]::ReadAllText($config).Contains($Hook)) { return 'conflict' }
    $lines = @()
    if (Exists $prefs) {
      foreach ($file in @(Get-ChildItem -LiteralPath $prefs -Filter '*.js')) { $lines += [IO.File]::ReadAllLines($file.FullName) }
    }
    $lines = @($lines | Where-Object { $_ -match '^\s*[a-z]*pref\(["'']general\.config\.' })
    $names = @($lines | Where-Object { $_ -match 'general\.config\.filename' })
    if ($names.Count) {
      # Another configuration may win, so every line has to be Sine's.
      if (@($names | Where-Object { $_ -notmatch '["'']config\.js["'']' }).Count) { return 'conflict' }
      if (-not @($lines | Where-Object { $_ -match 'obscure_value["''],\s*0\s*\)' }).Count) { return 'conflict' }
      if (-not @($lines | Where-Object { $_ -match 'sandbox_enabled["''],\s*false\s*\)' }).Count) { return 'conflict' }
      if ($hasConfig) { return 'ready' }
      return 'missing'
    }
    if (Exists (Join-Path $prefs 'config-prefs.js')) { return 'conflict' }
    'missing'
  }

  # Returns the Sine folders to add, or $null when something else is there.
  # Sine's updater deletes a folder before it downloads the new one, so an update
  # that stops halfway leaves only the other. That half is kept.
  function Get-MissingLoader {
    $manifest = Join-Path $Chrome 'utils/chrome.manifest'
    $hasUtils = Exists (Join-Path $Chrome 'utils')
    $hasJs = Exists (Join-Path $Chrome 'JS')
    if ($hasUtils -and -not (IsFile $manifest)) { return $null }
    if ($hasJs -and -not (IsFile (Join-Path $Chrome 'JS/sine.sys.mjs'))) { return $null }
    if ($hasUtils -and -not $hasJs -and -not [IO.File]::ReadAllText($manifest).Contains('../sine-mods/')) { return $null }
    $add = @()
    if (-not $hasJs) { $add += 'JS' }
    if (-not $hasUtils) { $add += 'utils' }
    , $add
  }

  # --- mods.json ----------------------------------------------------------

  function Get-Keys($Json) {
    if ($Json -notmatch '^\s*\{') { throw 'not an object' }
    $object = ConvertFrom-Json $Json
    , @($object.PSObject.Properties | ForEach-Object { $_.Name })
  }

  # The list with its "sine-workspaces" value replaced or added. Every other
  # character stays as it was. PowerShell's own JSON writer would rewrite
  # dates and nesting that belong to other mods.
  function Merge-Entry($List, $Entry) {
    $before = Get-Keys $List
    $depth = 0; $isKey = $false; $key = ''; $start = -1; $from = -1; $to = -1; $end = -1; $last = 0
    foreach ($token in [regex]::Matches($List, '"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+')) {
      $t = $token.Value
      if ($depth -eq 1 -and ($t -eq ',' -or $t -eq '}')) {
        if ($key -ceq '"sine-workspaces"') { $from = $start; $to = $last }
        if ($t -eq '}') { $end = $token.Index }
        $isKey = $true; $key = ''; $start = -1
      } elseif ($depth -eq 1 -and $isKey) {
        if ($t -eq ':') { $isKey = $false } else { $key = $t }
      } elseif ($depth -eq 1 -and $start -lt 0) { $start = $token.Index }
      if ($t -eq '{' -or $t -eq '[') { $depth++; if ($depth -eq 1) { $isKey = $true } }
      elseif ($t -eq '}' -or $t -eq ']') { $depth-- }
      $last = $token.Index + $token.Length
    }
    if ($from -ge 0) { $result = $List.Substring(0, $from) + $Entry + $List.Substring($to) }
    else {
      $comma = if ($before.Count) { ',' } else { '' }
      $result = $List.Substring(0, $end) + $comma + '"sine-workspaces": ' + $Entry + $List.Substring($end)
    }
    $after = Get-Keys $result
    if (Compare-Object @($before + 'sine-workspaces' | Sort-Object -Unique) @($after | Sort-Object)) { throw 'keys changed' }
    $result
  }

  # --- downloads ----------------------------------------------------------

  function Get-Package($Url, $Name, $Digest) {
    Write-Host "  $Url"
    $file = Join-Path $Stage $Name
    try { Invoke-WebRequest -Uri $Url -OutFile $file -UseBasicParsing }
    catch { throw "The download failed. Nothing was changed. Check your connection and run this again. ($_)" }
    if ($Digest -and (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Digest) {
      throw "$Name doesn't match its published checksum. Nothing was changed."
    }
    $file
  }

  function Expand-Package($File, $Folder) {
    try { Expand-Archive -LiteralPath $File -DestinationPath (Join-Path $Stage $Folder) -Force }
    catch { throw "$(Split-Path $File -Leaf) couldn't be unpacked. Nothing was changed." }
  }

  # --- changes ------------------------------------------------------------

  # Copies the two startup files, skipping any that is already there. Their
  # contents travel inside the command, so the elevated window reads no file
  # that another program could have swapped.
  function Install-Hook {
    $b64 = { param($bytes) [Convert]::ToBase64String($bytes) }
    $command = @"
`$ErrorActionPreference = 'Stop'
`$app = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('$(& $b64 $Utf8.GetBytes($App))'))
`$files = @{
  'config.js' = '$(& $b64 ([IO.File]::ReadAllBytes((Join-Path $Stage 'program/config.js'))))'
  'defaults/pref/config-prefs.js' = '$(& $b64 ([IO.File]::ReadAllBytes((Join-Path $Stage 'program/defaults/pref/config-prefs.js'))))'
}
[void][IO.Directory]::CreateDirectory([IO.Path]::Combine(`$app, 'defaults/pref'))
foreach (`$name in `$files.Keys) {
  `$path = [IO.Path]::Combine(`$app, `$name)
  if (-not [IO.File]::Exists(`$path)) { [IO.File]::WriteAllBytes(`$path, [Convert]::FromBase64String(`$files[`$name])) }
}
"@
    Write-Host ''
    Write-Host "Adding Sine's startup files to $App"
    $reason = ''
    try { & ([scriptblock]::Create($command)) }
    catch {
      Write-Host 'That folder needs an administrator. Windows will ask for permission for PowerShell.'
      try {
        $encoded = & $b64 ([Text.Encoding]::Unicode.GetBytes($command))
        Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList "-NoProfile -EncodedCommand $encoded"
      } catch { $reason = " ($_)" }
    }
    if ((Get-HookState) -ne 'ready') {
      throw "Sine's startup files could not be added to $App. Sine can't load without them, so your profile was not changed.$reason"
    }
  }

  # Every step is a rename on one disk. If one fails, the earlier ones are undone.
  function Install-Profile {
    $undo = New-Object Collections.Stack
    $list = Join-Path $Mods 'mods.json'
    $dest = Join-Path $Mods 'sine-workspaces'
    $backup = ''
    try {
      foreach ($dir in $Chrome, $Mods) {
        if (-not (Exists $dir)) { [void][IO.Directory]::CreateDirectory($dir); $undo.Push(@('rmdir', $dir)) }
      }
      if ((Exists $list) -or (Exists $dest)) {
        $backup = Join-Path $Profile_ ('foxfold-backups/' + (Get-Date -Format 'yyyyMMdd-HHmmss') + "-$PID")
        $backup = [IO.Directory]::CreateDirectory($backup).FullName
      }
      if (Exists $dest) {
        $old = Join-Path $backup 'sine-workspaces'
        [IO.Directory]::Move($dest, $old); $undo.Push(@('move', $old, $dest))
      }
      [IO.Directory]::Move($New, $dest); $undo.Push(@('remove', $dest))
      if (Exists $list) {
        $old = Join-Path $backup 'mods.json'
        [IO.File]::Copy($list, $old)
        [IO.File]::Replace((Join-Path $Stage 'mods.json'), $list, [NullString]::Value); $undo.Push(@('copy', $old, $list))
      } else {
        [IO.File]::Move((Join-Path $Stage 'mods.json'), $list); $undo.Push(@('remove', $list))
      }
      foreach ($name in $Add) {
        $to = Join-Path $Chrome $name
        [IO.Directory]::Move((Join-Path $Stage "sine/$name"), $to); $undo.Push(@('remove', $to))
      }
    } catch {
      $cause = $_
      foreach ($step in $undo) {
        if ($step[0] -eq 'rmdir') { try { [IO.Directory]::Delete($step[1]) } catch { Write-Verbose "$_" } }
        elseif ($step[0] -eq 'move') { [IO.Directory]::Move($step[1], $step[2]) }
        elseif ($step[0] -eq 'copy') { [IO.File]::Copy($step[1], $step[2], $true) }
        else { Remove-Item -LiteralPath $step[1] -Recurse -Force }
      }
      $where = if ($backup) { " A copy of what was there is in $backup" } else { '' }
      throw "The profile couldn't be updated, so the changes to it were undone.$where ($cause)"
    }
    $backup
  }

  # Returns $false when the user gives up.
  function Wait-Closed {
    while (Test-InUse) {
      Write-Host ''
      Write-Host 'Firefox is using this profile. Quit Firefox completely.'
      $answer = Read-Host "Press Enter when it's closed, or type q to cancel"
      if ($null -eq $answer -or $answer -match '^\s*q') { return $false }
    }
    $true
  }

  $cancelled = "`nCancelled. Nothing was changed."

  Write-Host 'Foxfold for Firefox'
  Write-Host ''
  Write-Host 'Open about:profiles in Firefox. Find the profile you want and copy its'
  Write-Host 'Root Directory. Nothing changes until you say yes.'
  do {
    Write-Host ''
    $answer = "$(Read-Host 'Paste the Root Directory (Enter alone cancels)')"
    if (-not $answer.Trim()) { Write-Host $cancelled; return }
    $found = Read-Profile $answer
    if ($found.Problem) { Write-Host $found.Problem }
  } while ($found.Problem)
  $Profile_ = $found.Path
  $App = $found.App
  $Chrome = Join-Path $Profile_ 'chrome'
  $Mods = Join-Path $Chrome 'sine-mods'

  $HookState = Get-HookState
  $Add = Get-MissingLoader
  if ($HookState -eq 'conflict') {
    throw "$App already has a different startup configuration (config.js or a general.config preference). Nothing was changed. Remove it or merge Sine by hand: https://github.com/sineorg/docs/blob/main/src/installation.md"
  }
  if ($null -eq $Add) {
    throw "$Chrome already has a utils or JS folder that isn't a current Sine. Nothing was changed. Update Sine or move those folders away, then run this again."
  }
  if (-not (Wait-Closed)) { Write-Host $cancelled; return }

  Write-Host ''
  Write-Host 'This will change'
  if ($HookState -eq 'missing') {
    Write-Host "  Firefox   $App"
    Write-Host "            add Sine's startup files, config.js and defaults\pref\config-prefs.js"
  }
  Write-Host "  Profile   $Profile_"
  if ($Add.Count -eq 2) { Write-Host '            add Sine 2.3.3 in chrome\utils and chrome\JS' }
  elseif ($Add.Count) { Write-Host "            repair Sine by adding its missing chrome\$Add" }
  else { Write-Host '            keep the Sine that is already there' }
  if (Exists (Join-Path $Mods 'sine-workspaces')) { Write-Host '            update Foxfold, keeping your workspaces and settings' }
  else { Write-Host '            add Foxfold in chrome\sine-mods\sine-workspaces' }
  Write-Host '            keep other mods, other profiles and your own chrome files'
  Write-Host ''
  if ("$(Read-Host 'Continue? [y/N]')" -notmatch '^\s*y(es)?\s*$') { Write-Host $cancelled; return }

  $Stage = Join-Path $Profile_ ('.foxfold-install.' + [IO.Path]::GetRandomFileName())
  try {
    [void][IO.Directory]::CreateDirectory($Stage)
    Write-Host ''
    Write-Host 'Downloading'
    if ($HookState -eq 'missing') {
      Expand-Package (Get-Package "$Bootloader/program.zip" 'program.zip' $ProgramSha256) 'program'
      if (-not (IsFile (Join-Path $Stage 'program/config.js')) -or
        -not (IsFile (Join-Path $Stage 'program/defaults/pref/config-prefs.js'))) {
        throw "Sine's startup files couldn't be unpacked. Nothing was changed."
      }
    }
    if ($Add.Count) {
      Expand-Package (Get-Package "$Bootloader/profile.zip" 'profile.zip' $ProfileSha256) 'sine'
      Expand-Package (Get-Package "$Engine/engine.zip" 'engine.zip' $EngineSha256) 'sine'
      if (-not (IsFile (Join-Path $Stage 'sine/utils/chrome.manifest')) -or
        -not (IsFile (Join-Path $Stage 'sine/JS/sine.sys.mjs'))) {
        throw "Sine couldn't be unpacked. Nothing was changed."
      }
    }
    Expand-Package (Get-Package $Foxfold 'foxfold.zip' '') 'foxfold'
    $Source = Join-Path $Stage 'foxfold/foxfold-main'
    $New = Join-Path $Source 'mod'
    $entryFile = Join-Path $Source 'mod.entry.json'
    if (-not (IsFile $entryFile) -or -not (IsFile (Join-Path $New 'src/workspaces.uc.mjs')) -or
      -not (IsFile (Join-Path $New 'sine-chrome.manifest')) -or (Exists (Join-Path $New 'config')) -or
      (ConvertFrom-Json ([IO.File]::ReadAllText($entryFile))).id -ne 'sine-workspaces') {
      throw "The download isn't a complete copy of Foxfold. Nothing was changed."
    }
    $oldList = Join-Path $Mods 'mods.json'
    $text = if (Exists $oldList) { [IO.File]::ReadAllText($oldList) } else { '{}' }
    try { $merged = Merge-Entry $text ([IO.File]::ReadAllText($entryFile).Trim()) }
    catch { throw "$oldList isn't valid JSON, so it was left alone. Nothing was changed." }
    [IO.File]::WriteAllText((Join-Path $Stage 'mods.json'), $merged, $Utf8)
    # The new copy keeps your workspaces, rules and anything else in config.
    $config = Join-Path $Mods 'sine-workspaces/config'
    if (Exists $config) { Copy-Item -LiteralPath $config -Destination $New -Recurse -Force }

    if (-not (Wait-Closed)) { Write-Host $cancelled; return }
    if ($HookState -eq 'missing') { Install-Hook }
    # The permission prompt can take a while. Look once more before the profile changes.
    if (-not (Wait-Closed)) { Write-Host "`nCancelled. Your profile was not changed."; return }
    $saved = Install-Profile
  } finally {
    if (Exists $Stage) { Remove-Item -LiteralPath $Stage -Recurse -Force }
  }

  Write-Host ''
  try {
    $ini = Join-Path $Profile_ 'compatibility.ini'
    if ([IO.File]::ReadAllText($ini) -notmatch '(?m)^InvalidateCaches=') {
      [IO.File]::AppendAllText($ini, "`r`nInvalidateCaches=1`r`n", $Utf8)
    }
    Write-Host 'Foxfold is installed. Open Firefox with this profile.'
  } catch {
    Write-Host 'Foxfold is installed. Open Firefox with this profile, go to about:support and'
    Write-Host 'choose Clear startup cache.'
  }
  Write-Host '  1. Right-click the tab strip and choose Turn on Vertical Tabs.'
  Write-Host '  2. Pick a look in about:preferences#workspaces.'
  if ($Add.Count) { Write-Host 'Sine updates itself after the first starts. Keep Firefox open for a minute each time.' }
  if ($saved) { Write-Host "The previous files are in $saved" }
  Write-Host 'Run the same command again to update.'
}
