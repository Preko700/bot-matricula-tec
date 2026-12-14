import { spawn } from 'node:child_process';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA } from './rutas.ts';

const RUTA_LOG = join(DATA, 'eventos.log');
// El toast sale a nombre de Windows PowerShell (su AUMID), que Windows ya reconoce.
const AUMID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';
const TOAST_PS = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$t = $x.GetElementsByTagName('text')
$t.Item(0).AppendChild($x.CreateTextNode($env:T_TITULO)) | Out-Null
$t.Item(1).AppendChild($x.CreateTextNode($env:T_TEXTO)) | Out-Null
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${AUMID}').Show([Windows.UI.Notifications.ToastNotification]::new($x))
`;
// SetThreadExecutionState vale mientras viva el hilo: el script se queda en un bucle y termina solo si muere el bot.
const DESPIERTO_PS = `
Add-Type -Namespace W -Name P -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
[void][W.P]::SetThreadExecutionState([uint32]2147483649)
while (Get-Process -Id $env:PADRE -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 5 }
`;

const lanzar = (script: string, env: Record<string, string>) =>
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], {
    env: { ...process.env, ...env },
    stdio: 'ignore',
    windowsHide: true,
  });

// Notificación de Windows + una línea en data/eventos.log. Nunca lanza: avisar no debe tumbar al bot.
export function avisar(titulo: string, texto: string): void {
  const linea = `${new Date().toISOString()}\t${titulo}\t${texto}`.replace(/[\r\n]+/g, ' ') + '\n';
  void mkdir(DATA, { recursive: true }).then(() => appendFile(RUTA_LOG, linea)).catch(() => {});
  try {
    lanzar(TOAST_PS, { T_TITULO: titulo, T_TEXTO: texto }).on('error', () => {}).unref();
  } catch {
    // sin toast: queda el registro y la página
  }
}

// Evita que Windows se suspenda mientras el bot está activo. Devuelve la función que lo libera.
export function mantenerDespierto(): () => void {
  const hijo = lanzar(DESPIERTO_PS, { PADRE: String(process.pid) });
  hijo.on('error', () => {});
  const liberar = () => {
    if (!hijo.killed) hijo.kill();
  };
  process.once('exit', liberar);
  return () => {
    process.off('exit', liberar);
    liberar();
  };
}
