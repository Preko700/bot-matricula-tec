import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = fileURLToPath(new URL('../', import.meta.url));
export const DATA = join(RAIZ, 'data'); // ignorado por git: credenciales cifradas, config, cachés y perfil del navegador
