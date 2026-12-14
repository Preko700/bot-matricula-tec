# Bot de matrícula TEC

Vigila los cupos del Sistema de Matrícula del TEC y matricula (o mejora de grupo) según profesores de
MisProfesores.com y tus preferencias de horario. Solo grupos de **Campus Tecnológico Central Cartago**.

Diseño: `docs/superpowers/specs/2026-12-14-bot-matricula-design.md`.
Plan: `docs/superpowers/plans/2026-12-14-bot-matricula.md`.

## Antes de usarlo
- Revisa que el reglamento del TEC no prohíba la matrícula automatizada. Es tu responsabilidad.
- Arranca siempre en **simulación**: el bot avisa "haría X" pero no matricula. Apágala solo cuando lo hayas visto decidir bien.
- Mientras el bot está activo mantiene Windows despierto; un apagado o corte de luz lo detiene.

## Uso
```powershell
npm install
npm run credenciales   # guarda tu correo @estudiantec.cr y tu clave cifrados con DPAPI (solo tu usuario de Windows los lee)
npm start              # abre http://127.0.0.1:4317
npm test               # pruebas
npm run check          # tipos
```

La clave nunca sale de tu PC ni se imprime. `data/` está en `.gitignore`.

## Estado
En construcción. Se actualiza este archivo al terminar cada tarea del plan.
