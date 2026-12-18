# cspell:ignore IOAV
# Turns on Microsoft Defender real-time protection and removes every path,
# process and extension exclusion, so timings include the scanning a real user
# gets. GitHub-hosted Windows runners ship with real-time protection off and
# C:\ and D:\ excluded. Needs an elevated shell, which hosted runners have.
#
# Fails if real-time protection isn't on after 60 s, so a job never reports
# "Defender on" numbers that were measured without it.

$ErrorActionPreference = 'Stop'

$preference = Get-MpPreference
foreach ($path in @($preference.ExclusionPath | Where-Object { $_ })) {
  Write-Host "Removing path exclusion: $path"
  Remove-MpPreference -ExclusionPath $path
}
foreach ($process in @($preference.ExclusionProcess | Where-Object { $_ })) {
  Write-Host "Removing process exclusion: $process"
  Remove-MpPreference -ExclusionProcess $process
}
foreach ($extension in @($preference.ExclusionExtension | Where-Object { $_ })) {
  Write-Host "Removing extension exclusion: $extension"
  Remove-MpPreference -ExclusionExtension $extension
}

Set-MpPreference -DisableRealtimeMonitoring $false -DisableIOAVProtection $false -DisableBehaviorMonitoring $false

$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline) {
  $status = Get-MpComputerStatus
  if ($status.RealTimeProtectionEnabled) {
    Write-Host 'Defender real-time protection is on.'
    exit 0
  }
  Start-Sleep -Seconds 2
}

Write-Host '::error::Defender real-time protection did not turn on within 60 s.'
Get-MpComputerStatus | Format-List | Out-String | Write-Host
exit 1
