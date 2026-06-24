[CmdletBinding()]
param(
    [switch]$EnableContentCapture,
    [string]$DevId,
    [string]$DevTeam
)

$env:COPILOT_OTEL_ENABLED = "true"
$env:OTEL_EXPORTER_OTLP_ENDPOINT = "http://127.0.0.1:4318"
$env:OTEL_EXPORTER_OTLP_PROTOCOL = "http/protobuf"

if ([string]::IsNullOrWhiteSpace($env:OTEL_SERVICE_NAME)) {
    $env:OTEL_SERVICE_NAME = "github-copilot"
}

if ($EnableContentCapture) {
    $env:COPILOT_OTEL_CAPTURE_CONTENT = "true"
}
elseif ([string]::IsNullOrWhiteSpace($env:COPILOT_OTEL_CAPTURE_CONTENT)) {
    $env:COPILOT_OTEL_CAPTURE_CONTENT = "false"
}

if ([string]::IsNullOrWhiteSpace($DevId)) {
    $DevId = $env:COPILOT_DEV_ID
}

if ([string]::IsNullOrWhiteSpace($DevTeam)) {
    $DevTeam = $env:COPILOT_DEV_TEAM
}

function Test-OtelResourceAttributeKey {
    param(
        [string]$Key
    )

    if ([string]::IsNullOrWhiteSpace($env:OTEL_RESOURCE_ATTRIBUTES)) {
        return $false
    }

    foreach ($pair in $env:OTEL_RESOURCE_ATTRIBUTES.Split(",")) {
        if ([string]::IsNullOrEmpty($pair)) {
            continue
        }

        $separator = $pair.IndexOf("=")
        if ($separator -lt 0) {
            continue
        }

        if ($pair.Substring(0, $separator) -eq $Key) {
            return $true
        }
    }

    return $false
}

function Get-OtelResourceAttributeValue {
    param(
        [string]$Key
    )

    if ([string]::IsNullOrWhiteSpace($env:OTEL_RESOURCE_ATTRIBUTES)) {
        return $null
    }

    foreach ($pair in $env:OTEL_RESOURCE_ATTRIBUTES.Split(",")) {
        if ([string]::IsNullOrEmpty($pair)) {
            continue
        }

        $separator = $pair.IndexOf("=")
        if ($separator -lt 0) {
            continue
        }

        if ($pair.Substring(0, $separator) -eq $Key) {
            return $pair.Substring($separator + 1)
        }
    }

    return $null
}

function Test-OtelResourceAttributeValue {
    param(
        [string]$Value
    )

    return $Value -notmatch "[\s,;]"
}

function Add-OtelResourceAttribute {
    param(
        [string]$Key,
        [string]$Value
    )

    if (Test-OtelResourceAttributeKey -Key $Key) {
        return
    }

    $pair = "$Key=$Value"
    if ([string]::IsNullOrWhiteSpace($env:OTEL_RESOURCE_ATTRIBUTES)) {
        $env:OTEL_RESOURCE_ATTRIBUTES = $pair
    }
    else {
        $env:OTEL_RESOURCE_ATTRIBUTES = "$($env:OTEL_RESOURCE_ATTRIBUTES),$pair"
    }
}

if (-not [string]::IsNullOrWhiteSpace($env:COMPUTERNAME) -and (Test-OtelResourceAttributeValue -Value $env:COMPUTERNAME)) {
    Add-OtelResourceAttribute -Key "host.name" -Value $env:COMPUTERNAME
}
else {
    Write-Warning "OS hostname (COMPUTERNAME) is empty or contains a space, comma, or semicolon; skipping host.name."
}

if (-not [string]::IsNullOrWhiteSpace($DevId) -and -not (Test-OtelResourceAttributeKey -Key "enduser.id")) {
    if (Test-OtelResourceAttributeValue -Value $DevId) {
        Add-OtelResourceAttribute -Key "enduser.id" -Value $DevId
    }
    else {
        Write-Warning "COPILOT_DEV_ID contains a space, comma, or semicolon; skipping enduser.id."
    }
}

if (-not [string]::IsNullOrWhiteSpace($DevTeam) -and -not (Test-OtelResourceAttributeKey -Key "team.id")) {
    if (Test-OtelResourceAttributeValue -Value $DevTeam) {
        Add-OtelResourceAttribute -Key "team.id" -Value $DevTeam
    }
    else {
        Write-Warning "COPILOT_DEV_TEAM contains a space, comma, or semicolon; skipping team.id."
    }
}

$identity = "Telemetry identity: host.name=$(Get-OtelResourceAttributeValue -Key 'host.name')"
if (Test-OtelResourceAttributeKey -Key "enduser.id") {
    $identity = "$identity enduser.id=$(Get-OtelResourceAttributeValue -Key 'enduser.id')"
}
else {
    Write-Warning "COPILOT_DEV_ID is not set; telemetry will only be machine-differentiated (no developer identity)."
}
if (Test-OtelResourceAttributeKey -Key "team.id") {
    $identity = "$identity team.id=$(Get-OtelResourceAttributeValue -Key 'team.id')"
}

Write-Host "Copilot CLI telemetry configured for OTLP HTTP at $($env:OTEL_EXPORTER_OTLP_ENDPOINT)."
Write-Host "COPILOT_OTEL_CAPTURE_CONTENT=$($env:COPILOT_OTEL_CAPTURE_CONTENT)"
Write-Host $identity

if ($env:COPILOT_OTEL_CAPTURE_CONTENT -match "^(?i:true|1|yes)$") {
    Write-Warning "Content capture is enabled; prompts, code, paths, or secrets may be emitted."
}
