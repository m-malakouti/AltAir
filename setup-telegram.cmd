@echo off
setlocal
set "ALTAIR_TELEGRAM_ROOT=%~dp0"
title AltAir - Telegram bot token setup
echo Enter your Telegram bot token at the prompt. Input will be hidden.
echo The token will be stored in .NET user secrets, outside this project.
powershell.exe -NoLogo -NoProfile -Command "$ErrorActionPreference = 'Stop'; $secret = Read-Host 'Telegram bot token' -AsSecureString; try { $credential = [System.Net.NetworkCredential]::new('', $secret); $token = $credential.Password.Trim(); if ([string]::IsNullOrWhiteSpace($token) -or $token -match '\s') { throw 'Invalid token.' }; if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) { throw '.NET SDK was not found.' }; @{ 'Telegram:BotToken' = $token } | ConvertTo-Json -Compress | dotnet user-secrets set --project (Join-Path $env:ALTAIR_TELEGRAM_ROOT 'server\AltAir.MarketApi'); if ($LASTEXITCODE -ne 0) { throw 'Saving failed.' }; Write-Host 'Token saved successfully.' } catch { Write-Host 'Setup failed. Check the token and .NET SDK, then try again.'; exit 1 } finally { $token = $null; $credential = $null; if ($secret) { $secret.Dispose() } }"
echo.
pause
