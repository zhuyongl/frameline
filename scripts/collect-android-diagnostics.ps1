# 仅用户主动执行时读取定格线进程和系统状态。不会安装、启动、停止应用或清空日志。
[CmdletBinding()]
param(
    [ValidateSet('A','B','C','D','E','F','G')]
    [string] $Group = 'G',
    [ValidateSet('full','lite','full-video','lite-video')]
    [string] $Profile = 'full',
    [string] $Serial
)

$ErrorActionPreference = 'Stop'
$adb = (Get-Command adb -CommandType Application -ErrorAction Stop).Source
$target = @()
if ($Serial) { $target = @('-s', $Serial) }
$state = & $adb @target get-state
if ($LASTEXITCODE -ne 0 -or $state -ne 'device') {
    throw '请选择一台已授权的测试设备。多设备时用 -Serial 指定目标。'
}

$package = 'com.frameline.app'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$dir = Join-Path $PSScriptRoot '../data/logs'
[void](New-Item -ItemType Directory -Force -Path $dir)
$file = Join-Path $dir "android-$stamp-$Group-$Profile.txt"

function Read-FrameLineDiagnostic {
    param([string[]] $Arguments, [string] $Pattern)
    $lines = & $adb @target shell @Arguments
    if ($LASTEXITCODE -ne 0) { return '命令未支持或未获准' }
    $matchesFound = @($lines | Select-String -Pattern $Pattern | ForEach-Object { $_.Line.Trim() })
    if ($matchesFound.Count -eq 0) { return '没有匹配结果' }
    return $matchesFound
}

$report = @(
    "采样时间 $stamp"
    "手填配置 $Group / $Profile"
    '系统版本'
    Read-FrameLineDiagnostic -Arguments @('getprop','ro.build.version.release') -Pattern '^[0-9.]+$'
    '设备型号'
    Read-FrameLineDiagnostic -Arguments @('getprop','ro.product.model') -Pattern '.+'
    '已安装版本'
    Read-FrameLineDiagnostic -Arguments @('dumpsys','package',$package) -Pattern '^\s*version(Name|Code)='
    '应用内存'
    Read-FrameLineDiagnostic -Arguments @('dumpsys','meminfo',$package) -Pattern '^\s*(TOTAL|Native Heap|Java Heap|Graphics|Code|Stack|Private Other)'
    '系统热状态'
    Read-FrameLineDiagnostic -Arguments @('dumpsys','thermalservice') -Pattern '^\s*Thermal Status'
    '界面帧统计，不能当作相机预览 FPS'
    Read-FrameLineDiagnostic -Arguments @('dumpsys','gfxinfo',$package) -Pattern 'Total frames rendered|Janky frames|percentile:'
    '最近退出信息'
    Read-FrameLineDiagnostic -Arguments @('dumpsys','activity','exit-info',$package) -Pattern 'ApplicationExitInfo|^\s*(timestamp|reason|subreason|status|pss|rss)='
)
$report | Set-Content -LiteralPath $file -Encoding UTF8
Write-Output "已保存到 $file，分享前请检查设备信息。"
