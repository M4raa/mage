# Anade o quita la carpeta del lanzador `mage` del PATH del USUARIO (U9). Lo llaman Mage (bienvenida, `add` o `remove`)
# y su desinstalador NSIS (`remove`).
# Lee y escribe el valor del registro SIN expandir (%USERPROFILE%... se conservan tal cual) y como REG_EXPAND_SZ;
# compara sin distinguir mayusculas ni la barra final. Con -Broadcast avisa a Windows del cambio (WM_SETTINGCHANGE),
# porque Mage no puede mandarlo desde Node; el desinstalador no lo pasa: ya lo manda NSIS.
param(
  [ValidateSet('add', 'remove')][string]$Action,
  [string]$Directory,
  [switch]$Broadcast
)

# Las terminales nuevas leen el PATH nuevo sin cerrar sesion. Mismo plazo que el aviso de NSIS.
function Send-EnvironmentChange {
  Add-Type -Namespace MagePath -Name Native -MemberDefinition @'
[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);
'@
  $HWND_BROADCAST = [IntPtr]0xffff
  $WM_SETTINGCHANGE = 0x1A
  $SMTO_ABORTIFHUNG = 0x2
  $result = [UIntPtr]::Zero
  [void][MagePath.Native]::SendMessageTimeout($HWND_BROADCAST, $WM_SETTINGCHANGE, [UIntPtr]::Zero, 'Environment', $SMTO_ABORTIFHUNG, 5000, [ref]$result)
}

# Puro: el PATH nuevo a partir del actual. Solo toca la carpeta (quita cualquier copia previa y, al añadir, la pone al
# final, antes de un `;` final si lo hay); el resto, entradas vacias incluidas, queda tal cual: añadir y quitar deja el
# valor del usuario identico.
function Update-PathValue([string]$Current, [string]$Target, [string]$Mode) {
  $normalized = $Target.TrimEnd('\')
  $others = @(($Current -split ';') | Where-Object { $_ -eq '' -or $_.TrimEnd('\') -ine $normalized })
  if ($Current -eq '') { $others = @() }
  if ($Mode -ne 'add') { return ($others -join ';') }
  $prefix = $others
  $suffix = @()
  if ($others.Count -gt 0 -and $others[-1] -eq '') {
    $prefix = if ($others.Count -gt 1) { @($others[0..($others.Count - 2)]) } else { @() }
    $suffix = @('')
  }
  return ((@($prefix) + $normalized + $suffix) -join ';')
}

if ($Action -eq '') { return }
if ($Directory -eq '') { throw "Falta -Directory (accion: $Action)" }
$ErrorActionPreference = 'Stop'
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
try {
  $current = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $next = Update-PathValue $current $Directory $Action
  if ($next -eq '') { $key.DeleteValue('Path', $false) }
  else { $key.SetValue('Path', $next, [Microsoft.Win32.RegistryValueKind]::ExpandString) }
} finally {
  $key.Close()
}
if ($Broadcast) { Send-EnvironmentChange }
