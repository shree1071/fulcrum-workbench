function Publish-BoutiqueNotice {
    param(
        [ValidateSet('started', 'outage', 'recovering', 'recovered', 'linked')]
        [string]$Phase,
        [string]$RunId,
        [string]$IncidentId
    )

    # Only publish to this checkout's local Workbench. A missing UI must never block recovery.
    $file = Join-Path $PSScriptRoot '..\..\..\ui\dist\boutique-notice.json'
    $temp = "$file.$([guid]::NewGuid()).tmp"
    try {
        if (-not [IO.File]::Exists($file)) { return }
        $notice = [ordered]@{
            phase = $Phase
            at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
            runId = $RunId
        }
        if ($Phase -in @('outage', 'linked')) {
            $current = [IO.File]::ReadAllText($file) | ConvertFrom-Json -ErrorAction Stop
            if ($current.runId -ne $RunId -or $current.phase -in @('recovering', 'recovered')) { return }
            if ($Phase -eq 'linked') {
                if ($current.phase -ne 'outage') { return }
                $notice.phase = 'outage'
                $notice.at = $current.at
                $notice.incidentId = $IncidentId
            }
        }
        [IO.File]::WriteAllText($temp, ($notice | ConvertTo-Json -Compress))
        [IO.File]::Replace($temp, $file, "$temp.previous")
    } catch {
        Write-Verbose "Local incident notification unavailable: $_"
    } finally {
        if ([IO.File]::Exists($temp)) { Remove-Item -LiteralPath $temp -ErrorAction SilentlyContinue }
        if ([IO.File]::Exists("$temp.previous")) { Remove-Item -LiteralPath "$temp.previous" -ErrorAction SilentlyContinue }
    }
}
