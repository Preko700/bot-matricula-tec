import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { DATA } from './rutas.ts';

export const RUTA_CRED = join(DATA, 'cred.json');

const UTF8 = '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false;';
const DESCIFRAR_PS =
  UTF8 +
  '$s = ConvertTo-SecureString $env:BOT_BLOB; [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))';
// DPAPI: el resultado solo lo puede descifrar este usuario de Windows en esta PC.
const GUARDAR_PS =
  "$s = Read-Host 'Clave del TEC (no se ve al escribir)' -AsSecureString; ($s | ConvertFrom-SecureString) | Set-Content -NoNewline -Path $env:BOT_OUT";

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
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const correo = (await rl.question('Correo @estudiantec.cr: ')).trim();
  rl.close();
  if (!/^[^@\s]+@estudiantec\.cr$/i.test(correo)) throw new Error('El correo debe terminar en @estudiantec.cr');
  const tmp = join(tmpdir(), `cred-${process.pid}-${Date.now()}.txt`);
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', GUARDAR_PS], { env: { ...process.env, BOT_OUT: tmp }, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('No se guardó la clave.');
    const blob = (await readFile(tmp, 'utf8')).trim();
    if (!blob) throw new Error('No se recibió ninguna clave.');
    await mkdir(dirname(ruta), { recursive: true });
    await writeFile(ruta, JSON.stringify({ correo, clave: blob }));
  } finally {
    await rm(tmp, { force: true }); // solo contiene la clave ya cifrada
  }
  console.log(`Listo: guardé tus credenciales cifradas en ${ruta}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  guardarCredenciales().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}
