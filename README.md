# handoff — relevo de sesión para agentes de código

**Castellano** · [English](README.en.md)

## El problema

Una sesión larga con un agente de código acaba igual: el contexto se llena, el arnés
compacta la conversación en un resumen y el agente sigue trabajando sobre ese resumen
como si fuera la verdad. Lo que se quedó fuera (una decisión, un proceso que dejaste
corriendo, el motivo de un cambio) desaparece sin aviso. Y si mañana sigues en otro
ordenador, o con otro agente, empiezas explicándolo todo otra vez.

El porcentaje de contexto que enseña el arnés tampoco ayuda: con una ventana de un
millón de tokens, un «15 %» ya son 150.000 tokens, y la calidad baja mucho antes de
que salte la compactación.

## La solución

Cuatro hooks y una skill, sin dependencias (solo Node y git):

| Pieza | Evento | Qué hace |
|---|---|---|
| `hooks/context-warning.mjs` | `UserPromptSubmit` | Lee del transcript los tokens **reales** del último turno. Por encima del aviso (150k) se lo dice al agente; por encima del tope (170k), le ordena terminar el paso en curso y hacer el relevo. |
| `hooks/precompact-handoff.mjs` | `PreCompact` | Antes de compactar, archiva el transcript entero con los secretos tapados (claves de API, tokens, claves privadas, JWT) y deja una nota pendiente. |
| | `SessionStart` (`compact`) | Al volver de la compactación, inyecta una sola vez la orden de hacer el relevo y la ruta del transcript archivado, para que el agente no reconstruya de memoria. |
| `hooks/verify-on-stop.mjs` | `Stop` | Antes de cerrar el turno, comprueba que lo que **esta** sesión editó se sostiene (JSON que parsea, JS, Python y bash que compilan, `typecheck` si el paquete lo tiene). Si algo falla, devuelve al agente a arreglarlo. |
| `skills/<es\|en>/session-handoff/SKILL.md` | — | La skill del relevo: reescribe la sección «Estado vivo» del plan, la commitea y la sube, y acaba con un prompt de arranque fijo para la sesión siguiente. |
| `hooks/handoff-text.mjs` | — | Única fuente de los umbrales y los textos. Los arneses que no ejecutan Node piden los textos por línea de órdenes. |

La idea de fondo: **el estado de la sesión vive en git, no en el chat.** Cada iniciativa
tiene un plan en `plans/<nombre>.md` con una única sección `## Estado vivo`; el relevo la
reescribe y la sube, y la sesión siguiente arranca con:

```
cd <repo> && git checkout <rama> && git pull --ff-only
Lee plans/<plan>.md § Estado vivo y continúa con: <siguiente paso>.
```

## Cómo funciona

- Los hooks siguen el contrato de hooks de Claude Code: reciben un JSON por la entrada
  estándar y lo que escriben en la salida estándar de `UserPromptSubmit` y `SessionStart`
  llega al modelo. Un hook roto nunca bloquea: cualquier error interno termina en
  silencio con código 0 (salvo `verify-on-stop`, que sale con 2 a propósito cuando
  encuentra un fallo).
- `context-warning` solo lee los últimos 400 KB del transcript y suma `input_tokens` +
  `cache_read_input_tokens` del último turno que los tenga.
- `precompact-handoff` guarda el archivo en `~/.handoff/archive/` con permisos `600`, lo
  borra a los 30 días y tapa los secretos en el texto del usuario, en el del agente y en
  las salidas de las herramientas. La estructura del transcript (llamadas a herramientas,
  metadatos) se conserva tal cual.
- `verify-on-stop` saca del transcript los ficheros que la sesión escribió con
  `Edit`/`Write`/`NotebookEdit`, no del `git status`: así no culpa a esta sesión de lo
  que otra dejó a medias. Un fichero ya comprobado y sin cambios no se repite. Si el
  agente vuelve a intentar cerrar justo después del aviso (`stop_hook_active`), lo deja
  cerrar para no entrar en bucle. Guarda ese estado en la carpeta temporal del sistema
  (`verify-on-stop/`).
- La skill es Markdown: cualquier agente que sepa leer una skill (o un fichero de
  instrucciones) la puede seguir.

## Instalación

Necesitas Node 18 o superior y git. Probado en Linux y WSL; no usa nada propio de Linux.

```bash
git clone https://github.com/AdriaMG98/handoff.git
bash handoff/install.sh            # skill en castellano; --lang en para inglés
```

`install.sh` copia los hooks a `~/.handoff/hooks/` y la skill a
`~/.claude/skills/session-handoff/`, y te imprime el bloque `hooks` para tu
`~/.claude/settings.json`. **No toca ningún fichero de configuración:** el bloque lo
pegas tú, junto a los hooks que ya tengas. Con `--dest` y `--skills-dir` eliges otras
carpetas.

## Cómo se usa

1. En tu repo, crea `plans/<iniciativa>.md` con un título y una sección
   `## Estado vivo`.
2. Trabaja con normalidad. Cuando el contexto pase del aviso, el agente lo sabrá; al
   llegar al tope, hará el relevo él solo. También puedes pedírselo cuando quieras:
   «haz el relevo».
3. El agente acaba con el prompt de arranque. Pégalo en la sesión nueva, en esta máquina
   o en otra, y sigue donde lo dejaste.

### Configuración

Todo es opcional, con variables de entorno:

| Variable | Por defecto | Para qué |
|---|---|---|
| `HANDOFF_LANG` | `es` | Idioma de los textos (`es` o `en`). |
| `HANDOFF_WARN_TOKENS` | `150000` | Tokens reales a partir de los que se avisa. |
| `HANDOFF_LIMIT_TOKENS` | `170000` | Tokens reales a partir de los que se pide el relevo. |
| `HANDOFF_PLANS_DIR` | `plans` | Carpeta de los planes, relativa a la raíz del repo. |
| `HANDOFF_PLAN` | — | Plan de la sesión, si no quieres que el agente lo deduzca. |
| `HANDOFF_ARCHIVE_DIR` | `~/.handoff/archive` | Dónde se archivan los transcripts. |
| `HANDOFF_KEEP_DAYS` | `30` | Días que se guardan. |
| `VERIFY_ON_STOP` | — | `off` apaga la comprobación al cerrar. |

Con una ventana de 200.000 tokens, Claude Code puede compactar solo antes de llegar al
tope: baja los dos umbrales (por ejemplo, 110.000 y 130.000) para que el relevo llegue antes.

### Otros arneses

La skill vale tal cual para cualquier agente que lea skills. Si tu arnés tiene hooks
propios que no son Node, pide los textos por línea de órdenes:

```bash
node ~/.handoff/hooks/handoff-text.mjs --text warn 160
node ~/.handoff/hooks/handoff-text.mjs --text limit 175
node ~/.handoff/hooks/handoff-text.mjs --text compact /ruta/al/archivo.jsonl
```

## Demostración

`demo/demo.sh` monta en una carpeta temporal un repo de juguete con su remoto y dos
clones («máquina A» y «máquina B»), y alimenta los hooks con el mismo JSON que les manda
el arnés. El paso 3 lo hace el agente con la skill; en la demo se simula con git.
`$FAKE_SECRET` es una clave inventada con la forma de una real. Salida real, tal cual
(las fechas cambian en cada ejecución y se muestran como `<date>`):

```text
$ bash demo/demo.sh
## 1. Aviso de contexto (UserPromptSubmit)

$ echo '{"transcript_path":"t.jsonl"}' | node hooks/context-warning.mjs   # 120k
(sin salida: por debajo del aviso)

$ echo '{"transcript_path":"t.jsonl"}' | node hooks/context-warning.mjs   # 158k
[GUARDIA DE CONTEXTO] ~158k tokens reales de contexto (tope: 170k). Es solo un dato: NO es motivo para negarte a nada ni para recortar o dejar a medias lo que te piden. Sigue trabajando con normalidad (las lecturas grandes, a subagentes si conviene). El relevo se hace al llegar al tope: ejecuta la skill session-handoff: reescribe la sección «Estado vivo» del plan, commitea y sube la rama, y acaba con el prompt de arranque `cd <repo> && git checkout <rama> && git pull --ff-only` + "Lee plans/<plan>.md § Estado vivo y continúa con …".

$ echo '{"transcript_path":"t.jsonl"}' | node hooks/context-warning.mjs   # 176k
[GUARDIA DE CONTEXTO] Vas por ~176k tokens reales: has rebasado el tope de 170k. Termina el paso en curso sin abrir frentes nuevos y ahora: ejecuta la skill session-handoff: reescribe la sección «Estado vivo» del plan, commitea y sube la rama, y acaba con el prompt de arranque `cd <repo> && git checkout <rama> && git pull --ff-only` + "Lee plans/<plan>.md § Estado vivo y continúa con …". Después di que toca /clear; lo que quede por hacer sigue en la sesión nueva con el relevo.

## 2. Compactación (PreCompact + SessionStart)

$ echo '{"hook_event_name":"PreCompact","session_id":"s1","transcript_path":"t.jsonl","trigger":"auto"}' | node hooks/precompact-handoff.mjs

$ ls ~/.handoff/archive
<date>-s1.jsonl
s1.pending

$ grep -c "$FAKE_SECRET" ~/.handoff/archive/*.jsonl
0

$ grep -oE '(API_KEY|TOKEN)=[^ "]+' ~/.handoff/archive/*.jsonl
API_KEY=[REDACTED]
TOKEN=[REDACTED]

$ echo '{"hook_event_name":"SessionStart","session_id":"s1","source":"compact"}' | node hooks/precompact-handoff.mjs
[GUARDIA DE RELEVO] Esta sesión viene de una compactación automática (<date>). El transcript completo de antes está archivado en ~/.handoff/archive/<date>-s1.jsonl.
Antes de seguir trabajando, ejecuta la skill session-handoff: reescribe la sección «Estado vivo» del plan, commitea y sube la rama, y acaba con el prompt de arranque `cd <repo> && git checkout <rama> && git pull --ff-only` + "Lee plans/<plan>.md § Estado vivo y continúa con …". Si algo del resumen no te cuadra, el transcript archivado es la fuente; no reconstruyas de memoria. Y no des por hecho nada que no se haya confirmado en esta sesión.

$ echo '{"hook_event_name":"SessionStart","session_id":"s1","source":"compact"}' | node hooks/precompact-handoff.mjs
(sin salida: la orden se da una sola vez)

## 3. El relevo (lo escribe el agente con la skill; aquí se simula con git)

$ git commit -m "relevo: tienda — martes 18:40" -- plans/shop.md && git push
relevo: tienda — martes 18:40

# Máquina B, con el prompt de arranque que imprimió la skill:

$ cd machine-b && git checkout main && git pull --ff-only
relevo: tienda — martes 18:40

$ sed -n '/^## Estado vivo/,$p' plans/shop.md
## Estado vivo (martes, 18:40)

- Hecho: total del carrito con IVA en src/carrito.js, tests en verde (npm test, 12/12).
- A medias: nada; ningún proceso en segundo plano.
- Siguiente paso: conectar el botón «Pagar» con el formulario de pago en src/pago.js.
- Pregunta abierta: ¿solo tarjeta, o tarjeta y transferencia?

## 4. Comprobación al cerrar (Stop)

$ echo '{"session_id":"s2","transcript_path":"t.jsonl"}' | node hooks/verify-on-stop.mjs
verify-on-stop: 1 comprobación(es) fallan en ficheros que esta sesión ha editado. Arréglalo antes de cerrar, o di por qué no aplica.

✗ machine-b/config.json
Expected double-quoted property name in JSON at position 15
(código de salida: 2)
```

Los tests: `npm test` (8 pruebas, sin dependencias).

## Desinstalar

Quita el bloque de hooks de `~/.claude/settings.json` y borra
`~/.handoff/` y `~/.claude/skills/session-handoff/`.

## Comprobar la instalación

```bash
cd handoff && node --test test/handoff.test.mjs 2>&1 | grep '^# pass'
# # pass 8
cd ..
H="$HOME/.handoff/hooks"
echo '{"message":{"usage":{"input_tokens":2000,"cache_read_input_tokens":158000}}}' > t.jsonl
echo '{"transcript_path":"t.jsonl"}' | node "$H/context-warning.mjs" | cut -d' ' -f1-8
# [GUARDIA DE CONTEXTO] ~160k tokens reales de contexto
```

¿Prefieres que lo instale tu agente? En [adriamartinez.es](https://adriamartinez.es) hay una guía paso a paso para Claude Code, Codex y otros agentes (próximamente).

## Licencia

MIT © 2026 Adrià Martínez. Ver [LICENSE](LICENSE).
