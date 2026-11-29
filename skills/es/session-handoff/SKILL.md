---
name: session-handoff
description: Relevo de sesión que sale de la máquina — reescribe la sección «Estado vivo» del plan en el que trabaja la sesión, lo commitea y lo sube, y entrega un prompt de arranque fijo para que otra sesión (en otra máquina u otro agente) siga sin preguntar. Úsala cuando el usuario diga "relevo", "haz el relevo", "handoff", "cierra la sesión", "resume antes de limpiar", cuando salte el aviso de contexto al tope, o cuando tras una compactación llegue la orden «GUARDIA DE RELEVO».
---

# Relevo de sesión

Cierra la sesión de modo que otro agente, en otra máquina u otro arnés, continúe **sin
preguntar**: el estado queda en el plan, dentro de git, no solo en el chat.

Audiencia: una instancia futura de ti, no una persona a la que informar. Es un artefacto
de continuidad, no un informe de estado.

**Convención:** los planes viven en `plans/` en la raíz del repo (o en la carpeta que diga
la variable `HANDOFF_PLANS_DIR`), un fichero Markdown por iniciativa. El estado actual va
en una única sección `## Estado vivo (<fecha>)`.

**El `cd` puede no persistir entre llamadas de terminal.** Usa siempre `git -C <repo>` y
rutas absolutas, donde `<repo>` es la raíz del repo (`git rev-parse --show-toplevel`).

## Pasos

### 1. Averigua el plan (el primero que exista)

1. Variable de entorno `HANDOFF_PLAN`: `echo "$HANDOFF_PLAN"`.
2. El plan de `plans/` que hayas leído o editado en esta sesión.
3. Si nada: pregunta al usuario **una sola vez** qué plan es. No adivines.
   Si no hay ninguno, crea `plans/<nombre-corto>.md` con un título y la sección de abajo.

### 2. Averigua el repo y la rama

```bash
git rev-parse --show-toplevel     # <repo>
git rev-parse --abbrev-ref HEAD   # <rama>
```

Si tu proyecto prohíbe commitear en la rama principal, crea antes una rama
(`git -C <repo> switch -c <nombre-del-plan>`) y úsala como `<rama>`.

### 3. Reescribe «## Estado vivo (<fecha>)»

Fichero: `<repo>/plans/<plan>.md` (ruta absoluta).

- Si `git -C <repo> status --short -- plans/<plan>.md` ya muestra cambios que **no son
  tuyos**, no los commitees: para y avisa.
- **Un solo estado vivo:** reescribe la sección que haya, no añadas otra al lado. Si lo
  anterior merece guardarse, muévelo a `plans/archivo/` y deja solo lo vigente. Si no hay
  sección, créala bajo el título.
- Contenido, breve y concreto:
  - Qué se hizo (con rutas relativas a la raíz del repo).
  - Qué quedó a medias: ramas, procesos, ficheros sin terminar.
  - **Siguiente paso concreto** (una acción, no una lista).
  - Preguntas abiertas para el usuario.

### 4. Commitea y sube

```bash
git -C <repo> diff --cached --name-only        # debe salir VACÍO; si no, para y avisa
git -C <repo> commit -m "relevo: <plan> — <AAAA-MM-DD HH:MM>" -- plans/<plan>.md
git -C <repo> push -u origin <rama>
```

El `-- <rutas>` limita el commit al plan: nunca arrastres lo que otro tenía en el índice.
Si el plan es nuevo, haz antes `git -C <repo> add -- plans/<plan>.md`.
Si el push falla, dilo en el chat: el relevo no ha salido de la máquina y el prompt de
arranque no sirve en otra.

### 5. Acaba SIEMPRE con este prompt de arranque, literal, en un bloque para copiar

```
cd <repo> && git checkout <rama> && git pull --ff-only
Lee plans/<plan>.md § Estado vivo y continúa con: <siguiente paso>.
```

Sustituye `<repo>`, `<rama>`, `<plan>` y el siguiente paso (una frase); no cambies nada
más. Debajo, fuera del bloque: «Si cualquiera de esos comandos falla, para y avisa.»

El `git pull --ff-only` es necesario: si el repo ya existe en la máquina de destino, sin él
el agente leería un Estado vivo viejo.

### 6. Resumen en el chat (breve)

Solo lo que el siguiente agente **no** encontrará en el plan:

- Procesos en segundo plano: PID + qué son + cómo pararlos — o «ninguno».
- Servidores de desarrollo y puertos — o «ninguno».
- Estado no versionado (ficheros sin commitear que no deben ir al plan, variables de
  entorno necesarias).
- Cómo comprobar que todo sigue funcionando: comando + resultado esperado.

## Reglas duras

1. **Nunca inventes estado.** Si algo no aplica, «ninguno».
2. **Rutas sin ambigüedad:** absolutas en el chat; en el plan, relativas a la raíz del repo.
3. **Procesos en segundo plano:** su PID y cómo pararlos son críticos.
4. **El relevo va en git**, no en una carpeta privada del agente que no viaja.
5. **No apiles relevos** como secciones hermanas: un solo «Estado vivo».
6. **Commit acotado:** solo el plan, con `-- <rutas>`.
7. Repasa la conversación entera, no solo los últimos turnos, pero no audites el disco:
   resume lo que pasó en ESTA sesión (más `git status` para ramas y ficheros).
8. Sin retrospectiva ni lista de tareas futuras: un único siguiente paso.
