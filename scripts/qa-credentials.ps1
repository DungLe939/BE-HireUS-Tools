param(
  [Parameter(Mandatory=$true)][string]$ProjectRef,
  [Parameter(Mandatory=$true)][string]$Manifest,
  [Parameter(Mandatory=$true)][switch]$ApprovedReadOnly
)
# Chỉ nhận bí mật từ prompt cục bộ. Không ghi vào đĩa hoặc môi trường lâu dài.
if (-not $ApprovedReadOnly) { throw 'Cần approval cho project QA riêng.' }
$ErrorActionPreference = 'Stop'
$taskSecrets = @{}
try {
  foreach ($taskKey in @('QA_VERIFY_MANAGEMENT_TOKEN','QA_VERIFY_DB_PASSWORD')) {
    $taskSecrets[$taskKey] = Read-Host -Prompt $taskKey -AsSecureString
  }
  # Child nhận allowlist tối thiểu, không nhận .env hoặc NODE_OPTIONS từ repository gốc.
  $taskProcess = New-Object System.Diagnostics.ProcessStartInfo
  $taskProcess.FileName = (Get-Command node.exe).Source
  $taskScript = Join-Path $PSScriptRoot 'qa-runtime.cjs'
  $taskManifest = (Resolve-Path -LiteralPath $Manifest).Path
  if ($taskManifest.Contains('"') -or $ProjectRef -notmatch '^[a-z]{20}$') { throw 'Sai input.' }
  $taskProcess.Arguments = '"' + $taskScript + '" --approved-readonly ' + $ProjectRef + ' "' + $taskManifest + '"'
  $taskProcess.UseShellExecute = $false
  $taskProcess.EnvironmentVariables.Clear()
  $taskProcess.EnvironmentVariables['SystemRoot'] = $env:SystemRoot
  foreach ($taskKey in $taskSecrets.Keys) {
    $taskHandle = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($taskSecrets[$taskKey])
    try {
      $taskProcess.EnvironmentVariables[$taskKey] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($taskHandle)
    } finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($taskHandle)
    }
  }
  $taskChild = [System.Diagnostics.Process]::Start($taskProcess)
  $taskProcess.EnvironmentVariables.Clear()
  $taskChild.WaitForExit()
  exit $taskChild.ExitCode
} finally {
  foreach ($taskSecret in $taskSecrets.Values) { $taskSecret.Dispose() }
}
