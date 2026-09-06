<#
  Genera el informe semanal de Mecadactilo (export CSV + reportes Markdown).
  Uso manual:  pwsh -File scripts/generar-informe-semanal.ps1 [-semana 2026-W32]
  Para automatizarlo: agenda este script en el Programador de tareas de Windows
  (ver sección "Reportes semanales" en MANUAL.md).
#>
param(
  [string]$semana = ''
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $root

Write-Host "Generando informe semanal de Mecadactilo..." -ForegroundColor Cyan

if ($semana) {
  Write-Host "Semana: $semana"
  node "$root/scripts/export-firestore.mjs"
  node "$root/scripts/generate-weekly-report.mjs" --week $semana
} else {
  node "$root/scripts/export-firestore.mjs"
  node "$root/scripts/generate-weekly-report.mjs"
}

Write-Host ""
Write-Host "Listo. Revisa exports/reportes/ y edita los .md antes de enviarlos." -ForegroundColor Green