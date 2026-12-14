import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { descifrar, leerCredenciales, parsearSalida, PEDIR_PS } from '../src/credenciales.ts';

const windows = process.platform === 'win32';

// Cifra como lo hace `guardarCredenciales` (DPAPI del usuario actual) pero sin pedir nada por teclado.
function cifrar(clave: string): string {
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', '$env:T_CLAVE | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString'],
    { env: { ...process.env, T_CLAVE: clave }, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test('DPAPI: descifra lo que se cifró, con caracteres raros', { skip: !windows }, () => {
  const clave = 'Clave ñandú "1" $x `y` 100%';
  const blob = cifrar(clave);
  assert.notEqual(blob, clave);
  assert.equal(descifrar(blob), clave);
});

test('leerCredenciales lee el archivo y descifra la clave', { skip: !windows }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cred-'));
  try {
    const ruta = join(dir, 'cred.json');
    await writeFile(ruta, JSON.stringify({ correo: 'persona@estudiantec.cr', clave: cifrar('secreta') }));
    assert.deepEqual(await leerCredenciales(ruta), { correo: 'persona@estudiantec.cr', clave: 'secreta' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('leerCredenciales explica qué hacer si no hay archivo', async () =>
  await assert.rejects(leerCredenciales(join(tmpdir(), 'no-existe-cred.json')), /npm run credenciales/));

test('parsearSalida lee el correo y la clave cifrada que escribe la ventana de PowerShell', () => {
  assert.deepEqual(parsearSalida('ad.monge@estudiantec.cr\r\n01000000d08c9ddf\r\n'), { correo: 'ad.monge@estudiantec.cr', blob: '01000000d08c9ddf' });
  assert.deepEqual(parsearSalida('  Ad.Monge@ESTUDIANTEC.CR \n abc123 '), { correo: 'Ad.Monge@ESTUDIANTEC.CR', blob: 'abc123' });
});

test('parsearSalida rechaza un correo que no es @estudiantec.cr o una clave vacía', () => {
  assert.throws(() => parsearSalida('persona@gmail.com\nabc'), /@estudiantec\.cr/);
  assert.throws(() => parsearSalida('persona@estudiantec.cr\n'), /clave/);
  assert.throws(() => parsearSalida(''), /correo/i);
});

test('la ventana nunca imprime ni guarda la clave en claro: solo el resultado de ConvertFrom-SecureString', () => {
  assert.match(PEDIR_PS, /-AsSecureString/);
  assert.match(PEDIR_PS, /ConvertFrom-SecureString/);
  assert.doesNotMatch(PEDIR_PS, /AsPlainText|SecureStringToBSTR|Write-Host \$s/);
});
