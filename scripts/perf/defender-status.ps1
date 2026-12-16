# cspell:ignore Ioav
# Reports whether Microsoft Defender would scan the CLI on this machine, so
# timing numbers can be read in context. The Heroku installer adds no Defender
# exclusion, so a real user's machine normally has real-time protection on
# with no exclusion for the CLI.
#
# Writes to the log and, in GitHub Actions, to the step summary. Never fails
# the job on its own: callers should still set continue-on-error.

$ErrorActionPreference = 'Continue'

$lines = @('### Microsoft Defender status', '')

try {
  $status = Get-MpComputerStatus -ErrorAction Stop
  $lines += '| Setting | Value |'
  $lines += '|---|---|'
  foreach ($name in @(
      'AMServiceEnabled',
      'AntivirusEnabled',
      'RealTimeProtectionEnabled',
      'OnAccessProtectionEnabled',
      'IoavProtectionEnabled',
      'BehaviorMonitorEnabled',
      'IsTamperProtected',
      'AMRunningMode'
    )) {
    $lines += "| $name | $($status.$name) |"
  }
} catch {
  $lines += "Get-MpComputerStatus failed: $($_.Exception.Message)"
}

try {
  $preference = Get-MpPreference -ErrorAction Stop
  $lines += ''
  $lines += "DisableRealtimeMonitoring: $($preference.DisableRealtimeMonitoring)"
  $paths = @($preference.ExclusionPath | Where-Object { $_ })
  $processes = @($preference.ExclusionProcess | Where-Object { $_ })
  $lines += "Excluded paths: $(if ($paths.Count) { $paths -join ', ' } else { 'none' })"
  $lines += "Excluded processes: $(if ($processes.Count) { $processes -join ', ' } else { 'none' })"
} catch {
  $lines += "Get-MpPreference failed: $($_.Exception.Message)"
}

$lines += ''
$text = $lines -join "`n"
Write-Host $text
if ($env:GITHUB_STEP_SUMMARY) {
  Add-Content -Path $env:GITHUB_STEP_SUMMARY -Value $text
}
