# Guía paso a paso

Para usar el bot en cada matrícula. Los comandos se escriben en **PowerShell normal** (no "como administrador").

## 0. Qué necesitas
- Node 24 y Google Chrome instalados (ya los tienes).
- Tu correo `@estudiantec.cr` y tu clave del Sistema de Matrícula.
- La PC encendida, con internet y **sin suspenderse** mientras el bot trabaje.

## 1. Abrir la terminal en la carpeta del proyecto
Abre PowerShell y entra a la carpeta (importante: si ves `C:\WINDOWS\system32`, estás en el lugar equivocado):

```powershell
cd C:\Users\adrim\Downloads\bot-matricula-tec
```

## 2. Primera vez (una sola vez)
Instalar las dependencias:

```powershell
npm install
```

Guardar tus credenciales, cifradas y solo legibles por tu usuario de Windows:

```powershell
npm run credenciales
```

1. Se abre una **ventana de PowerShell aparte** (puede quedar detrás de otras).
2. Escribe tu correo **completo**: `tu.usuario@estudiantec.cr`, y Enter.
3. Pega tu clave (no se ve al escribir, es normal) y Enter.
4. No cierres la ventana con la X: dice "Listo" y se cierra sola. En la terminal verás "guardé tus credenciales cifradas".

> **Antes de guardar,** prueba tu clave entrando a mano a `https://tec-appsext.itcr.ac.cr/Matricula/`. Si el bot intenta con una clave mala, suma intentos fallidos contra tu cuenta y el TEC podría bloquearla. Si cambias la clave algún día, repite este paso.

## 3. Arrancar el bot

```powershell
npm start
```

Verás `Bot de matrícula TEC listo: http://127.0.0.1:4317`. **Deja esa terminal abierta**: si la cierras, el bot se apaga. Abre `http://127.0.0.1:4317` en el navegador.

Arranca siempre en **modo simulación**: decide y te avisa, pero no matricula.

## 4. Configurarlo (en la página)
**Planes y cursos**
1. Marca en "Planes que sigues" tus planes (2103, 710, 1320…).
2. Elige un plan y marca los cursos que quieres que vigile.
3. Ordénalos en "Cursos que vigila el bot": arriba = mayor prioridad. Si dos cursos chocan de horario, gana el de más arriba.
4. Si un curso tiene correquisito (por ejemplo un laboratorio), la página te ofrece agregar el par.

**Reglas**
- *Máximo de cursos a llevar*: cuántos quieres en total. Aunque el sistema te deje 5, aquí pones 2 o 3.
- *Segundos entre revisiones*: mínimo 60. *Durante tu cita*: por defecto 10 (solo los 20 minutos de tu cita).
- *Mejora mínima para cambiarte de grupo*: solo te cambia si el profesor nuevo es mejor por al menos esto (sobre 10).
- La **rejilla de horario**: cada celda es una hora. "Preferido" suma puntos; "Bloqueado" nunca se elige. Se mueve con las flechas y se cambia con Espacio o Enter. Abajo del título hay una "aplicación rápida" (por ejemplo, bloquear los viernes de 7 a 9).

**Preparar** (opcional, pero útil antes de la matrícula)
1. "Abrir TEC Digital": se abre Chrome. **Inicias sesión tú** (pide una verificación reCAPTCHA; el bot nunca escribe nada ahí).
2. Elige el periodo y "Cargar guía de horarios" (tarda un par de minutos). Verás los grupos, sus profesores y la nota de cada uno.
3. "Calcular horario ideal": el mejor horario posible con tus cursos y reglas.
4. "Importar un plan": trae de tu expediente otro plan de estudios para poder elegir sus cursos.

## 5. Antes de la matrícula: dejarlo vigilando
1. Pestaña **Estado** → "Iniciar bot" (con la simulación marcada).
2. En unos segundos debe decir "Esperando tu cita" y mostrar la fecha de tu cita y cuánto dura.
3. En "Últimos eventos" aparece la **Lista preparada para tu cita, en este orden: 1. … 2. …**: es lo que matriculará primero. Si dice "todavía no hay ningún grupo válido", es que ahora no hay cupo, o los grupos son de otra sede o chocan.
4. Deja la PC encendida y la terminal abierta. El bot la mantiene despierta, pero un apagado o un corte de luz lo detiene.

## 6. El día de tu cita
- **Al empezar tu cita** (el bot ya estaba esperando) dispara de inmediato, en orden de prioridad, el mejor grupo de cada curso. Si uno falla pasa al siguiente. Verifica una sola vez al final.
- **Durante los 20 minutos** revisa cada 10 s por si se libera algún cupo.
- **En simulación** te llega una notificación de Windows ("Haría matricular X") y tú matriculas a mano. **En real** el bot matricula y te avisa ("Matriculado X grupo N").
- **Para que matricule de verdad:** en Estado, desmarca "Modo simulación". Te pide confirmación; solo entonces el bot actúa. La primera vez hazlo con **un solo curso** vigilado y confirma en la página oficial que quedó bien.
- **Si algo sale raro** (una alerta roja): el bot intenta volver al grupo anterior, **pasa solo a simulación** y te avisa. Revisa tu matrícula en la página oficial. Para volver a dejarlo actuar, apaga la simulación otra vez.

## 7. Detenerlo
- En la página: Estado → "Detener bot".
- O en la terminal donde corre: **Ctrl + C**.

## 8. Si algo falla
| Síntoma | Qué hacer |
|---|---|
| `npm` dice que no encuentra `package.json` o `EPERM` en `system32` | Estás en PowerShell de administrador o en otra carpeta. Cierra esa ventana y haz el paso 1. |
| "La contraseña ingresada es incorrecta" / el bot queda "En pausa" | No reintentes. Detén el bot, prueba tu clave a mano en la página y repite `npm run credenciales` con la correcta. |
| `npm run credenciales`: "Falta el correo o no termina en @estudiantec.cr" | Escribiste el correo sin el dominio, o pegaste la clave en el primer campo. Repite con el correo completo. |
| "La ventana se cerró antes de terminar" | Cerraste la ventana de PowerShell. Repite y espera el "Listo". |
| "El puerto 4317 está ocupado" | Ya hay un bot abierto. Ciérralo o usa otro puerto: `$env:PUERTO = 4400; npm start` |
| Fase "Fuera de periodo" | No hay una matrícula abierta ahora. Revisa los 10 minutos siguientes: el bot lo vuelve a mirar solo. |
| Preparar: "Abre TEC Digital primero" o "venció la sesión" | Vuelve a "Abrir TEC Digital" e inicia sesión en esa ventana. |
| No llegan las notificaciones de Windows | Revisa que "No molestar" / "Asistente de concentración" esté apagado. El registro queda en `data\eventos.log` y en la pestaña Estado. |
| "Usuario bloqueado" | El sistema indica documentación pendiente en Admisión y Registro. El bot se detiene solo. |

## 9. Dónde queda cada cosa
Todo lo que genera el bot está en la carpeta `data\` (no se sube a git):
- `cred.json`: tu correo y tu clave **cifrada** (solo tu usuario de Windows puede descifrarla).
- `config.json`: tus cursos, reglas y horario.
- `eventos.log`: historial de avisos.
- `guia.json`, `profes.json`, `mp-escuelas.json`: cachés de la guía de horarios y de MisProfesores.
- `perfil-tecdigital\`: el perfil de Chrome de la ventana de TEC Digital.

## 10. En cada periodo nuevo
1. `npm start` y abre la página.
2. Ajusta los cursos y su prioridad (Planes y cursos) y, si cambió, el máximo de cursos (Reglas).
3. En Preparar, carga la guía del periodo nuevo y mira el horario ideal.
4. Inicia el bot en simulación unos minutos antes y comprueba que dice "Esperando tu cita" con la fecha correcta.

## Nota importante
Revisa que el reglamento del TEC no prohíba la matrícula automatizada: es tu responsabilidad. El bot nunca elimina matrículas ni toma grupos de otras sedes.
