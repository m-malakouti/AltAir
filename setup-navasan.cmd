@echo off
setlocal
set "ALTAIR_SETUP_ROOT=%~dp0"
title AltAir - Navasan token setup
echo Enter your Navasan token at the prompt. Input will be hidden.
echo Your token will be stored in .NET user secrets, outside this project.
echo.
powershell.exe -NoLogo -NoProfile -Command "$ErrorActionPreference = 'Stop'; $secret = Read-Host 'Navasan API token' -AsSecureString; try { $credential = [System.Net.NetworkCredential]::new('', $secret); $token = $credential.Password.Trim(); if ([string]::IsNullOrWhiteSpace($token)) { throw 'Token was empty. Please run this file again.' }; if ($token -match '\s') { throw 'Token contains whitespace. Copy only the token and try again.' }; if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) { throw '.NET SDK was not found.' }; @{ 'Navasan:ApiKey' = $token } | ConvertTo-Json -Compress | dotnet user-secrets set --project (Join-Path $env:ALTAIR_SETUP_ROOT 'server\AltAir.MarketApi'); if ($LASTEXITCODE -ne 0) { throw 'Saving failed.' }; Write-Host 'Token saved successfully.' } catch { Write-Host 'Setup failed. Check the input and .NET SDK, then try again.'; exit 1 } finally { $token = $null; $credential = $null; if ($secret) { $secret.Dispose() } }"
echo.
pause
