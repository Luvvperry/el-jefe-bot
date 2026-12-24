/**
 * LOTE 5 — Catálogo de las 96 acciones de interacción.
 *
 * GIFs: API pública gratuita SIN clave.
 * - Primaria: nekos.best — GET https://nekos.best/api/v2/{categoria}
 *   responde { results: [{ url: "...gif" }] }. Verificada en vivo 2026-12-23.
 * - Respaldo: otakugifs.xyz — GET https://api.otakugifs.xyz/gif?reaction={categoria}
 *   responde { url: "...gif" }. Verificada en vivo 2026-12-23.
 *   (waifu.pics NO se usa: su web tiene reto anti-bot y su API
 *   api.waifu.pics devolvió "empty reply" desde este servidor el 2026-12-23.)
 *
 * Mapeo: cada acción usa la categoría más cercana de la API. Las acciones
 * sin categoría exacta (cantar, regalar, casar, jugar, etc.) usan la
 * genérica más próxima, indicada en el campo `category` de cada acción.
 * Categorías nekos.best verificadas: kiss, hug, pat, cuddle, handhold,
 * bite, wink, smile, laugh, dance, happy, sip, blowkiss, clap, highfive,
 * blush, thumbsup, peck, carry, lappillow, tickle, handshake, cry, wave,
 * sleep, nom, run, lurk, shocked, angry, pout, smug, nope, yeet, baka,
 * bored, think, feed, poke, stare, nod, spin, bonk, punch, kick, slap.
 * Categorías otakugifs usadas solo donde nekos.best no tiene equivalente:
 * lick (lamer), woah (gritar, respaldo).
 */

export type InteractionKind = 'carino' | 'pique' | 'neutro';
export type GifApi = 'nekos' | 'otaku';

export interface InteractionAction {
  /** Nombre del comando (sin prefijo): /beso, /abrazo... */
  name: string;
  kind: InteractionKind;
  /** Frase en tercera persona para el gesto solo ("se dio un beso"). */
  label: string;
  emoji: string;
  /** API primaria y su categoría. */
  api: GifApi;
  category: string;
  /** API de respaldo y su categoría (cuando la primaria falla). */
  fallbackApi: GifApi;
  fallbackCategory: string;
  /** Textos con {a} = quien hace el gesto, {b} = a quién. Se elige uno al azar. */
  texts: string[];
}

/** Categorías GIF de nekos.best (todas devuelven GIF). */
export const NEKOS_CATEGORIES = new Set([
  'lurk', 'shoot', 'sleep', 'clap', 'shrug', 'stare', 'wave', 'poke', 'confused',
  'smile', 'peck', 'wink', 'sip', 'blush', 'smug', 'tickle', 'yeet', 'think',
  'highfive', 'feed', 'wag', 'bite', 'teehee', 'shocked', 'bleh', 'bored', 'nom',
  'nya', 'yawn', 'facepalm', 'cuddle', 'kick', 'happy', 'carry', 'hug', 'kabedon',
  'baka', 'bonk', 'pat', 'angry', 'spin', 'shake', 'run', 'nod', 'nope', 'kiss',
  'dance', 'punch', 'handshake', 'slap', 'cry', 'lappillow', 'pout', 'blowkiss',
  'handhold', 'salute', 'thumbsup', 'laugh', 'tableflip',
]);

/** Categorías de otakugifs.xyz (todas devuelven GIF, verificadas en vivo). */
export const OTAKU_CATEGORIES = new Set([
  'airkiss', 'angrystare', 'bite', 'blush', 'brofist', 'celebrate', 'cry', 'drool',
  'facepalm', 'happy', 'headbang', 'hug', 'kiss', 'laugh', 'lick', 'love', 'mad',
  'nervous', 'no', 'nom', 'nosebleed', 'nuzzle', 'nyah', 'pat', 'poke', 'pout',
  'punch', 'run', 'slap', 'smile', 'smug', 'sneeze', 'sorry', 'stare', 'surprised',
  'thumbsup', 'tickle', 'tired', 'wave', 'wink', 'woah', 'yawn', 'sip', 'sleep',
  'dance', 'cuddle', 'handhold', 'kick', 'clap',
]);

const N = 'nekos' as const;
const O = 'otaku' as const;

/* a = quien hace el gesto, b = a quién. 3 textos por acción. */
export const ACTIONS: InteractionAction[] = [
  /* ---------------- CARIÑO (+2 de vínculo) ---------------- */
  { name: 'beso', kind: 'carino', label: 'se dio un beso', emoji: '😘', api: N, category: 'kiss', fallbackApi: O, fallbackCategory: 'kiss', texts: [
    '{a} le dio un beso a {b} 😘',
    '{a} besó a {b} con todo el cariño del mundo 💋',
    '{a} le robó un beso a {b}, qué atrevido 😏💋',
  ] },
  { name: 'abrazo', kind: 'carino', label: 'se dio un abrazo', emoji: '🫂', api: N, category: 'hug', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} abrazó fuerte a {b} 🫂',
    '{a} se colgó del cuello de {b} con un abrazo 💛',
    '{a} le dio el abrazo más calentito a {b} 🤗',
  ] },
  { name: 'acariciar', kind: 'carino', label: 'se acarició', emoji: '🥰', api: N, category: 'pat', fallbackApi: O, fallbackCategory: 'pat', texts: [
    '{a} acarició la cabecita de {b} 🥰',
    '{a} le dio unos cariños muy tiernos a {b} 💕',
    '{a} mimó a {b} con un cariño 🥹',
  ] },
  { name: 'acurrucar', kind: 'carino', label: 'se acurrucó', emoji: '🤗', api: N, category: 'cuddle', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} se acurrucó con {b} bien a gusto 🤗',
    '{a} se hizo bolita junto a {b} 🥰',
    '{a} se acurrucó con {b} como si fuera su almohada 💤',
  ] },
  { name: 'mano', kind: 'carino', label: 'se tomó de la mano', emoji: '🤝', api: N, category: 'handhold', fallbackApi: O, fallbackCategory: 'handhold', texts: [
    '{a} tomó la mano de {b} 🤝💕',
    '{a} tomó la mano de {b} y no la soltó más 🥰',
    '{a} caminó de la mano con {b}, qué lindos 😍',
  ] },
  { name: 'morder', kind: 'carino', label: 'dio un mordisquito', emoji: '😋', api: N, category: 'bite', fallbackApi: O, fallbackCategory: 'bite', texts: [
    '{a} le dio un mordisquito de juego a {b} 😋',
    '{a} mordió a {b} con cariño, cuidado 😅',
    '{a} le dio una mordida suave a {b}, de puro amor 😏',
  ] },
  { name: 'lamber', kind: 'carino', label: 'se lamió', emoji: '👅', api: O, category: 'lick', fallbackApi: N, fallbackCategory: 'bite', texts: [
    '{a} lamió a {b} 😳👅',
    '{a} le dio una lamida a {b}, qué raro pero bueno 😅',
    '{a} está lamiendo a {b} como si fuera un helado 😋',
  ] },
  { name: 'guiño', kind: 'carino', label: 'guiñó un ojo', emoji: '😉', api: N, category: 'wink', fallbackApi: O, fallbackCategory: 'wink', texts: [
    '{a} le guiñó un ojo a {b} 😉',
    '{a} le dio un guiño de coqueteo a {b} 😏',
    '{a} le hizo ojitos a {b}, ya saben lo que viene 😌',
  ] },
  { name: 'sonreir', kind: 'carino', label: 'sonrió', emoji: '😊', api: N, category: 'smile', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} le sonrió a {b} con esa sonrisa 😊',
    '{a} le regaló una sonrisa a {b} 💛',
    '{a} sonrió al ver a {b}, qué lindo 🥰',
  ] },
  { name: 'reir', kind: 'carino', label: 'se rio', emoji: '😂', api: N, category: 'laugh', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} se rio fuerte con {b} 😂',
    '{a} no paraba de reírse con {b} 🤣',
    '{a} soltó la carcajada con {b}, qué risa 😆',
  ] },
  { name: 'bailar', kind: 'carino', label: 'empezó a bailar', emoji: '💃', api: N, category: 'dance', fallbackApi: O, fallbackCategory: 'dance', texts: [
    '{a} invitó a {b} a bailar 💃🕺',
    '{a} se marcó un baile con {b}, qué ritmo 🔥',
    '{a} bailó pegadito a {b} 😏💃',
  ] },
  { name: 'cantar', kind: 'carino', label: 'empezó a cantar', emoji: '🎤', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le cantó una cancioncita a {b} 🎤💕',
    '{a} le dedicó una canción a {b} con todo el sentimiento 🎶',
    '{a} empezó a cantar con {b}, dúo genial 🎵',
  ] },
  { name: 'cafe', kind: 'carino', label: 'tomó un café', emoji: '☕', api: N, category: 'sip', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} le pagó un café a {b} ☕💛',
    '{a} tomó un cafecito con {b}, buena charla ☕',
    '{a} le llevó un café calentito a {b} 😌☕',
  ] },
  { name: 'regalito', kind: 'carino', label: 'dio un regalito', emoji: '🎁', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le dio un regalito a {b} 🎁💕',
    '{a} sorprendió a {b} con un regalo, qué gesto 🎁',
    '{a} le dio algo bonito a {b}, se lo merecía 🥰',
  ] },
  { name: 'casar', kind: 'carino', label: 'se casó', emoji: '💍', api: N, category: 'blowkiss', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} le pidió matrimonio a {b} 💍😍',
    '{a} se casó con {b}, ¡vivan los novios! 💒',
    '{a} le puso el anillo a {b}, ya son marido y mujer 💍',
  ] },
  { name: 'amar', kind: 'carino', label: 'se enamoró', emoji: '❤️', api: N, category: 'hug', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} ama a {b} con todo el corazón ❤️',
    '{a} le declaró su amor a {b} 💘',
    '{a} está perdidamente enamorado de {b} 😍',
  ] },
  { name: 'consolar', kind: 'carino', label: 'se consoló', emoji: '🫂', api: N, category: 'cuddle', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} consoló a {b}, todo va a estar bien 🫂',
    '{a} abrazó a {b} para pasar el mal momento 💛',
    '{a} le dio consuelo a {b}, qué buen amigo 🥹',
  ] },
  { name: 'proteger', kind: 'carino', label: 'se protegió', emoji: '🛡️', api: N, category: 'hug', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} protegió a {b} de todo mal 🛡️',
    '{a} se puso delante de {b} como escudo 💪',
    '{a} cuida a {b} como si fuera su tesoro 🫶',
  ] },
  { name: 'felicitar', kind: 'carino', label: 'felicitó', emoji: '🎉', api: N, category: 'clap', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} felicitó a {b} por el logro 🎉',
    '{a} celebró por {b}, ¡qué grande! 👏',
    '{a} celebró a {b} como se merece 🥳',
  ] },
  { name: 'aplauso', kind: 'carino', label: 'aplaudió', emoji: '👏', api: N, category: 'clap', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le dio un aplauso a {b} 👏',
    '{a} aplaudió por {b}, bravo 👏👏',
    '{a} ovacionó a {b} como en los premios 🏆',
  ] },
  { name: 'choque', kind: 'carino', label: 'chocó los cinco', emoji: '🖐️', api: N, category: 'highfive', fallbackApi: O, fallbackCategory: 'brofist', texts: [
    '{a} chocó los cinco con {b} 🖐️',
    '{a} le dio el choca esos cinco a {b}, ¡eso! 🙌',
    '{a} y {b} chocaron palmas, equipazo 🔥',
  ] },
  { name: 'coquetear', kind: 'carino', label: 'coqueteó', emoji: '😏', api: N, category: 'blush', fallbackApi: O, fallbackCategory: 'blush', texts: [
    '{a} coqueteó con {b} 😏💕',
    '{a} ligó con {b}, qué descarado 😌',
    '{a} está ligando con {b}, se nota a la legua 😏',
  ] },
  { name: 'jugar', kind: 'carino', label: 'empezó a jugar', emoji: '🎮', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} empezó a jugar con {b} 🎮',
    '{a} armó el juego con {b}, a ver quién gana 😄',
    '{a} jugó con {b} toda la tarde, qué diversión 🎲',
  ] },
  { name: 'cuidar', kind: 'carino', label: 'se cuidó', emoji: '🫶', api: N, category: 'pat', fallbackApi: O, fallbackCategory: 'pat', texts: [
    '{a} cuidó a {b} con mucho cariño 🫶',
    '{a} está pendiente de {b}, qué buen amigo 💛',
    '{a} cuida a {b} como a su hermanito 🥹',
  ] },
  { name: 'ayudar', kind: 'carino', label: 'ayudó', emoji: '🤲', api: N, category: 'handshake', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} ayudó a {b} sin pensarlo dos veces 🤲',
    '{a} le echó una mano a {b}, así se hace 💪',
    '{a} salvó el día ayudando a {b} 🦸',
  ] },
  { name: 'curar', kind: 'carino', label: 'se curó', emoji: '💊', api: N, category: 'pat', fallbackApi: O, fallbackCategory: 'pat', texts: [
    '{a} curó a {b}, ya quedó como nuevo 💊',
    '{a} le puso una curita a {b}, no duele nada 🩹',
    '{a} cuidó a {b} hasta que se sintió mejor 🥰',
  ] },
  { name: 'animar', kind: 'carino', label: 'se animó', emoji: '💪', api: N, category: 'highfive', fallbackApi: O, fallbackCategory: 'brofist', texts: [
    '{a} animó a {b}, ¡tú puedes! 💪',
    '{a} le subió el ánimo a {b} con todo 🙌',
    '{a} le dio fuerzas a {b}, no te rindas 🔥',
  ] },
  { name: 'motivar', kind: 'carino', label: 'se motivó', emoji: '🔥', api: N, category: 'thumbsup', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} motivó a {b} a darlo todo 🔥',
    '{a} le dio el discurso motivacional a {b} 💪',
    '{a} inspiró a {b}, ahora sí lo va a lograr 🚀',
  ] },
  { name: 'piquito', kind: 'carino', label: 'dio un piquito', emoji: '💋', api: N, category: 'peck', fallbackApi: O, fallbackCategory: 'kiss', texts: [
    '{a} le dio un piquito a {b} 💋',
    '{a} le robó un besito en la mejilla a {b} 😘',
    '{a} le dio un piquito tierno a {b} 🥰',
  ] },
  { name: 'cargar', kind: 'carino', label: 'se cargó', emoji: '💪', api: N, category: 'carry', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} cargó a {b} como si no pesara nada 💪',
    '{a} se echó a {b} al hombro, qué fuerte 😆',
    '{a} está cargando a {b} por todo el grupo 😂',
  ] },
  { name: 'regazo', kind: 'carino', label: 'se acostó en el regazo', emoji: '😴', api: N, category: 'lappillow', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} se acostó en el regazo de {b} 😴💕',
    '{a} se durmió en las piernas de {b}, qué rico 🥰',
    '{a} usa el regazo de {b} de almohada 😌',
  ] },
  { name: 'cosquillas', kind: 'carino', label: 'hizo cosquillas', emoji: '🤣', api: N, category: 'tickle', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le hizo cosquillas a {b} 🤣',
    '{a} no para de hacerle cosquillas a {b}, ¡para! 😂',
    '{a} atacó a {b} con cosquillas, qué risa 😆',
  ] },
  { name: 'perdonar', kind: 'carino', label: 'perdonó', emoji: '🕊️', api: N, category: 'hug', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} perdonó a {b}, a seguir adelante 🕊️',
    '{a} le dio otra oportunidad a {b} 💛',
    '{a} ya no le guarda rencor a {b}, qué grande 🫶',
  ] },
  { name: 'prometer', kind: 'carino', label: 'prometió', emoji: '🤞', api: N, category: 'handshake', fallbackApi: O, fallbackCategory: 'handhold', texts: [
    '{a} le prometió a {b} que nunca lo va a dejar 🤞',
    '{a} hizo una promesa con {b}, palabra de honor 🤝',
    '{a} le juró a {b} que siempre va a estar ahí 💛',
  ] },
  { name: 'extrañar', kind: 'carino', label: 'extrañó', emoji: '🥺', api: N, category: 'cry', fallbackApi: O, fallbackCategory: 'cry', texts: [
    '{a} extraña mucho a {b} 🥺',
    '{a} extraña a {b}, vuelve pronto 💔',
    '{a} echa de menos a {b}, se siente el vacío 🥹',
  ] },
  { name: 'invitar', kind: 'carino', label: 'invitó', emoji: '🎉', api: N, category: 'wave', fallbackApi: O, fallbackCategory: 'wave', texts: [
    '{a} invitó a {b} a salir 🎉',
    '{a} le hizo la invitación a {b}, no se puede decir que no 😄',
    '{a} invitó a {b} a algo genial, ¿aceptas? 😏',
  ] },
  { name: 'agradecer', kind: 'carino', label: 'agradeció', emoji: '🙏', api: N, category: 'thumbsup', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le agradeció a {b} de corazón 🙏',
    '{a} le agradeció a {b}, ¡qué grande! 💛',
    '{a} está muy agradecido con {b} 🫶',
  ] },
  { name: 'celebrar', kind: 'carino', label: 'celebró', emoji: '🥳', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} celebró con {b} a lo grande 🥳',
    '{a} armó la fiesta con {b}, ¡salud! 🎊',
    '{a} festejó con {b} como debe ser 🎉',
  ] },

  /* ---------------- PIQUE (−2 de vínculo) ---------------- */
  { name: 'bonk', kind: 'pique', label: 'dio un bonk', emoji: '🔨', api: N, category: 'bonk', fallbackApi: O, fallbackCategory: 'headbang', texts: [
    '{a} le dio un bonk a {b} 🔨',
    '{a} le pegó con el martillo a {b}, ¡bonk! 🤣',
    '{a} dejó a {b} mareado con un bonk 😵',
  ] },
  { name: 'pelear', kind: 'pique', label: 'peleó', emoji: '🥊', api: N, category: 'punch', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} peleó con {b} 🥊',
    '{a} le mandó un puñetazo a {b}, se armó la pelea 😤',
    '{a} y {b} se fueron a los puños, ¡sepárenlos! 😱',
  ] },
  { name: 'patear', kind: 'pique', label: 'pateó', emoji: '🦵', api: N, category: 'kick', fallbackApi: O, fallbackCategory: 'kick', texts: [
    '{a} pateó a {b} 🦵',
    '{a} le dio una patada a {b}, ¡qué fuerte! 😤',
    '{a} mandó a {b} volando con una patada 🤣',
  ] },
  { name: 'abofetear', kind: 'pique', label: 'dio una bofetada', emoji: '🖐️', api: N, category: 'slap', fallbackApi: O, fallbackCategory: 'slap', texts: [
    '{a} le dio una bofetada a {b} 🖐️',
    '{a} le mandó un cachetazo a {b}, ¡pum! 😱',
    '{a} le dejó la mejilla roja a {b} con un golpe 😤',
  ] },
  { name: 'pellizcar', kind: 'pique', label: 'pellizcó', emoji: '🤏', api: N, category: 'poke', fallbackApi: O, fallbackCategory: 'poke', texts: [
    '{a} pellizcó a {b} 🤏',
    '{a} le dio un pellizco a {b}, ¡ay! 😖',
    '{a} está pellizcando a {b}, qué malo 😂',
  ] },
  { name: 'perseguir', kind: 'pique', label: 'persiguió', emoji: '🏃', api: N, category: 'run', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} persiguió a {b} por todo el grupo 🏃',
    '{a} está corriendo detrás de {b}, ¡huye! 😂',
    '{a} no deja a {b} en paz, lo persigue a todos lados 😤',
  ] },
  { name: 'esconder', kind: 'pique', label: 'se escondió', emoji: '🙈', api: N, category: 'lurk', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} se escondió de {b} 🙈',
    '{a} se escondió detrás del sofá para que {b} no lo vea 😂',
    '{a} se está escondiendo de {b}, qué miedo 😅',
  ] },
  { name: 'asustar', kind: 'pique', label: 'asustó', emoji: '😱', api: N, category: 'shocked', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} asustó a {b} 😱',
    '{a} le dio un susto a {b}, casi se infarta 😂',
    '{a} saltó de la nada y asustó a {b}, ¡bu! 👻',
  ] },
  { name: 'odiar', kind: 'pique', label: 'odió', emoji: '😠', api: N, category: 'angry', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} odia a {b} con toda el alma 😠',
    '{a} no soporta a {b}, ni lo mira 😤',
    '{a} le tiene rabia a {b}, qué enojo 😡',
  ] },
  { name: 'celos', kind: 'pique', label: 'tuvo celos', emoji: '😒', api: N, category: 'pout', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} tuvo celos de {b} 😒',
    '{a} está celoso de {b}, se nota 😏',
    '{a} se muere de celos por {b}, qué vergüenza 😅',
  ] },
  { name: 'enojar', kind: 'pique', label: 'se enojó', emoji: '😡', api: N, category: 'angry', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} dejó a {b} enojado 😡',
    '{a} hizo enojar a {b}, cuidado que explota 😤',
    '{a} dejó a {b} bien enojado, ni lo mira 😠',
  ] },
  { name: 'burlar', kind: 'pique', label: 'se burló', emoji: '😝', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} se burló de {b} 😝',
    '{a} se ríe de {b} en su cara, qué malo 😂',
    '{a} se está burlando de {b}, no vale 😤',
  ] },
  { name: 'ignorar', kind: 'pique', label: 'ignoró', emoji: '🙄', api: N, category: 'nope', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} ignoró a {b} por completo 🙄',
    '{a} dejó a {b} en visto, qué feo 😅',
    '{a} finge que {b} no existe, pobre 🥺',
  ] },
  { name: 'empujar', kind: 'pique', label: 'empujó', emoji: '💢', api: N, category: 'yeet', fallbackApi: O, fallbackCategory: 'woah', texts: [
    '{a} empujó a {b} 💢',
    '{a} tiró a {b} lejos, ¡fuera! 😤',
    '{a} le dio un empujón a {b}, se pasó 😱',
  ] },
  { name: 'insultar', kind: 'pique', label: 'insultó', emoji: '🤬', api: N, category: 'baka', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} insultó a {b} 🤬',
    '{a} le dijo de todo a {b}, se pasó 😤',
    '{a} está insultando a {b} sin parar, qué barbaridad 😱',
  ] },
  { name: 'callar', kind: 'pique', label: 'calló', emoji: '🤫', api: N, category: 'stare', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} calló a {b} 🤫',
    '{a} le mandó a {b} callarse la boca, ¡shhh! 😤',
    '{a} le mandó a {b} quedarse quieto, ni modo 😅',
  ] },
  { name: 'huir', kind: 'pique', label: 'huyó', emoji: '💨', api: N, category: 'run', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} huyó de {b} 💨',
    '{a} salió corriendo de {b}, ni lo alcanzó 😂',
    '{a} se alejó de {b} corriendo, qué miedo 😅',
  ] },
  { name: 'golpear', kind: 'pique', label: 'golpeó', emoji: '💥', api: N, category: 'punch', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} golpeó a {b} 💥',
    '{a} golpeó a {b}, ¡eso dolió! 😖',
    '{a} le dio unos buenos golpes a {b} 😤',
  ] },
  { name: 'fastidiar', kind: 'pique', label: 'está fastidiando', emoji: '😩', api: N, category: 'bleh', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} fastidió a {b} 😩',
    '{a} no para de fastidiar a {b}, qué pesado 😤',
    '{a} dejó a {b} harto, ya basta 😅',
  ] },
  { name: 'molestar', kind: 'pique', label: 'molestó', emoji: '😜', api: N, category: 'teehee', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} molestó a {b} 😜',
    '{a} está provocando a {b}, qué malo 😏',
    '{a} no para de molestar a {b}, déjalo 😂',
  ] },
  { name: 'amenazar', kind: 'pique', label: 'amenazó', emoji: '🔪', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} amenazó a {b} 🔪',
    '{a} le lanzó la amenaza a {b}, cuidado 😱',
    '{a} está amenazando a {b}, qué miedo 😤',
  ] },
  { name: 'trollear', kind: 'pique', label: 'trolleó', emoji: '🤡', api: N, category: 'baka', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} trolleó a {b} 🤡',
    '{a} le hizo una broma pesada a {b}, cayó redondito 😂',
    '{a} está trolleando a {b}, qué mal 😅',
  ] },

  /* ---------------- NEUTRO (no mueve el vínculo) ---------------- */
  { name: 'saludar', kind: 'neutro', label: 'saludó', emoji: '👋', api: N, category: 'wave', fallbackApi: O, fallbackCategory: 'wave', texts: [
    '{a} saludó a {b} 👋',
    '{a} le extendió la mano a {b} para saludarlo 😄',
    '{a} le dijo hola a {b}, qué educado 👋',
  ] },
  { name: 'llorar', kind: 'neutro', label: 'lloró', emoji: '😭', api: N, category: 'cry', fallbackApi: O, fallbackCategory: 'cry', texts: [
    '{a} lloró en el hombro de {b} 😭',
    '{a} empezó a llorar con {b}, qué triste 🥺',
    '{a} soltó el llanto delante de {b} 😢',
  ] },
  { name: 'dormir', kind: 'neutro', label: 'se fue a dormir', emoji: '😴', api: N, category: 'sleep', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} se fue a dormir con {b} 😴',
    '{a} durmió al lado de {b} 💤',
    '{a} y {b} echaron una siesta juntos 😪',
  ] },
  { name: 'comer', kind: 'neutro', label: 'comió', emoji: '🍽️', api: N, category: 'nom', fallbackApi: O, fallbackCategory: 'nom', texts: [
    '{a} comió con {b} 🍽️',
    '{a} se mandó unos tacos con {b} 🌮',
    '{a} compartió la comida con {b}, qué buen amigo 😋',
  ] },
  { name: 'beber', kind: 'neutro', label: 'bebió', emoji: '🥤', api: N, category: 'sip', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} brindó con {b} 🥤',
    '{a} se tomó unas cervezas con {b} 🍻',
    '{a} se tomó una con {b}, salud 🥂',
  ] },
  { name: 'vergüenza', kind: 'neutro', label: 'se puso rojo de vergüenza', emoji: '🫣', api: N, category: 'blush', fallbackApi: O, fallbackCategory: 'blush', texts: [
    '{a} se puso rojo de vergüenza delante de {b} 🫣',
    '{a} no puede ni mirar a {b} de vergüenza 😳',
    '{a} se sonrojó con {b}, qué tierno 🥰',
  ] },
  { name: 'sorprender', kind: 'neutro', label: 'se sorprendió', emoji: '😲', api: N, category: 'shocked', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} sorprendió a {b} 😲',
    '{a} dejó a {b} con la boca abierta, ¡qué sorpresa! 😮',
    '{a} le dio la sorpresa a {b}, no se lo esperaba 🎉',
  ] },
  { name: 'mirar', kind: 'neutro', label: 'miró', emoji: '👀', api: N, category: 'stare', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} miró fijo a {b} 👀',
    '{a} no le quita el ojo de encima a {b} 😳',
    '{a} se quedó mirando a {b}, qué incómodo 😅',
  ] },
  { name: 'pensar', kind: 'neutro', label: 'empezó a pensar', emoji: '🤔', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} empezó a pensar en {b} 🤔',
    '{a} está pensando en {b}, ¿qué estará planeando? 😏',
    '{a} reflexionó sobre {b}, profundo 🧠',
  ] },
  { name: 'esperar', kind: 'neutro', label: 'esperó', emoji: '⏳', api: N, category: 'bored', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} esperó a {b} con paciencia ⏳',
    '{a} lleva horas esperando a {b}, qué paciencia 😅',
    '{a} está esperando a {b}, no tarda 😌',
  ] },
  { name: 'aburrir', kind: 'neutro', label: 'se aburrió', emoji: '🥱', api: N, category: 'bored', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} se aburrió con {b} 🥱',
    '{a} bostezó delante de {b}, qué aburrimiento 😅',
    '{a} está casi dormido con {b}, qué pereza 😴',
  ] },
  { name: 'ganar', kind: 'neutro', label: 'ganó', emoji: '🏆', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le ganó a {b} 🏆',
    '{a} venció a {b}, ¡qué grande! 🔥',
    '{a} dejó a {b} atrás, no tiene rival 😎',
  ] },
  { name: 'perder', kind: 'neutro', label: 'perdió', emoji: '😞', api: N, category: 'cry', fallbackApi: O, fallbackCategory: 'cry', texts: [
    '{a} perdió contra {b} 😞',
    '{a} no pudo con {b}, ni modo 🤷',
    '{a} se rindió ante {b}, qué triste 🥺',
  ] },
  { name: 'chambear', kind: 'neutro', label: 'empezó a trabajar', emoji: '💼', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} empezó a trabajar con {b} 💼',
    '{a} y {b} están en el trabajo, vamos 💪',
    '{a} trabajó junto a {b}, equipazo 👷',
  ] },
  { name: 'estudiar', kind: 'neutro', label: 'empezó a estudiar', emoji: '📚', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} estudió con {b} 📚',
    '{a} y {b} empezaron a estudiar, qué aplicados 🤓',
    '{a} ayudó a {b} a estudiar, qué buen amigo 📖',
  ] },
  { name: 'leer', kind: 'neutro', label: 'empezó a leer', emoji: '📖', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} le leyó un cuento a {b} 📖',
    '{a} leyó con {b}, qué intelectuales 🤓',
    '{a} le mostró un libro a {b}, a ver qué dice 📚',
  ] },
  { name: 'escribir', kind: 'neutro', label: 'empezó a escribir', emoji: '✍️', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} le escribió una cartita a {b} ✍️💕',
    '{a} escribió sobre {b}, todo un poeta 📝',
    '{a} le dejó un mensaje escrito a {b} 💌',
  ] },
  { name: 'cocinar', kind: 'neutro', label: 'empezó a cocinar', emoji: '👨‍🍳', api: N, category: 'feed', fallbackApi: O, fallbackCategory: 'nom', texts: [
    '{a} cocinó para {b} 👨‍🍳',
    '{a} preparó algo rico para {b}, ¡buen provecho! 🍲',
    '{a} hizo comida con {b}, qué rico 😋',
  ] },
  { name: 'despedir', kind: 'neutro', label: 'se despidió', emoji: '👋', api: N, category: 'wave', fallbackApi: O, fallbackCategory: 'wave', texts: [
    '{a} se despidió de {b} 👋',
    '{a} le dijo adiós a {b}, hasta luego 😢',
    '{a} se fue despidiendo de {b}, cuídate 👋',
  ] },
  { name: 'recibir', kind: 'neutro', label: 'recibió', emoji: '😄', api: N, category: 'smile', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} recibió a {b} con los brazos abiertos 😄',
    '{a} le dio la bienvenida a {b}, pasa 🎉',
    '{a} recibió a {b} como se merece 🙌',
  ] },
  { name: 'pedir', kind: 'neutro', label: 'pidió', emoji: '🙏', api: N, category: 'poke', fallbackApi: O, fallbackCategory: 'poke', texts: [
    '{a} le pidió un favor a {b} 🙏',
    '{a} le pidió algo a {b}, ¿será que lo hace? 😅',
    '{a} está pidiendo cosas a {b}, qué pedidor 😂',
  ] },
  { name: 'soñar', kind: 'neutro', label: 'soñó', emoji: '💭', api: N, category: 'sleep', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} soñó con {b} 💭',
    '{a} está soñando despierto con {b} 😴',
    '{a} soñó toda la noche con {b}, qué lindo 🥰',
  ] },
  { name: 'despertar', kind: 'neutro', label: 'despertó', emoji: '⏰', api: N, category: 'yawn', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} despertó a {b} ⏰',
    '{a} le dio los buenos días a {b}, despierta 😄',
    '{a} despertó a {b} con un sustito 😂',
  ] },
  { name: 'correr', kind: 'neutro', label: 'salió a correr', emoji: '🏃', api: N, category: 'run', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} salió a correr con {b} 🏃',
    '{a} y {b} hicieron una corridita, ¿quién ganó? 😄',
    '{a} corrió junto a {b}, qué resistencia 💪',
  ] },
  { name: 'saltar', kind: 'neutro', label: 'saltó', emoji: '🦘', api: N, category: 'spin', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} saltó encima de {b} 🦘',
    '{a} saltó encima de {b} 😂',
    '{a} saltó con {b}, qué energía 🤸',
  ] },
  { name: 'escuchar', kind: 'neutro', label: 'escuchó', emoji: '👂', api: N, category: 'nod', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} escuchó a {b} con atención 👂',
    '{a} le prestó oído a {b}, cuéntame todo 😌',
    '{a} escucha a {b} sin juzgar, qué buen amigo 💛',
  ] },
  { name: 'hablar', kind: 'neutro', label: 'habló', emoji: '🗣️', api: N, category: 'nod', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} habló con {b} 🗣️',
    '{a} empezó a conversar con {b}, buena charla 😄',
    '{a} le contó todo a {b}, qué chisme 👀',
  ] },
  { name: 'gritar', kind: 'neutro', label: 'gritó', emoji: '📢', api: N, category: 'shocked', fallbackApi: O, fallbackCategory: 'woah', texts: [
    '{a} gritó con {b} 📢',
    '{a} dio un grito con {b}, ¡se escucha desde aquí! 😂',
    '{a} gritó junto a {b}, qué escándalo 🙉',
  ] },
  { name: 'susurrar', kind: 'neutro', label: 'susurró', emoji: '🤫', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} le susurró algo a {b} 🤫',
    '{a} le contó un secreto al oído a {b} 😏',
    '{a} susurró con {b}, ¿qué estarán tramando? 👀',
  ] },
  { name: 'mentir', kind: 'neutro', label: 'mintió', emoji: '🤥', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} le mintió a {b} 🤥',
    '{a} le contó una historia a {b}, ¿será que le cree? 😅',
    '{a} está inventando cosas sobre {b} 😂',
  ] },
  { name: 'espiar', kind: 'neutro', label: 'espió', emoji: '🕵️', api: N, category: 'lurk', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} espió a {b} 🕵️',
    '{a} está vigilando a {b}, qué raro 😅',
    '{a} vigila a {b} desde lejos, sospechoso 👀',
  ] },
  { name: 'vigilar', kind: 'neutro', label: 'vigiló', emoji: '👁️', api: N, category: 'stare', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} vigila a {b} 👁️',
    '{a} no le quita el ojo a {b}, qué intenso 😳',
    '{a} está cuidando a {b} desde lejos 👀',
  ] },
  { name: 'retar', kind: 'neutro', label: 'desafió', emoji: '😤', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} desafió a {b} 😤',
    '{a} le lanzó el desafío a {b}, ¿te atreves? 🔥',
    '{a} desafió a {b}, va a estar bueno 😏',
  ] },
  { name: 'competir', kind: 'neutro', label: 'compitió', emoji: '🏁', api: N, category: 'run', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} compitió contra {b} 🏁',
    '{a} se midió con {b}, a ver quién es mejor 😤',
    '{a} y {b} están compitiendo, qué nivel 🔥',
  ] },
  { name: 'entrenar', kind: 'neutro', label: 'entrenó', emoji: '🏋️', api: N, category: 'spin', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} entrenó con {b} 🏋️',
    '{a} se puso fuerte con {b}, vamos al gimnasio 💪',
    '{a} y {b} están entrenando, qué disciplina 🔥',
  ] },
  { name: 'meditar', kind: 'neutro', label: 'meditó', emoji: '🧘', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} meditó con {b} 🧘',
    '{a} quedó zen con {b}, paz interior 😌',
    '{a} y {b} están en modo relax, ommm 🕉️',
  ] },
];

/** Textos genéricos para el gesto solo (sin mención ni respuesta). */
export const SELF_TEXTS: Record<InteractionKind, string[]> = {
  carino: [
    '{a} {label} solo, necesita cariño 🥺',
    '{a} {label} sin nadie, qué triste pero tierno 😌',
  ],
  pique: [
    '{a} {label} solo, qué triste 😂',
    '{a} {label} a sí mismo, ni modo 🤣',
  ],
  neutro: [
    '{a} {label} solo 😌',
    '{a} {label} sin compañía 😅',
  ],
};

export function getAction(name: string): InteractionAction | undefined {
  return ACTIONS.find((a) => a.name === name);
}
