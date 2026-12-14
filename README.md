# Bot de matrícula TEC

Vigila los cupos del Sistema de Matrícula del TEC y matricula (o mejora de grupo) según la nota de los profesores en
MisProfesores.com y tus preferencias de horario. **Solo grupos de Campus Tecnológico Central Cartago.**

- **Cómo usarlo, paso a paso: [`GUIA.md`](GUIA.md)**
- Diseño: [`docs/superpowers/specs/2026-12-14-bot-matricula-design.md`](docs/superpowers/specs/2026-12-14-bot-matricula-design.md)
- Plan de implementación: [`docs/superpowers/plans/2026-12-14-bot-matricula.md`](docs/superpowers/plans/2026-12-14-bot-matricula.md)

## Antes de usarlo
- Revisa que el reglamento del TEC no prohíba la matrícula automatizada. Es tu responsabilidad.
- Arranca siempre en **modo simulación**: el bot decide y te avisa "haría X", pero no matricula. Apágala solo cuando lo hayas visto decidir bien.
- El bot **nunca elimina** una matrícula. Cambiar de grupo es agregar el grupo nuevo sobre el curso ya matriculado (así lo hace la página oficial).
- Si un cambio de grupo sale mal, el bot intenta volver al grupo anterior, te avisa y **pasa solo a simulación** hasta que tú la vuelvas a apagar.
- Mientras el bot está activo mantiene Windows despierto; un apagado o un corte de luz lo detiene.

## Requisitos
Node 24 y Google Chrome instalado (el bot usa el Chrome del sistema).

## Uso
```powershell
npm install
npm run credenciales   # una vez: guarda tu correo @estudiantec.cr y tu clave cifrados con DPAPI (solo tu usuario de Windows los lee)
npm start              # abre http://127.0.0.1:4317
```
La clave nunca se imprime ni sale de tu PC. Todo lo que genera el bot vive en `data/` (ignorado por git).

### La interfaz (`http://127.0.0.1:4317`)
1. **Planes y cursos**: elige los planes que sigues (2103, 710, 1320 y los que importes), marca los cursos a vigilar y ordénalos por prioridad. Si dos cursos chocan de horario, gana el de mayor prioridad.
2. **Preparar**: abre TEC Digital en una ventana de Chrome e inicia sesión **tú** (TEC Digital pide reCAPTCHA; el bot nunca escribe nada en ese formulario). Con la sesión puedes cargar la **guía de horarios** del periodo, ver los grupos con la nota de sus profesores, calcular tu **horario ideal** e **importar otro plan** de estudios del expediente.
3. **Reglas**: máximo de cursos, cada cuántos segundos revisa (mínimo 60), cuánto debe mejorar un grupo para cambiarte, y la rejilla de horario (preferido / bloqueado, con teclado y con aplicación rápida).
4. **Estado**: qué está haciendo el bot, los grupos de cada curso con su puntaje, los últimos eventos, y los interruptores de iniciar/detener y de simulación (apagarla pide confirmación).

La interfaz cumple WCAG 2.2 AA y se prueba con axe en tema claro y oscuro (`npm test`).

### Cómo decide
- Un grupo es válido si es de la sede permitida, tiene cupo, no cae en una hora bloqueada y no choca con lo ya matriculado.
- Puntaje = nota del profesor (la de ese curso si tiene suficientes reseñas recientes, si no la general) + peso × fracción de horas preferidas.
- **Asegurar y mejorar**: primero toma un grupo válido de cada curso vigilado (el que mejor encaja en el conjunto, sin quitarle el lugar a un curso de mayor prioridad) y después cambia de grupo solo si el nuevo mejora el puntaje al menos el umbral y ambos tienen reseñas suficientes.
- **Antes de tu cita** el bot ya lee los grupos y deja en "Estado" la lista preparada, en el orden en que va a matricular.
- **Ráfaga al abrirse la cita**: dispara de inmediato, sin releer ni pausar, el mejor grupo de cada curso en orden de prioridad; si uno falla pasa al siguiente
  en el acto, y verifica una sola vez al final. Después sigue el ciclo normal (una acción por ciclo, cada 60 s o más) para mejorar y agarrar cupos que se liberen.
- Correquisitos (laboratorios): el bot pide el grupo del correquisito que no choque. Si se piden dos o más, te avisa y lo dejas a mano.

## Estado de la verificación
Probado con el servidor del Sistema de Matrícula simulado (210 pruebas automáticas) y contra los contratos reales leídos el 14/12/2026.
**Falta la verificación en vivo con tu cuenta** (ver "Primera corrida" abajo): el inicio de sesión del bot y, sobre todo, que `AgregarMatricula` cambie de grupo de forma atómica.

### Primera corrida (la hacemos juntos)
1. `npm run credenciales` en tu terminal.
2. `npm start` y, con una matrícula abierta, **inicia el bot en simulación**: comprueba que ve la convocatoria y tu cita, los grupos, y que los "haría X" tengan sentido.
3. Durante tu cita, desactiva la simulación con **un solo curso** vigilado y confirma en la página oficial el resultado de un agregar y, si se puede, de un cambio.
4. Si el cambio no resulta atómico, pon `umbralCambio` en 10 (los cambios quedan desactivados) y el bot seguirá solo agregando.

## Límites conocidos
- No se sabe qué controla `TIEMPO_USO` de la cita; el bot lo registra en cada ciclo para entenderlo.
- Si la PC se apaga o se suspende por otra causa, el bot se detiene.
- La sesión de TEC Digital expira: la página "Preparar" te pide volver a iniciarla a mano. El Sistema de Matrícula (lo crítico) no depende de ella.
- No cubre el Gestor de Inclusiones (otro sistema, cerrado hasta el periodo de inclusiones).

## Desarrollo
```powershell
npm test         # pruebas (Node + Chrome para las de la interfaz)
npm run check    # tipos
```
