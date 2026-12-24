# CHAKA BOT — Bot de WhatsApp para grupos

El bot que manda en el grupo. Divertido, con IA, stickers (incluidos animados y con audio), juegos, XP, niveles y herramientas de administración.

> **⚠️ AVISO IMPORTANTE — LEE ANTES DE USAR**
>
> Este bot usa **Baileys** (`@whiskeysockets/baileys`), una biblioteca que se conecta a WhatsApp Web (multi-dispositivo). Es una integración **NO OFICIAL**: WhatsApp no la aprueba y **no existe una API oficial que soporte grupos** — la WhatsApp Cloud API (oficial) NO permite bots en grupos, solo mensajes 1 a 1 con plantillas aprobadas. Por eso Baileys es la única forma de que un bot funcione dentro de grupos.
>
> **Riesgos reales:**
> - WhatsApp puede **desconectar la sesión** en cualquier momento y pedir escanear el QR de nuevo.
> - En casos extremos, el número puede recibir una **suspensión temporal o bloqueo**.
> - **Usa SIEMPRE un número secundario** para el bot, nunca tu número personal.
> - No uses el bot para spam ni mensajes en masa: eso es lo que más provoca bloqueos.
>
> El bot está hecho para minimizar riesgos (rate limiting, sin mensajes en masa, reconexión automática), pero el riesgo **no se puede eliminar por completo**. Si la sesión se cierra, el bot borra las credenciales y genera un QR nuevo: solo hay que escanearlo de nuevo.

## Qué hace CHAKA BOT

| Área | Funciones |
|---|---|
| 💬 Comandos | 323 comandos en español (`/menu`, `/ping`, `/info`, `/estado`, `/perfil`, `/grupo`, `/admins`, `/reglas`...) |
| 🤖 IA (Gemini) | `/ia`, `/resumir`, `/traducir`, `/transcribir`, `/explicar` (visión), `/ocr`, `/reset`. Responde a menciones, a respuestas a sus mensajes o en modo conversacional por grupo (apagado por defecto). |
| 🎨 Stickers | Imagen → WebP 512×512, GIF/vídeo → animado (máx. 6 s), texto → sticker, `/toimg`, `/tomedia`, packs (`/pack`). |
| 🎵 Audio 30 | `/audio30`: audio de hasta 30 s + imagen → **vídeo corto MP4** (ver nota abajo). |
| 🎲 Juegos y social | XP y niveles, `/top`, `/rank`, `/nivel`, `/juego`, `/dado`, `/moneda`, `/8ball`, `/ppt`, `/jugada`, `/adivinanza`, `/adivina`, `/ship`, `/roast`, `/frase`, `/reto`, `/meme`, `/sorteo`, `/encuesta`, `/apodo`, `/trivia`, `/triviagrupo`, `/anagrama`, `/completa`, `/mates`, `/distinto`, `/adivinapj`, `/mayormenor`, `/uno`, `/ttt`, `/c4`, `/damas`, `/naval`, `/duelo`, `/impostor`, `/mafia`, `/aceptar`, `/rendirse`. |
| 🛡️ Admin | Bienvenida/despedida, reglas, advertencias (3 → acción), antispam, antilink, `/mute`, `/ban`, `/unwarn`, log de acciones, configuración por grupo. |
| 🖥️ Panel web | Estado, número conectado, grupos con miembros, estadísticas reales (mensajes, comandos, stickers, stickers con sonido, top XP), prender/apagar grupos, **prender/apagar cada comando por grupo** (`/comandos`), QR. Protegido con contraseña. |

## Requisitos

- **Node.js 20 o superior** (probado con Node 24)
- **ffmpeg** instalado en el sistema (para stickers animados y audio30)
- **yt-dlp** — binario standalone en `bin/yt-dlp` (versión 2026.12.12), llamado por ruta absoluta por el bot para `/play`, `/ytvideo`, `/sapro`, `/tt`, `/ig`, `/tw` y `/yt`. Si lo actualizas, cambia ese archivo y comprueba con `bin/yt-dlp --version`. Máximo 2 descargas simultáneas (protección de infraestructura, no límite por usuario).
- Un **número de WhatsApp secundario** (solo para el bot)
- Clave de **Gemini API** (gratis) para la IA — sin ella, `/ia` y compañía avisan que falta la clave y no inventan respuestas

## Instalación rápida (local)

```bash
git clone <tu-repo> el-jefe-bot
cd el-jefe-bot
npm install
cp .env.example .env
# Edita .env: pon tu GEMINI_API_KEY y cambia PANEL_PASSWORD
npm run build
npm start
```

Al arrancar, el bot muestra un **QR en la terminal** y lo guarda en `data/qr.png` (también visible en el panel).

### 1. Consigue tu clave de Gemini (gratis)

1. Entra a https://aistudio.google.com/app/apikey
2. Crea una clave de API
3. Ponla en `.env` como `GEMINI_API_KEY=<redacted>`
4. Reinicia el bot

Sin clave, el bot funciona igual (comandos, stickers, juegos, admin), pero la IA responde que no está configurada.

### 2. Conecta el número secundario

1. En el teléfono del **número secundario**, abre WhatsApp
2. Ve a **Ajustes → Dispositivos vinculados → Vincular un dispositivo**
3. Escanea el QR de la terminal (o de `data/qr.png` / el panel)
4. La sesión queda guardada en la carpeta `auth/` — no la borres

### 3. Activa el bot en tu grupo

1. Agrega el número del bot al grupo
2. Un admin del grupo escribe `/activar`
3. Listo. Escribe `/menu` para ver todo

> El bot **solo responde en grupos activados** con `/activar`. En grupos sin activar, ignora todo en silencio (excepto `/activar`).

## Instalación con Docker

```bash
cp .env.example .env
# Edita .env
docker compose up -d --build
docker compose logs -f el-jefe   # aquí ves el QR
```

La sesión (`./auth`) y la base de datos (`./data`) quedan en volúmenes locales: si reinicias el contenedor, no hace falta escanear de nuevo.

## Deploy 24/7

Opciones que funcionan bien (elige una):

- **VPS (recomendado):** cualquier VPS con Ubuntu + Docker. Clona el repo, `docker compose up -d`, listo. Es lo más estable y barato.
- **Railway / Render:** haz deploy del Dockerfile. Recuerda que la carpeta `auth/` tiene que ser persistente (volumen) o tendrás que escanear el QR en cada reinicio. En Render usa un "Persistent Disk" montado en `/app/auth` y otro en `/app/data`.
- **Tu propio PC/servidor casero:** `npm start` con un gestor de procesos (`pm2 start dist/src/index.js --name el-jefe`).

## Comandos (resumen)

Escribe `/menu` en el grupo para ver todos con descripción. Los principales:

```
/menu /ayuda /ping /info /estado /perfil /grupo /admins /reglas
/ia [mensaje] /reset /traducir [idioma] [texto] /resumir
/transcribir /explicar /ocr
/sticker /s /toimg /tomedia /stickertexto /stickeranimado
/audio30 /stickerconaudio /pack
/top /rank /nivel /juego /dado /moneda /8ball /ppt
/ship /roast /frase /reto /meme /sorteo /encuesta /apodo
/adivinanza
/activar /desactivar /bienvenida /despedida /antispam /antilink
/mute /unmute /ban /warn /warnings /unwarn /setrules /mutados
/play /song /cancion /ytmp3 /ytvideo /video /sapro /stickerpro /sa
/tt /tiktok /tiktokdl /ig /instagram /reel /tw /twitter /tweet
/yt /youtube /ytmp4
/sinfranjas /volumen /cortar /tomp3 /tomp4 /quality
/calcular /hora /formato /contador
/trabajar /crimen /robar /mendigar /cazar /minar /hackear
/streamear /pescar /aventura /apostar /transferir /banco
/depositar /retirar /ruleta /blackjack /bj /ahorcado /wordle
/economia /registro /prostituirse /ranking /tienda /comprar
/inventario /usar /editarperfil /setbio /setcolor /setfondo
/sp /wm /buscapack /reaccionsticker /rezise /manga /mangadl
```

**Solo prefijo `/`:** el bot ignora todo mensaje que empieza con `.` (para no chocar con el otro bot del mismo número). Ningún comando ni alias usa `.`.

Sin límites diarios en descargas ni en stickers con sonido. `/sapro` (alias `/sa`, `/stickerpro`) y `/audio30` mandan **stickers con sonido de verdad** (`audioStickerMessage`, campo 134): WebP animado 512x512 + audio Ogg Opus mono 48 kHz de hasta 30 s, en un solo mensaje, sin leyenda. Lo visual se corta a 6 s (límite de stickers animados); si el WebP o el audio pasa de 950 KB, el bot comprime más en vez de fallar. Si el vídeo no tiene sonido, el bot lo dice claro y no manda nada.

Solo admins: `/activar`, `/desactivar`, `/bienvenida`, `/despedida`, `/antispam`, `/antilink`, `/mute`, `/unmute`, `/ban`, `/warn`, `/unwarn`, `/setrules`, `/mutados`. `/ban` y `/mute` además exigen que **el bot sea admin del grupo**.

## Economía, tienda y perfil (Lote 1 del clon FMA)

- **`/economia`**: qué comandos de dinero están listos y cuánto falta para cada cooldown, más billetera y cofre.
- **`/registro`**: tus últimos 15 movimientos (ganancias, gastos, transferencias, apuestas, compras) con fecha y hora. Todo movimiento de dinero queda registrado en la tabla `transactions`.
- **`/prostituirse`**: ganar créditos con labia (cooldown 25 min, tono de broma, sin contenido explícito).
- **`/ranking [global]`**: top 10 de XP del grupo (o global). El XP es global por usuario, así que el ranking del grupo se calcula sobre quienes usaron comandos en ese grupo.
- **`/tienda`**: 9 ítems a la venta con créditos — pociones de XP/oro/vida, armadura y escudo anti-robo (12 h y 4 h), caña dorada, amuleto, cerveza fría y ticket dorado. **`/comprar <ítem>`** descuenta y guarda en el inventario; **`/usar <ítem>`** aplica el efecto.
- **`/inventario`**: tus ítems y tu pesca. `/pescar` ahora guarda 1 pez por pesca; **`/usar pez`** vende toda tu pesca (15 créditos por pez).
- **`/robar` y la armadura**: si la víctima tiene armadura o escudo activo, el robo se bloquea y no gasta cooldown.
- **Perfil**: **`/editarperfil [bio|color|fondo] <valor>`**, **`/setbio <texto>`** (máx. 150 caracteres), **`/setcolor <color|#hex>`** (nombre en español o hex), **`/setfondo <color|gradiente|#hex>`** — o responde a una imagen con `/setfondo` y esa imagen (recortada a 800x450 con sharp, guardada en `data/profile-bg/`) queda de fondo. La tarjeta `/perfil` es de texto y muestra bio, color y fondo cuando están definidos.

Solo prefijo `/`, sin límites diarios, cooldowns en SQLite sin bypass de admin.

## Cartas anime / gacha (Lote 2 del clon FMA)

Banco local de **200 personajes** de anime (Naruto, One Piece, Dragon Ball, Demon Slayer, Jujutsu Kaisen, Attack on Titan, My Hero Academia, Bleach, Death Note, One Punch Man, Hunter x Hunter, Fullmetal Alchemist, Chainsaw Man, Frieren, Solo Leveling) en `src/data/characters.ts`, con rareza (común 55% / rara 25% / épica 12% / legendaria 6% / mítica 2%) y valor base en créditos. **Sin API externa**: las cartas se generan localmente con sharp (fondo por rareza + nombre + serie + valor); ninguna carta falla por falta de imagen.

- **`/rw`**: saca un personaje aleatorio con su carta en imagen; queda libre 2 min (cooldown 60 s por grupo). **`/c`**: el primero lo reclama (un dueño por grupo).
- **`/coleccion [página]`**: tu colección en imagen (cuadrícula 3x3 con sharp, 9 por página) con valor total. **`/carta <nombre>`**: ficha con imagen, rareza, valor, nivel y dueño. **`/personajes [página]`**: los 200 del catálogo.
- **`/deseos [nombre | quitar <nombre>]`**: tu wishlist; sin argumento, la lista.
- **`/album [página]`**: quién tiene qué en el grupo. **`/mercado [página]`**: ofertas con precio, vendedor y código.
- **`/vender <nombre> <precio>`** → código de oferta de 4 letras. **`/oferta <código>`** detalle con imagen, **`/compraroferta <código>`** compra (mueve carta y créditos, registra en `transactions`), **`/cancelaroferta <código>`** la quita. No confundir con `/comprar` (tienda de ítems).
- **`/regalar @persona <nombre>`**: transfiere una carta tuya. **`/secuestrar @persona <nombre>`**: 35% de éxito, cooldown 1 h; la favorita está protegida.
- **`/favorita <nombre>`**: protege una carta (no se roba, vende, regala ni subasta); repetir el comando quita la protección. **`/liberar <nombre>`**: el banco te paga 50% del valor.
- **`/mejorar <nombre>`**: sube de nivel (100 créditos × nivel + 5 fragmentos × nivel); el valor sube 15% por nivel y las estrellas suben cada 5 niveles. **Tope: Nv 50** — al llegar ahí no sube más con `/mejorar`.
- **`/despertar <nombre>`**: sube una estrella en una carta que llegó al tope de nivel (Nv 50). Cuesta 500 créditos × n.º de despertar + 15 fragmentos × n.º de despertar (1.º: 500 + 15; 2.º: 1000 + 30; 3.º: 1500 + 45); el valor sube 25% por despertar; máx. 3 despertares por carta, tope 8 estrellas. El nivel no se resetea. Nota: `/despertar` también es una de las 96 interacciones con GIF (`/despertar @persona` despierta a alguien con GIF); con el nombre de una carta despierta la carta, sin mención es el gesto. La aldea tampoco sube cartas más allá de Nv 50.
- **`/aldea [nombre] [trabajo]`** y **`/cosechar`**: aldea AFK — mandado (8 🪙/h), pesca (12), mina (15), patrulla (10), expedición (20); cada carta gana XP y 1 fragmento cada 2 h, **máx. 8 h por carta por día**; `/cosechar` cobra créditos, XP y fragmentos.
- **`/subasta <nombre> <precio>`**: subasta de 10 min; las pujas son números sueltos en el chat (mínimo +10 sobre la puja actual); al vencer, la puja más alta paga y se lleva la carta (si ya no tiene el dinero, la carta vuelve al vendedor).
- **`/arena [@persona]`**: ranking de poder del grupo (suma de las 3 mejores cartas) + batallas; desafiar a alguien es una batalla por texto (poder × suerte ±15%, premio 50 créditos, cooldown 10 min). La **arena web** vive en el panel: `http://localhost:3000/arena?group=<id>` — página **pública** (solo ranking y batallas, sin datos personales), el resto del panel sigue con contraseña.
- **`/cambio @persona <tu carta> por <carta suya> [créditos]`** y **`/aceptarcambio <código>`**: intercambio con código (vence en 10 min); los créditos opcionales los paga quien propone. No depende del Lote 3.

Tablas nuevas (migración automática): `characters`, `user_cards`, `card_spawns`, `card_market`, `card_wishes`, `card_auctions`, `card_village`, `card_fragments`, `card_trades`, `card_arena_battles`. Reusa `users/credits`, `inventory` no, y `transactions` del Lote 1.

## Minijuegos (Lote 3 del clon FMA)

Juegos en el chat, todos con prefijo `/`, sin límites diarios. Estado en SQLite (`game_sessions`, una por grupo y tipo; `game_invites` para los desafíos) con **expiración** (5-10 min sin jugada, 30 min la mafia): si nadie juega, la partida se cierra sola. **Un jugador solo entra en una partida competitiva a la vez por grupo** (trivia, anagrama, completa, mates, adivinapj y adivina son abiertos: cualquiera responde en el chat). Tableros en imagen con sharp (ttt, c4, damas, naval, distinto, adivinapj); el resto es texto. Premios modestos en créditos + XP, para el perfil del grupo.

- **`/trivia`** y **`/respuesta <número o texto>`**: 48 preguntas en español (geografía, historia, ciencia, música, deportes, Brasil, anime, cine...). Responde con `/respuesta 2` o escribe la respuesta directo en el chat; el primero gana **25 créditos**.
- **`/triviagrupo`**: 5 rondas con marcador; 1 punto por acierto, el ganador se lleva **50 créditos**.
- **`/jugada <piedra|papel|tijera>`**: igual que `/ppt` (misma lógica, sin duplicar código); acepta también `pedra` y `tesoura` como en el FMA. `/ppt` no cambió.
- **`/uno`**: UNO de 2 a 8 personas. `/uno` abre la mesa, `/uno unirse`, `/uno empezar` (el creador), `/uno jugar <carta>` (ej: `rojo 5`, `verde salto`, `comodin azul`, `verde +2`), `/uno robar`, `/uno mano` (tu mano por DM), `/uno estado`. Baraja de 108 cartas, salto/reversa/+2/+4/comodín con cambio de color. El primero en quedarse sin cartas gana **100 créditos**. La mano llega por DM a quien le toca.
- **`/ttt @rival`** (tres en raya, tablero en imagen): acepta con `/aceptar`, juega con `/ttt <1-9>`. Ganador: **30 créditos**.
- **`/c4 @rival`** (conecta 4, tablero en imagen): juega con `/c4 <columna 1-7>`. Ganador: **40 créditos**.
- **`/damas @rival`** (tablero de madera en imagen): mueve con `/damas <origen> <destino>` (ej: `/damas c3 b4`). El peón avanza en diagonal, captura saltando, corona al llegar al fondo. Ganador: **40 créditos**.
- **`/naval @rival`** (batalla naval, dos tableros en imagen): dispara con `/naval <coordenada>` (ej: `/naval C4`). 5 barcos por jugador (5, 4, 3, 3 y 2 casillas, colocados al azar sin tocarse). Ganador: **50 créditos**.
- **`/duelo @rival <apuesta>`**: duelo por turnos con bote (cada uno pone la apuesta al aceptar). `/duelo atacar` (8-22 de daño), `/duelo curar` (+8-18 HP), `/duelo defender` (el próximo golpe hace la mitad). 100 HP cada uno; el ganador se lleva el bote.
- **`/aceptar`**: acepta un desafío pendiente (ttt, c4, damas, naval, duelo). **`/rendirse`**: abandona tu partida activa (en duelos 1v1 el rival gana; en UNO/mafia/impostor sales o se cierra).
- **`/mayormenor [apuesta]`**: sale una carta; apuesta con `/mayormenor mayor` o `/mayormenor menor`. Aciertas: ganas el doble; empate: devuelven la apuesta; `/mayormenor salir` cancela y devuelve.
- **`/adivina [número]`**: adivina el número de 1 a 100 entre todos, 7 intentos, pistas mayor/menor. **30 créditos** para quien acierte. No confundir con `/adivinanza` (otro juego, sigue igual).
- **`/impostor`**: 3 a 8 jugadores. `/impostor unirse`, `/impostor empezar`: todos reciben la misma palabra por DM menos el impostor, que recibe otra parecida. Voten con `/impostor votar @sospechoso`. Si sacan al impostor, cada tripulante gana 25 créditos; si no, el impostor se lleva 60.
- **`/mafia`**: 4 a 15 jugadores. `/mafia unirse`, `/mafia empezar`: roles por DM (mafiosos, médico, detective, aldeanos). De noche, acciones **por DM** (`/mafia matar`, `/mafia curar`, `/mafia investigar`); de día, `/mafia votar @x` en el grupo. El creador avanza con `/mafia noche` y `/mafia dia`. El bando ganador se lleva 40 créditos cada uno.
- **`/anagrama`**: ordena las letras; el primero que escriba la palabra en el chat gana **20 créditos**. **`/completa`**: salen algunas letras (`T _ C O _`); el primero que escriba la palabra completa gana **20 créditos**.
- **`/mates`**: carrera de cálculo mental, 5 rondas; el más rápido en responder el número en el chat suma 1 punto. Ganador: **50 créditos**.
- **`/distinto`**: cuadrícula 5x5 en imagen donde una casilla es diferente (otro color u otra forma). Responde con `/distinto <coordenada>` (ej: `/distinto C3`). **25 créditos**.
- **`/adivinapj`**: sale un personaje de anime bien pixelado (carta generada localmente con sharp, del banco de 200 del Lote 2); el primero que escriba su nombre en el chat gana **30 créditos**.

Tablas nuevas (migración automática): `game_sessions`, `game_invites`. Reusa `users/credits`, `transactions` y el banco de personajes del Lote 2.

## Casino restante + La Torre + Arcade + Ciudad Neón (Lote 4 del clon FMA)

Todos con prefijo `/`, sin límites diarios. Las páginas web viven en el panel del bot (`http://localhost:3000`, puerto de `PANEL_PORT`): los comandos mandan el link y avisan que la página vive donde corre el bot — exponer el panel hacia afuera queda a decisión del usuario, no se hace aquí.

**Casino — el bote:**
- **`/bote`**: el bote actual del grupo — pote acumulado, participantes y código del sorteo.
- **`/entrarbote <código>`**: compra un boleto (50 créditos, van al pote). Al llegar a 10 boletos se sortea en el momento y un participante al azar se lleva TODO el pote.
- **`/verificarbote <código>`**: comprueba un sorteo — quién ganó, cuándo y cuánto (o dice que todavía no se sorteó). `/blackjack`, `/bj` y `/ruleta` no se tocaron.

**La Torre (🗼):**
- **`/torre`**: tu progreso (piso, equipo, esencia, brasas, maná) + link a la página web.
- **`/torre subir`**: juega el próximo piso (en el chat o en la web). **`/torre repetir`**: repite tu piso para farmear brasas. **`/torre mejorar`**: sube tu equipo con esencia y brasas.
- 100 pisos; jefes: Leviatán (3), Coloso (4), Cérvido (5), Gavial (6) y un Guardián cada 10 pisos. Maná desde el piso 2 (sube tu poder). Ganar da créditos, esencia y maná; perder da 1 brasa de consolación. La recompensa se calcula en el servidor (la web solo reporta si ganaste el minijuego de canvas).
- ⚠️ **Honestidad: el FMA tiene la torre en 3D en el navegador; CHAKA BOT la entrega jugable en canvas 2D** (esquiva piedras que caen y llega arriba, con teclado o toque), con los mismos pisos, jefes, maná y recompensas. No se finge que es 3D.

**Arcade — Bazar Neón (🎮):**
- **`/arcade`**: el bazar con los 9 juegos. **`/carrera`** (Turbina GT: esquiva el tráfico 30 s), **`/aterriza`** (Gravimuela: aterriza suave con el propulsor), **`/prisma`** (Prisma Lab: copia el patrón de colores), **`/ritmo`** (Órbita Beat: toca al ritmo), **`/rebote`** (Rebote Zero: rompe los cristales estilo breakout), **`/memoria`** (Memoria Chaka: juego de memoria), **`/culebrita`** (Culebrita: culebrita comiendo tacos), **`/quiz`** (Quiz Chaka: 10 preguntas sobre el bot) y **`/atrapa`** (Atrapa Tacos: atrapa los tacos que caen). Todos son juegos web en canvas, jugables con teclado o toque. Los 5 primeros también tienen comando en el chat; los 4 nuevos son solo web.
- Al terminar cada partida el panel genera un código **`CHAKA-XXXXXX`** con los créditos ganados (10–300 por partida según la puntuación, con tope anti-trampa por juego). **`/premio <código>`** lo cobra: solo quien jugó, una sola vez.
- ⚠️ Igual que la torre: el FMA lo tiene en 3D; CHAKA BOT lo entrega en canvas 2D, simple pero jugable de verdad — no hay juegos falsos que no funcionen.

**Ciudad Neón (🌆):**
- **`/ciudad`**: economía del grupo (créditos en circulación, tesoro de la ciudad, bote) + mapa web interactivo con lugares clicables (banco, mercado, casino, torre, arcade, arena) y contratos.
- **`/contrato`**: misión cooperativa — `/contrato crear <meta> <recompensa> <título>` (la recompensa sale de tu bolsillo y queda en custodia 24 h), `/contrato aportar <cantidad>`, `/contrato unirse`. Al cumplir la meta, la recompensa se reparte entre quienes aportaron (proporcional a lo aportado) y 5% va al tesoro de la ciudad. Si vence, se devuelven los aportes y la recompensa al creador.

Tablas nuevas (migración automática): `bote`, `boletos`, `torre_progress`, `arcade_codes`, `ciudad_state`, `contracts`, `contract_contribs`.

## Interacciones con GIF + vínculo (Lote 5 del clon FMA)

Todos con prefijo `/`, sin alias `.`, sin límites diarios. Solo funcionan en grupos donde un admin las activó:

- **`/activar interacciones on|off`**: el admin prende o apaga las interacciones en el grupo (sin argumento muestra el estado actual). Con las interacciones apagadas, los comandos avisan que un admin tiene que activarlas.
- **96 acciones con GIF**: `/beso`, `/abrazo`, `/bonk`, `/llorar`, `/dormir`, `/bailar`, `/cafe` y otras 89 (ver `/interacciones` para la lista completa). Menciona a alguien o responde a su mensaje: `/beso @persona`. Sin mención, el gesto es para ti solo.
- Cada acción manda un **GIF real** (descargado y enviado como vídeo con `gifPlayback`) + un texto diferente cada vez (3 variantes por acción, en español de calle). Si la API de GIFs no responde, el bot avisa — nunca manda un texto fingiendo que es un GIF.
- **`/interacciones`**: lista completa de las 96 acciones, agrupadas en cariño, pique y neutro.
- **`/vinculo @persona`**: la historia de ustedes en el grupo — nivel del vínculo (0-100), cuántos gestos en total, cuántos de cariño y de pique, cuántas veces se correspondieron y qué hacen más.

**El vínculo (por par y por grupo):** empieza en 50/100. Los gestos de cariño suben +2, los de pique bajan −2, los neutros no mueven nada (nunca pasa de 0 ni de 100). **Si te devuelven el mismo gesto en menos de 3 minutos, es correspondido: +3 extra.** Niveles: 😡 Enemigos (0-9), 😐 Apenas se toleran (10-29), 🙂 Conocidos (30-49), 😄 Compas (50-69), 💛 Mejores amigos (70-84), 💕 Casi algo (85-94), 💍 Almas gemelas (95-100).

**GIFs — APIs públicas gratuitas, sin clave:**
- Primaria: **nekos.best** (`GET https://nekos.best/api/v2/{categoría}` → `{ results: [{ url }] }`), verificada en vivo 2026-12-23: 12 categorías probadas (kiss, hug, bonk, cuddle, sleep, dance, slap, pat, cry, sip, peck, handhold) devolvieron GIF real (`200 image/gif`, 180 KB–1 MB).
- Respaldo: **otakugifs.xyz** (`GET https://api.otakugifs.xyz/gif?reaction={categoría}` → `{ url }`), verificada en vivo: reacciones probadas (hug, kiss, pat, slap, lick, dance, cuddle, wave, handhold, kick, clap, brofist, airkiss, woah, nervous, mad, headbang…) devolvieron GIF real `200 image/gif`.
- **waifu.pics NO se usa:** la web tiene desafío anti-bot y la API (`api.waifu.pics`) devolvió *empty reply* desde este servidor en 2026-12-23.
- Mapeo: cada acción usa la categoría más cercana de la API (el catálogo completo con su categoría está en `src/interactions/actions.ts`). Acciones sin categoría exacta usan la genérica más cercana: cantar → `happy`, regalar (→ `/regalito`) → `happy`, casarse → `blowkiss`, jugar → `happy`, trabajar (→ `/chambear`) → `think`, comer → `nom`, beber/café → `sip`, gritar → `shocked`, etc.
- ⚠️ **Dos nombres ya existían y no se tocaron:** `/regalar` sigue siendo regalar cartas (Lote 2) y `/trabajar` sigue siendo trabajar por créditos (economía). Las interacciones usan `/regalito` y `/chambear` en su lugar.

Tablas nuevas (migración automática): `interactions_vinculo` (par, grupo, nivel, totales de cariño/pique, correspondidos) y `interactions_log` (cada gesto, para el top de acciones y las correspondencias).

## Grupo, moderación y policía (Lote 6 del clon FMA)

Todos con prefijo `/`, sin alias `.`, sin límites diarios. 54 comandos nuevos (262 → 316).

**Grupo y participantes:** `/registrar` (te registra en el grupo con fecha de entrada, para rankings), `/wallpaper` (genera un fondo con el nombre del grupo en imagen PNG; si respondes a una foto, la devuelve como fondo — ver nota honesta), `/afk [motivo]` (quedas ausente; si te mencionan aviso tu motivo, y al escribir de nuevo sales solo), `/esbot [@usuario]` (heurística honesta: lista de bots de confianza, foto de perfil, registro — nunca una detección perfecta).

**Organización (solo admins):** `/notificar <texto>` (aviso para todos, sin lista visible), `/todos <texto>` (menciona a todos con lista visible), `/setnombre`, `/setdesc`, `/setfoto` (respondiendo a una imagen; el bot tiene que ser admin del grupo), `/setreglas` (igual que `/setrules`, guarda en SQLite y `/reglas` lee), `/aviso <texto>` (aviso guardado, se confirma con `/recibido`), `/evento <título> | <fecha ISO> | <descripción>` (evento + recordatorio 15 min antes; sin args lista los próximos — ver nota honesta).

**Moderación (solo admins):** `/expulsar @usuario` (comando principal, con confirmación en dos pasos; `/ban` sigue igual y hace lo mismo), `/cerrar grupo` / `/abrir grupo` (solo admins escriben / todos escriben), `/aprobar <n>` (acepta solicitudes de entrada), `/advertir @usuario <motivo>` (igual que `/warn`, sin duplicar lógica), `/horario <cierre HH:MM> <apertura HH:MM>` (el bot revisa cada minuto y cierra/abre solo, hora de Brasilia; `/horario off` lo quita), `/radar` (entradas/salidas 24 h, advertencias, antiraid, reportes), `/reportes` (reportes abiertos), `/resolver <código>` (cierra un reporte), `/gestion` (panel avanzado), `/antibots <@bot>|quitar|lista` (bots de confianza del grupo).

**Control:** `/configurar` (ajustes actuales y cómo cambiar cada uno), `/noporn` (corrige un falso positivo del antiporno, respondiendo al mensaje), `/borrar` (borra un mensaje para todos, respondiendo a él), `/promover @usuario`, `/inactivos <días>`, `/analiticas` (miembros, crecimiento 7/30 días, mensajes, top 5), `/advertencias` (todas del grupo, por usuario), `/filtro [añadir|quitar <palabra>]` (borra mensajes con la palabra; sin argumento lista), `/actividad` (ranking de mensajes), `/apagar` y `/borrarbot` (solo el dueño — OWNER_JID en `.env`, o el creador del grupo —, confirmación en dos pasos; ver nota honesta), `/encender` (estado: si te responde, está prendido), `/mibot` (cómo tener tu propio bot con otro número), `/botpublico on|off` (listado local, no la plaza del FMA), `/migrupo <link>` (guarda el link del grupo), `/subbots` (grupos donde está CHAKA BOT), `/premium` (plan: gratis y sin límites), `/recibido` (confirma lectura del último aviso), `/idioma es|en` (cambia a español o inglés; inglés es parcial, ver nota honesta), `/reportarfallo <qué pasó>` (guarda la falla para revisión), `/antiporno` (revisa una imagen con visión de Gemini; sin clave avisa que no está configurado y nunca inventa), `/reportar @usuario <motivo>` (reporte para los admins; no existía y se creó como requisito de `/reportes`).

**Robos y policía (créditos ficticios, solo con `/riesgo on`):** `/riesgo on|off`, `/patrullar` (ronda de 20 min; 45% de atrapar a un ladrón — al terminar abre un caso POL-XXXX con botín de 50-200 créditos), `/policia` (patrullas activas, casos, blindaje), `/botin` (cobra el botín de tus casos resueltos), `/casos` (investigaciones abiertas), `/investigar <código>` (60% de resolver), `/blindaje` (12 h contra robos: 150 créditos, o usa tu armadura/escudo de la tienda si tienes; también bloquea `/robar`), `/defensa` (tu blindaje e inmunidad).

**Chat con el bot:** `/bot <mensaje>` (habla con CHAKA BOT por Gemini, igual que `/ia`, misma personalidad y mismo límite por hora).

Tablas nuevas (migración automática): `afk`, `group_members`, `group_filters`, `reports`, `group_events`, `group_schedule`, `bot_allowlist`, `police_optin`, `patrols`, `police_cases`, `police_blindaje`, `group_activity`, `membership_log`, `group_announcements`, `announcement_reads`, `error_reports`, `pending_confirmations`, `antiporno_ok`. Ajustes extra por grupo (`antiporno`, `lang`, `public`, `publicLink`) en la tabla genérica `group_settings`.

**Notas honestas del Lote 6:**
- **`/evento` no es un evento nativo de WhatsApp.** Baileys 7.3.0 no expone la API de eventos de WhatsApp, así que el evento vive como mensaje del bot + recordatorio 15 min antes (el scheduler revisa cada minuto).
- **`/wallpaper` no fija el fondo por API.** WhatsApp no deja que un bot ponga el fondo del grupo; el bot genera o devuelve la imagen y cada uno la pone a mano (imagen → ⋮ → "Definir como fondo de pantalla").
- **`/esbot` es heurística, no detección.** WhatsApp no expone si una cuenta es bot; el veredicto se basa en la lista de confianza, la foto de perfil y el registro. Nunca se usa para expulsar a nadie por sí solo.
- **`/idioma en` es parcial.** Se traducen los mensajes principales de los comandos del Lote 6; el resto del bot sigue en español. No se finge una traducción completa.
- **`/apagar` y el watchdog:** el watchdog (cron cada minuto) prende el bot de nuevo si se apaga con `/apagar`. Para apagar de verdad hay que desactivar el watchdog.
- **`/borrarbot` borra la sesión de verdad:** cierra la sesión en WhatsApp y borra la carpeta `auth/`; después hay que vincular el número de nuevo con QR o código. Por eso pide confirmación en dos pasos y solo el dueño puede hacerlo.
- **Sin dueño configurado, el dueño es el creador del grupo** (superadmin). Para fijar un dueño fijo, pon `OWNER_JID=<jid>` en `.env` (ej. `5511999999999@s.whatsapp.net`).
- **`/horario` depende del bot prendido:** si el bot está apagado a la hora del cambio, aplica cuando vuelve (el scheduler revisa cada minuto).
- **El antiporno es visión real de Gemini, no un clasificador local.** Sin `GEMINI_API_KEY` no revisa nada y lo dice; con clave, un falso positivo se corrige con `/noporn` (el mensaje queda en la lista de OK).

## Stickers, descargas y herramientas restantes (Lote 7 del clon FMA)

Todos con prefijo `/`, sin alias `.`, sin límites diarios. 7 comandos nuevos (316 → 323).

**Stickers:** `/sp` (sticker premium: borde blanco de 8 px + sombra suave + metadatos EXIF de pack "CHAKA BOT PREMIUM", a partir de imagen o vídeo corto respondido), `/wm <texto1|texto2>` (tu firma en los stickers — se guarda por usuario en SQLite y `/sticker` y `/stickeranimado` la aplican solos como texto debajo del sticker; `/wm` muestra la actual, `/wm off` la quita), `/buscapack <término>` (busca packs en Sticker.ly y devuelve solo links reales `sticker.ly/s/...` encontrados — nunca inventa un link; ver nota honesta), `/reaccionsticker` (responde a un mensaje con un sticker de reacción en español, elegido por palabras clave del texto o al azar; los stickers se generan localmente con sharp — ver nota honesta).

**Editar:** `/rezise` (el FMA lo escribe así: recorta imagen, sticker o vídeo a 512x512 con recorte central, sin distorsionar).

**Descargas y herramientas:** `/manga <nombre>` (busca manga, manhwa o manhua en MangaDex — API pública sin clave — con título, año, estado, etiquetas y portada), `/mangadl <nombre> <capítulo>` (descarga el capítulo en PDF: páginas del servidor at-home de MangaDex, máx. 80 páginas y 40 MB por capítulo).

**TikTok SIN marca de agua — RESUELTO (verificado en vivo 2026-12-23):** `/tt` y `/sapro` con link de TikTok ahora descargan por la API pública gratuita **tikwm** (`https://www.tikwm.com/api/?url=`, sin clave): usa `hdplay` (HD sin marca) o `play` (sin marca). El fix anterior ("preferir formatos `download_addr`" en yt-dlp) NO funcionaba: yt-dlp 2026.12.12 no expone ningún formato `download_addr` y el vídeo salía CON la marca. Verificación en vivo con 3 vídeos públicos diferentes, descargados por el pipeline del bot (`downloadMedia`/`downloadVideo`) y con cuadros extraídos por ffmpeg y leídos visualmente — ninguno tiene logo de TikTok ni @usuario:
- `https://vm.tiktok.com/ZN8uu79AJ/` (edit de Harry Potter, 18,8 s, 1920x1080, 4,8 MB) — cuadros en 2 s, 9 s y 17 s limpios (la marca "Smooke Cut" visible es del propio editor del vídeo, grabada en el contenido — no es la marca de agua de TikTok).
- `https://www.tiktok.com/@gingo.ai/video/7617525789210316046` (gato naranja bailando, 15 s, 720x1094, 1,28 MB) — cuadros en 5 s y 7 s limpios.
- `https://www.tiktok.com/@ai_mama_24/video/7472827069391457543` (gatos breakdance, 15,5 s, 576x1048, 2,4 MB) — cuadros en 7 s y 13 s limpios.
Si tikwm cae, el bot vuelve a yt-dlp (que descarga CON marca) en vez de fallar — y el test en vivo de tikwm está en `tests/lote7.test.ts` (salta si la red cae, no rompe la suite).

**Sound sticker verificado en vivo (2026-12-23):** generado un sound sticker real de un vídeo con audio por el pipeline del bot (`buildSoundSticker`): WebP animado **512x512** (nunca menor), audio **Ogg Opus mono 48 kHz** presente, EXIF con `sound-sha256` (base64 de 32 bytes, igual al del audio). Cuadro extraído del WebP: limpio, sin marca de agua ni texto superpuesto (el timestamp `00:00:00.000` visible en el cuadro de prueba es del propio vídeo-fuente de prueba de ffmpeg, no del bot). El envío real a WhatsApp sigue sin poder probarse desde aquí (no hay forma de inyectar un mensaje en el bot corriendo sin crear otra sesión de WhatsApp) — el test con socket mock en `tests/sound.test.ts` verifica los bytes exactos que salen.

Tablas nuevas (migración automática): `sticker_signatures` (firma por usuario para `/wm`).

**Notas honestas del Lote 7:**
- **`/buscapack` no usa una API de Sticker.ly porque no hay una pública sin clave que funcione.** Verificado en vivo 2026-12-23: `api.sticker.ly/v1/stickerpack/search`, `/v1/search`, `/v1/stickerpack/trending` y `/v1/stickerpacks/search` → todos `{"error":{"errorCode":"404"}}`; `sticker.ly/api/*` → 404; `/api/home/proposal` existe pero es POST sin documentar; el sitio `sticker.ly/s/<término>` redirige a home (SPA sin resultados en el servidor) y el RSS de Bing no devolvió links de packs en las pruebas. Por eso el comando busca en el RSS de Bing (`site:sticker.ly/s`) y solo devuelve links reales encontrados; si no hay ninguno, lo dice y manda a buscar en la app Sticker.ly. Nunca se inventa un link de pack.
- **`/reaccionsticker` genera los stickers localmente.** No hay catálogo público gratuito de stickers de reacción con API sin clave que funcione desde aquí, así que el bot genera el sticker con sharp (texto grande estilo meme, frases en español) a partir de su catálogo fijo — nada se descarga de afuera y nada finge ser un sticker de otro pack.
- **`/manga` y `/mangadl` usan MangaDex, no Jikan.** La Jikan (`api.jikan.moe`) no respondió desde este servidor (timeout, HTTP 000, dos intentos en 2026-12-23); MangaDex respondió bien (HTTP 200). Si Jikan vuelve, puede ser respaldo — hoy no se usa.
- **`/mangadl` depende de MangaDex y del idioma del capítulo.** Busca el capítulo en español, inglés o portugués (en ese orden). Si el capítulo no existe en esos idiomas o MangaDex bloquea la descarga, el bot avisa con error claro en vez de mandar un PDF vacío o inventado.
- **`/sp` no aplica la firma de `/wm`.** El premium es un acabado cerrado (borde + sombra + EXIF de pack); la firma solo se aplica en `/sticker` y `/stickeranimado`.
- **`/shazam` y `/msj` son IMPOSIBLES — no se implementan (ver "Notas honestas" abajo).**

## Panel web completo (Lote 8 del clon FMA)

Con el bot corriendo, entra a `http://localhost:3000` (o el puerto de `PANEL_PORT`).

- Usuario: `admin`
- Contraseña: la de `PANEL_PASSWORD` en tu `.env`

**Página principal (`/`):** estado de WhatsApp (online/desconectado), número conectado, tiempo activo, grupos activos (con miembros registrados), mensajes y comandos procesados, llamadas de IA, stickers creados, QR pendiente y botones para prender/apagar grupos. Links a todas las secciones y a las páginas de juegos.

**Comandos por grupo (`/comandos`):** la lista completa de los 323 comandos, con búsqueda. Elige un grupo y prende o apaga cualquier comando en ese grupo: cuando está apagado, el bot responde en el grupo que un admin lo desactivó. `/activar` y `/desactivar` nunca se pueden apagar (el grupo quedaría trabado). No rompe `/activar`: el grupo tiene que seguir activado para que el bot responda, y el toggle es una capa aparte por comando.

**Estadísticas (`/estadisticas`):** números reales de la base de datos — mensajes procesados, comandos ejecutados, stickers creados y stickers con sonido (totales desde la instalación, persistentes en SQLite y no solo desde el arranque), comandos más usados (del historial real), top 10 de usuarios por XP y acciones recientes de admin.

Páginas públicas (como `/arena` del Lote 2, sin contraseña): `/arena?group=<id>`, `/torre?group=<id>&user=<jid>`, `/arcade?group=<id>&user=<jid>` y `/arcade/<juego>?group=<id>&user=<jid>`, `/ciudad?group=<id>`. APIs públicas del Lote 4: `POST /api/torre/result` (cobra un piso jugado en la web) y `POST /api/arcade/finish` (genera el código de premio de una partida). APIs del panel (con contraseña): `GET /api/status`, `GET /api/commands`, `GET /api/groups/:id/commands`, `POST /api/groups/:id/commands/:cmd/toggle`, `POST /api/groups/:id/toggle`.

## Notas honestas (limitaciones reales)

- **Stickers con sonido: de verdad, no vídeo.** WhatsApp lanzó los sound stickers (`audioStickerMessage`, campo 134): un WebP animado 512x512 con EXIF 0x5741 + un Ogg Opus mono 48 kHz, en un solo mensaje. `/sapro` y `/audio30` mandan así (paquete `wa-sound-sticker`, que remienda el proto de Baileys 7.x en runtime; Baileys 7.3.0 ya trae el campo 134 en su proto). El audio no va *dentro* del WebP — son dos archivos vinculados en el mismo mensaje.
- **Stickers animados: máx. ~6 segundos.** Es el límite práctico de WhatsApp. Si tu GIF/vídeo dura más, el bot lo corta a 6 s y te avisa.
- **Eliminación de fondo:** el bot conserva la transparencia de PNG/WebP, pero **no incluye eliminación de fondo con IA**. Si mandas un JPG, el fondo queda como está. No se promete lo que no se hace.
- **Transcripción y OCR** necesitan la clave de Gemini. Sin clave, el bot dice que no está disponible (no inventa transcripciones).
- **`/resumir`** resume el contexto que el bot tiene guardado, no el historial completo de WhatsApp (al que no tiene acceso).
- **`/mute`** funciona borrando los mensajes del usuario silenciado (el bot tiene que ser admin). WhatsApp no tiene un "silenciar participante" nativo.
- **La IA no responde a cada mensaje.** Solo a `/ia`, menciones (@CHAKA BOT), respuestas a sus mensajes, o si un admin prende el modo conversacional del grupo.
- **La Torre y el Arcade son canvas 2D, no 3D.** El FMA lo tiene en 3D en el navegador; CHAKA BOT entrega los mismos pisos, jefes, maná, recompensas y códigos de premio en juegos 2D jugables. No se finge que son 3D.
- **Los resultados de los juegos web los reporta el navegador.** El servidor valida el piso/modo, la puntuación máxima por juego y calcula la recompensa, pero el resultado (ganar/perder, puntuación) lo reporta el cliente: es el modelo de diversión del panel local, no un anti-trampa. Los créditos son ficticios.
- **Memoria de IA limitada:** últimas 10 mensajes por usuario. `/reset` la borra. No se guardan conversaciones completas para siempre.
- **`/shazam` es imposible sin una API de reconocimiento de audio.** Gemini flash-lite se probó y FALLÓ en la verificación: no reconoció Luis Miguel "La Incondicional" (devolvió null) y confundió Bad Bunny "Dakiti" con "Luna — Feid" (errado y con confianza). ACRCloud y servicios parecidos son de pago; sin uno, cualquier "shazam" del bot sería adivinar. Por eso el comando no existe: mejor no tenerlo que tener uno que miente.
- **`/msj` (mensaje que solo una persona ve en el grupo) no existe en WhatsApp.** No hay mensaje efímero ni privado dentro de un grupo que un bot pueda mandar: lo que el bot escribe en el grupo lo ven todos. La alternativa real es mandar el mensaje por DM a esa persona (el bot puede escribirle en privado si ella ya le escribió antes).

## Estructura del proyecto

```
src/
  index.ts            Arranque (--dry-run para probar sin WhatsApp)
  config/             Variables de entorno
  bot/                Conexión Baileys, QR, reconexión, estado
  commands/           Registro + un archivo por grupo (general, ia, stickers, juegos, social, admin, lote4, interacciones, lote6, lote7)
  interactions/       Catálogo de las 96 acciones (Lote 5) + descarga de GIFs (nekos.best / otakugifs)
  events/             Router de mensajes, bienvenida/despedida
  ai/                 Cliente Gemini + prompts de CHAKA BOT
  stickers/           Imagen→WebP, animado (ffmpeg), texto, packs, sonido (`sound.ts`: WebP+Opus → audioStickerMessage), premium (`premium.ts`), firma (`signature.ts`), reacciones (`reactions.ts`)
  audio/              Compositor audio30 (imagen + audio → MP4)
  media/              Transcripción, OCR (vía Gemini), memes, TikTok sin marca (`tikwm.ts`), MangaDex (`mangadex.ts` + `pdf.ts`), búsqueda de packs (`buscapack.ts`), recorte 512 (`resize.ts`)
  admin/              Antispam, antilink, advertencias, mute
  social/             XP/niveles, juegos, torre (`torre.ts`), arcade (`arcade.ts`)
  database/           SQLite (better-sqlite3) + migraciones (lote4.ts: bote, torre, arcade, ciudad, contratos; lote5.ts: interacciones y vínculo; lote6.ts: grupo/moderación/policía; lote7.ts: firmas de stickers; lote8.ts: toggles de comandos por grupo, columna `awakened` de cartas y limpieza de datos de prueba)
  middleware/         Permisos, rate limiting
  utils/              Logger, texto, archivos/ffmpeg
  panel/              Panel web (Express) + páginas Lote 4 (`lote4.ts`: torre, arcade, ciudad) + páginas Lote 8 (`views.ts`: panel, comandos por grupo, estadísticas)
assets/memes/         3 modelos de memes (jefe, tacos, fiesta)
tests/                Tests con node:test (parser, XP, stickers, audio30, arranque)
```

Base de datos SQLite (`data/el-jefe.db`): usuarios, grupos, configuración por grupo, advertencias, historial de comandos, packs de stickers, logros, contexto de IA (máx. 20 por usuario), mensajes procesados (anti-duplicados), log de admin, contadores persistentes (`counters`: mensajes procesados, comandos ejecutados, stickers y stickers con sonido), tienda (`shop_items`), inventario, campos de perfil (bio/color/fondo), registro de movimientos (`transactions`), cartas anime (`characters`, `user_cards` — con `awakened` 0-3 para `/despertar` —, `card_spawns`, `card_market`, `card_wishes`, `card_auctions`, `card_village`, `card_fragments`, `card_trades`, `card_arena_battles`), minijuegos (`game_sessions`, `game_invites`), Lote 4 (`bote`, `boletos`, `torre_progress`, `arcade_codes`, `ciudad_state`, `contracts`, `contract_contribs`), Lote 5 (`interactions_vinculo`, `interactions_log`), Lote 6 (`afk`, `group_members`, `group_filters`, `reports`, `group_events`, `group_schedule`, `bot_allowlist`, `police_optin`, `patrols`, `police_cases`, `police_blindaje`, `group_activity`, `membership_log`, `group_announcements`, `announcement_reads`, `error_reports`, `pending_confirmations`, `antiporno_ok`), Lote 7 (`sticker_signatures`) y Lote 8 (`group_command_toggles`: comandos apagados por grupo desde el panel).

## Tests

```bash
npm test
```

229 tests: registro de comandos (todos con handler), matemática de XP, advertencias, configuración por grupo, anti-duplicados, conversión real de stickers con sharp (PNG→WebP 512×512, texto, toimg, meme), composición real de audio30 con ffmpeg (corte a 30 s), GIF→WebP animado (corte a 6 s), arranque en `--dry-run` sin WhatsApp, y sound stickers reales (vídeo→WebP animado + Opus 48 kHz mono ≤950 KB, EXIF con `sound-sha256`, vídeo sin audio → error `NO_AUDIO`, campo 134 sobrevive encode/decode, y envío por socket mock con el campo 134 y su audio en el mensaje), más el Lote 1 (tienda, inventario, escudo anti-robo, perfil, transacciones, ranking del grupo y handlers de los 12 comandos nuevos), el Lote 2 (cartas anime/gacha) y el Lote 3 (lógica de ttt/c4/damas/naval/uno/trivia/adivina/mafia, tableros PNG reales con sharp, carta pixelada, sesiones e invitaciones en SQLite, registro de los 21 comandos nuevos, total 151), el Lote 4 (bote con sorteo a los 10 boletos, torre con jefes/maná/mejoras, códigos de premio del arcade con tope anti-trampa y cobro único, contratos cooperativos con reparto y vencimiento, registro de los 13 comandos nuevos, total 164), el Lote 5 (vínculo que sube con cariño y baja con pique con tope 0-100, correspondencia del mismo gesto en menos de 3 min con +3, top de acciones del par, vínculo por par y por grupo, activación por grupo, registro de las 96 acciones + `/interacciones` + `/vinculo`, mapeo de cada acción a una categoría válida de nekos.best u otakugifs, total 262) y el Lote 6 (AFK, filtro, advertencias del grupo, reportes, eventos, horario con cruce de medianoche, antibots, riesgo/patrulla/casos/botín/blindaje con roles inyectados, actividad e inactivos, avisos, confirmaciones en dos pasos con vencimiento, idioma y flags, antiporno sin clave que devuelve 'unknown', registro de los 54 comandos nuevos, total 316) y el Lote 7 (`/rezise` imagen/sticker/vídeo a 512x512, `/wm` guardar/leer/quitar firma en SQLite y firma aplicada en sticker estático, `/sp` premium 512x512 con EXIF de pack "CHAKA BOT PREMIUM", parser de `/buscapack` que solo acepta links reales `sticker.ly/s/`, parsers de MangaDex, escritor mínimo de PDF con 2 páginas, parser de tikwm, descarga EN VIVO de TikTok sin marca por tikwm, reacciones por palabra clave, sound sticker en vivo 512x512 + Opus + EXIF `sound-sha256`, registro de los 7 comandos nuevos, total 323) y el Lote 8 (`/despertar` con costo escalonado y tope de 3 despertares/8 estrellas, tope Nv 50 en `/mejorar` y en la aldea, toggles de comandos por grupo con protección de `/activar`, limpieza de los datos de prueba del Lote 4, rutas del panel con y sin auth, y bloqueo de un comando apagado en el router, registro final 323).

## Solución de problemas

| Problema | Qué hacer |
|---|---|
| **El QR no aparece / no escanea** | Comprueba `data/qr.png` o el panel (`/qr`). El QR expira en ~60 s: reinicia el bot para uno nuevo. Limpia la cámara, sube el brillo. |
| **"Sesión cerrada" / pide QR de nuevo** | WhatsApp cerró la sesión. El bot borra `auth/` solo y genera un QR nuevo: escanea de nuevo. Si pasa muy seguido, baja la actividad del bot (no lo uses para spam). |
| **El bot no responde en el grupo** | 1) ¿Está activado? Un admin tiene que escribir `/activar`. 2) ¿El número del bot sigue en el grupo? 3) Comprueba los logs en `logs/el-jefe.log`. |
| **`/ia` dice que falta la clave** | Pon `GEMINI_API_KEY` en `.env` y reinicia. Consíguela gratis en https://aistudio.google.com/app/apikey |
| **Error `ffmpeg not found`** | Instala ffmpeg (`sudo apt install ffmpeg` en Ubuntu/Debian). En Docker ya viene incluido. |
| **Error al instalar `better-sqlite3`** | Necesita herramientas de compilación: `sudo apt install python3 make g++`. En Docker ya vienen. |
| **`/ban`, `/mute` o `/expulsar` no funcionan** | El bot tiene que ser **admin del grupo**. Pide a un admin que lo haga admin. |
| **`/apagar` o `/borrarbot` dicen que no eres el dueño** | Solo el dueño puede: pon tu JID en `OWNER_JID` en `.env` (ej. `5511999999999@s.whatsapp.net`) o hazlo desde un grupo donde eres el creador (superadmin). |
| **El bot se desconecta solo** | Comprueba tu internet. El bot reconecta solo con backoff (hasta 60 s). Si es un VPS, comprueba que no se duerma (algunos planes gratuitos duermen el contenedor). |
| **Número bloqueado** | Usa un número secundario. No hay forma de "desbloquearlo" desde el bot: apela en WhatsApp y espera. Evita spam y mensajes en masa. |
| **El panel pide contraseña** | Usuario `admin`, contraseña = `PANEL_PASSWORD` de tu `.env`. |

## Variables de entorno

Ver `.env.example` (sin claves reales, solo marcadores). Las importantes:

| Variable | Qué es |
|---|---|
| `GEMINI_API_KEY` | Clave de Gemini para la IA (gratis en AI Studio) |
| `OPENAI_API_KEY` | Opcional, alternativa (reservada para uso futuro) |
| `PANEL_PASSWORD` | Contraseña del panel web (¡cámbiala!) |
| `PANEL_PORT` | Puerto del panel (por defecto 3000) |
| `AI_CHAT_ENABLED` | Modo conversacional de IA en grupos (por defecto `false`) |
| `AI_RATE_LIMIT_PER_HOUR` | Máx. de llamadas de IA por usuario por hora (por defecto 20) |
| `MAX_IMAGE_BYTES` / `MAX_VIDEO_BYTES` | Límites de archivos (10 MB / 16 MB) |
| `MAX_AUDIO_SECONDS` | Duración máx. de audio30 (30 s) |

## Licencia

MIT. Úsalo por tu cuenta y respetando los términos de WhatsApp.
