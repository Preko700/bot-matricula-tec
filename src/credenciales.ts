import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DATA } from './rutas.ts';

export const RUTA_CRED = join(DATA, 'cred.json');

const UTF8 = '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false;';
const DESCIFRAR_PS =
  UTF8 +
  '$s = ConvertTo-SecureString $env:BOT_BLOB; [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))';
// Todo se pide en UNA ventana de PowerShell aparte (consola propia): así no depende de cómo Node maneja la entrada de la terminal
// donde corre `npm`, y la clave no queda en el historial de esa terminal. DPAPI: solo este usuario de Windows puede descifrarla.
export const PEDIR_PS = `
$c = Read-Host 'Correo @estudiantec.cr'
$s = Read-Host 'Clave del TEC (no se ve al escribir; puedes pegarla)' -AsSecureString
if ($s.Length -eq 0) { Write-Host 'No se recibio ninguna clave. Cierra esta ventana y vuelve a intentarlo.'; Start-Sleep -Seconds 6; exit 1 }
Set-Content -NoNewline -Path $env:BOT_OUT -Value ($c.Trim() + [Environment]::NewLine + ($s | ConvertFrom-SecureString))
Write-Host 'Listo. Ya puedes cerrar esta ventana.'
Start-Sleep -Seconds 2
`;

export function parsearSalida(texto: string): { correo: string; blob: string } {
  const [correo = '', blob = ''] = texto.split(/\r?\n/).map((l) => l.trim());
  if (!/^[^@\s]+@estudiantec\.cr$/i.test(correo)) throw new Error('Falta el correo o no termina en @estudiantec.cr');
  if (!blob) throw new Error('No se recibió ninguna clave.');
  return { correo, blob };
}

export function descifrar(blob: string): string {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', DESCIFRAR_PS], {
    env: { ...process.env, BOT_BLOB: blob },
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error('No pude descifrar la clave (otro usuario de Windows o archivo dañado). Corre: npm run credenciales');
  return r.stdout.replace(/\r?\n$/, '');
}

export async function leerCredenciales(ruta = RUTA_CRED): Promise<{ correo: string; clave: string }> {
  let j: { correo: string; clave: string };
  try {
    j = JSON.parse(await readFile(ruta, 'utf8'));
  } catch {
    throw new Error('No encontré tus credenciales guardadas. Corre: npm run credenciales');
  }
  return { correo: j.correo, clave: descifrar(j.clave) };
}

export async function guardarCredenciales(ruta = RUTA_CRED): Promise<void> {
  const tmp = join(tmpdir(), `cred-${process.pid}-${Date.now()}.txt`);
  const codificado = Buffer.from(PEDIR_PS, 'utf16le').toString('base64'); // sin archivos .ps1 ni política de ejecución
  console.log('Se abrirá una ventana de PowerShell: escribe ahí tu correo @estudiantec.cr y tu clave (puedes pegarla). Te espero aquí.');
  try {
    spawnSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `Start-Process powershell.exe -Wait -ArgumentList '-NoProfile','-EncodedCommand','${codificado}'`],
      { env: { ...process.env, BOT_OUT: tmp }, stdio: 'inherit' },
    );
    let salida: string;
    try {
      salida = await readFile(tmp, 'utf8');
    } catch {
      throw new Error('No se guardó nada: la ventana se cerró antes de terminar.');
    }
    const { correo, blob } = parsearSalida(salida);
    await mkdir(dirname(ruta), { recursive: true });
    await writeFile(ruta, JSON.stringify({ correo, clave: blob }));
  } finally {
    await rm(tmp, { force: true }); // solo contiene el correo y la clave ya cifrada
  }
  console.log(`Listo: guardé tus credenciales cifradas en ${ruta}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  guardarCredenciales().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}
