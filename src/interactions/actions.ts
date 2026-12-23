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
 * lick (lamber), woah (gritar, respaldo).
 */

export type InteractionKind = 'carino' | 'pique' | 'neutro';
export type GifApi = 'nekos' | 'otaku';

export interface InteractionAction {
  /** Nombre del comando (sin prefijo): /beso, /abrazo... */
  name: string;
  kind: InteractionKind;
  /** Frase en tercera persona para el gesto en solitario ("se dio un beso"). */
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
    '{a} le plantó un beso a {b} 😘',
    '{a} besó a {b} con todo el cariño del mundo 💋',
    '{a} le robó un beso a {b}, qué atrevido 😏💋',
  ] },
  { name: 'abrazo', kind: 'carino', label: 'se dio un abrazo', emoji: '🫂', api: N, category: 'hug', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} abrazó fuerte a {b} 🫂',
    '{a} se le colgó del cuello a {b} con un abrazo 💛',
    '{a} le dio el abrazo más cálido a {b} 🤗',
  ] },
  { name: 'acariciar', kind: 'carino', label: 'se acarició', emoji: '🥰', api: N, category: 'pat', fallbackApi: O, fallbackCategory: 'pat', texts: [
    '{a} acarició la cabecita de {b} 🥰',
    '{a} le dio unas caricias bien tiernas a {b} 💕',
    '{a} consintió a {b} con una acaricia 🥹',
  ] },
  { name: 'acurrucar', kind: 'carino', label: 'se acurrucó', emoji: '🤗', api: N, category: 'cuddle', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} se acurrucó con {b} bien agustito 🤗',
    '{a} se hizo bolita junto a {b} 🥰',
    '{a} se acurrucó con {b} como si fuera su almohada 💤',
  ] },
  { name: 'mano', kind: 'carino', label: 'se tomó de la mano', emoji: '🤝', api: N, category: 'handhold', fallbackApi: O, fallbackCategory: 'handhold', texts: [
    '{a} le tomó la mano a {b} 🤝💕',
    '{a} agarró la mano de {b} y ya no la soltó 🥰',
    '{a} caminó de la mano con {b}, qué tiernos 😍',
  ] },
  { name: 'morder', kind: 'carino', label: 'se dio una mordidita', emoji: '😋', api: N, category: 'bite', fallbackApi: O, fallbackCategory: 'bite', texts: [
    '{a} le dio una mordidita juguetona a {b} 😋',
    '{a} mordió a {b} de cariño, aguas 😅',
    '{a} le pegó una mordida suave a {b}, de puro amor 😏',
  ] },
  { name: 'lamber', kind: 'carino', label: 'se lamió', emoji: '👅', api: O, category: 'lick', fallbackApi: N, fallbackCategory: 'bite', texts: [
    '{a} lamió a {b} 😳👅',
    '{a} le dio una lamida a {b}, qué raro pero va 😅',
    '{a} anda lamiendo a {b} como si fuera paleta 😋',
  ] },
  { name: 'guiño', kind: 'carino', label: 'guiñó un ojo', emoji: '😉', api: N, category: 'wink', fallbackApi: O, fallbackCategory: 'wink', texts: [
    '{a} le guiñó un ojo a {b} 😉',
    '{a} le echó un guiño coqueto a {b} 😏',
    '{a} le hizo ojitos a {b}, ya saben qué sigue 😌',
  ] },
  { name: 'sonreir', kind: 'carino', label: 'sonrió', emoji: '😊', api: N, category: 'smile', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} le sonrió a {b} con esa sonrisa 😊',
    '{a} le regaló una sonrisa a {b} 💛',
    '{a} sonrió al ver a {b}, qué bonito 🥰',
  ] },
  { name: 'reir', kind: 'carino', label: 'se rio', emoji: '😂', api: N, category: 'laugh', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} se rio a carcajadas con {b} 😂',
    '{a} no paraba de reírse con {b} 🤣',
    '{a} se soltó la risa con {b}, qué cotorreo 😆',
  ] },
  { name: 'bailar', kind: 'carino', label: 'se puso a bailar', emoji: '💃', api: N, category: 'dance', fallbackApi: O, fallbackCategory: 'dance', texts: [
    '{a} sacó a bailar a {b} 💃🕺',
    '{a} se echó un baile con {b}, qué ritmo 🔥',
    '{a} bailó pegadito con {b} 😏💃',
  ] },
  { name: 'cantar', kind: 'carino', label: 'se puso a cantar', emoji: '🎤', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le cantó una rolita a {b} 🎤💕',
    '{a} le dedicó una canción a {b} con todo el sentimiento 🎶',
    '{a} se puso a cantar con {b}, dueto chido 🎵',
  ] },
  { name: 'cafe', kind: 'carino', label: 'se tomó un café', emoji: '☕', api: N, category: 'sip', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} le invitó un café a {b} ☕💛',
    '{a} se tomó un cafecito con {b}, plática chida ☕',
    '{a} le llevó un café calientito a {b} 😌☕',
  ] },
  { name: 'regalito', kind: 'carino', label: 'se dio un regalito', emoji: '🎁', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le dio un regalito a {b} 🎁💕',
    '{a} sorprendió a {b} con un regalo, qué detalle 🎁',
    '{a} le regaló algo bonito a {b}, se lo merecía 🥰',
  ] },
  { name: 'casar', kind: 'carino', label: 'se casó', emoji: '💍', api: N, category: 'blowkiss', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} le propuso matrimonio a {b} 💍😍',
    '{a} se casó con {b}, ¡que vivan los novios! 💒',
    '{a} le puso el anillo a {b}, ya son marido y mujer 💍',
  ] },
  { name: 'amar', kind: 'carino', label: 'se enamoró', emoji: '❤️', api: N, category: 'hug', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} ama a {b} con todo el corazón ❤️',
    '{a} le declaró su amor a {b} 💘',
    '{a} está perdidamente enamorado de {b} 😍',
  ] },
  { name: 'consolar', kind: 'carino', label: 'se consoló', emoji: '🫂', api: N, category: 'cuddle', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} consoló a {b}, todo va a estar bien 🫂',
    '{a} abrazó a {b} para que se le pasara el mal rato 💛',
    '{a} le dio consuelo a {b}, qué buen compa 🥹',
  ] },
  { name: 'proteger', kind: 'carino', label: 'se protegió', emoji: '🛡️', api: N, category: 'hug', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} protegió a {b} de todo mal 🛡️',
    '{a} se puso enfrente de {b} como su escudo 💪',
    '{a} cuida a {b} como si fuera su tesoro 🫶',
  ] },
  { name: 'felicitar', kind: 'carino', label: 'se felicitó', emoji: '🎉', api: N, category: 'clap', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} felicitó a {b} por su logro 🎉',
    '{a} le echó porras a {b}, ¡te la rifaste! 👏',
    '{a} celebró a {b} como se merece 🥳',
  ] },
  { name: 'aplauso', kind: 'carino', label: 'aplaudió', emoji: '👏', api: N, category: 'clap', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le dio un aplauso a {b} 👏',
    '{a} aplaudió por {b}, bravo 👏👏',
    '{a} ovacionó a {b} como en los premios 🏆',
  ] },
  { name: 'choque', kind: 'carino', label: 'chocó los cinco', emoji: '🖐️', api: N, category: 'highfive', fallbackApi: O, fallbackCategory: 'brofist', texts: [
    '{a} chocó los cinco con {b} 🖐️',
    '{a} le dio el chocalas a {b}, ¡eso! 🙌',
    '{a} y {b} chocaron palmas, equipazo 🔥',
  ] },
  { name: 'coquetear', kind: 'carino', label: 'coqueteó', emoji: '😏', api: N, category: 'blush', fallbackApi: O, fallbackCategory: 'blush', texts: [
    '{a} coqueteó con {b} 😏💕',
    '{a} le tiró el rollo a {b}, qué liso 😌',
    '{a} anda ligando con {b}, se nota luego luego 😏',
  ] },
  { name: 'jugar', kind: 'carino', label: 'se puso a jugar', emoji: '🎮', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} se puso a jugar con {b} 🎮',
    '{a} armó el juego con {b}, a ver quién gana 😄',
    '{a} jugó con {b} toda la tarde, qué diversión 🎲',
  ] },
  { name: 'cuidar', kind: 'carino', label: 'se cuidó', emoji: '🫶', api: N, category: 'pat', fallbackApi: O, fallbackCategory: 'pat', texts: [
    '{a} cuidó a {b} con mucho cariño 🫶',
    '{a} está al pendiente de {b}, qué buen compa 💛',
    '{a} cuida a {b} como a su hermanito 🥹',
  ] },
  { name: 'ayudar', kind: 'carino', label: 'ayudó', emoji: '🤲', api: N, category: 'handshake', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} ayudó a {b} sin pensarlo dos veces 🤲',
    '{a} le echó la mano a {b}, así se hace 💪',
    '{a} salvó el día ayudando a {b} 🦸',
  ] },
  { name: 'curar', kind: 'carino', label: 'se curó', emoji: '💊', api: N, category: 'pat', fallbackApi: O, fallbackCategory: 'pat', texts: [
    '{a} curó a {b}, ya quedó como nuevo 💊',
    '{a} le puso curita a {b}, no duele nada 🩹',
    '{a} cuidó a {b} hasta que se sintió mejor 🥰',
  ] },
  { name: 'animar', kind: 'carino', label: 'se animó', emoji: '💪', api: N, category: 'highfive', fallbackApi: O, fallbackCategory: 'brofist', texts: [
    '{a} animó a {b}, ¡tú puedes, wey! 💪',
    '{a} le levantó el ánimo a {b} con todo 🙌',
    '{a} le dio ánimos a {b}, no te rindas 🔥',
  ] },
  { name: 'motivar', kind: 'carino', label: 'se motivó', emoji: '🔥', api: N, category: 'thumbsup', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} motivó a {b} a darle con todo 🔥',
    '{a} le soltó el discurso motivacional a {b} 💪',
    '{a} inspiró a {b}, ahora sí a romperla 🚀',
  ] },
  { name: 'piquito', kind: 'carino', label: 'se dio un piquito', emoji: '💋', api: N, category: 'peck', fallbackApi: O, fallbackCategory: 'kiss', texts: [
    '{a} le dio un piquito a {b} 💋',
    '{a} le robó un besito en la mejilla a {b} 😘',
    '{a} le plantó un piquito tierno a {b} 🥰',
  ] },
  { name: 'cargar', kind: 'carino', label: 'se cargó', emoji: '💪', api: N, category: 'carry', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} cargó a {b} como si no pesara nada 💪',
    '{a} se echó a {b} al hombro, qué fuerte 😆',
    '{a} anda cargando a {b} por todo el grupo 😂',
  ] },
  { name: 'regazo', kind: 'carino', label: 'se acostó en el regazo', emoji: '😴', api: N, category: 'lappillow', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} se acostó en el regazo de {b} 😴💕',
    '{a} se quedó dormido en las piernas de {b}, qué agustito 🥰',
    '{a} usa de almohada el regazo de {b} 😌',
  ] },
  { name: 'cosquillas', kind: 'carino', label: 'se hizo cosquillas', emoji: '🤣', api: N, category: 'tickle', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le hizo cosquillas a {b} 🤣',
    '{a} no deja de hacerle cosquillas a {b}, ¡para! 😂',
    '{a} atacó a {b} con cosquillas, qué risa 😆',
  ] },
  { name: 'perdonar', kind: 'carino', label: 'perdonó', emoji: '🕊️', api: N, category: 'hug', fallbackApi: O, fallbackCategory: 'hug', texts: [
    '{a} perdonó a {b}, borrón y cuenta nueva 🕊️',
    '{a} le dio otra oportunidad a {b} 💛',
    '{a} ya no le guarda rencor a {b}, qué grande 🫶',
  ] },
  { name: 'prometer', kind: 'carino', label: 'prometió', emoji: '🤞', api: N, category: 'handshake', fallbackApi: O, fallbackCategory: 'handhold', texts: [
    '{a} le prometió a {b} que nunca lo dejará 🤞',
    '{a} hizo una promesa con {b}, palabra de honor 🤝',
    '{a} le juró a {b} que siempre estará ahí 💛',
  ] },
  { name: 'extrañar', kind: 'carino', label: 'extrañó', emoji: '🥺', api: N, category: 'cry', fallbackApi: O, fallbackCategory: 'cry', texts: [
    '{a} extraña un montón a {b} 🥺',
    '{a} anda extrañando a {b}, vuelve pronto 💔',
    '{a} le hace falta {b}, se siente el vacío 🥹',
  ] },
  { name: 'invitar', kind: 'carino', label: 'invitó', emoji: '🎉', api: N, category: 'wave', fallbackApi: O, fallbackCategory: 'wave', texts: [
    '{a} invitó a {b} a salir 🎉',
    '{a} le hizo la invitación a {b}, no puede decir que no 😄',
    '{a} invitó a {b} a algo chido, ¿acepta? 😏',
  ] },
  { name: 'agradecer', kind: 'carino', label: 'agradeció', emoji: '🙏', api: N, category: 'thumbsup', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le agradeció a {b} de corazón 🙏',
    '{a} le dio las gracias a {b}, eres un crack 💛',
    '{a} está bien agradecido con {b} 🫶',
  ] },
  { name: 'celebrar', kind: 'carino', label: 'celebró', emoji: '🥳', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} celebró con {b} a lo grande 🥳',
    '{a} armó la fiesta con {b}, ¡salud! 🎊',
    '{a} festejó con {b} como se debe 🎉',
  ] },

  /* ---------------- PIQUE (−2 de vínculo) ---------------- */
  { name: 'bonk', kind: 'pique', label: 'se dio un bonk', emoji: '🔨', api: N, category: 'bonk', fallbackApi: O, fallbackCategory: 'headbang', texts: [
    '{a} le dio un bonk a {b} 🔨',
    '{a} le pegó con el mazo a {b}, ¡bonk! 🤣',
    '{a} dejó tonto a {b} de un bonk 😵',
  ] },
  { name: 'pelear', kind: 'pique', label: 'se peleó', emoji: '🥊', api: N, category: 'punch', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} se peleó con {b} 🥊',
    '{a} le soltó un golpe a {b}, se armó 😤',
    '{a} y {b} se agarraron a golpes, ¡sepárenlos! 😱',
  ] },
  { name: 'patear', kind: 'pique', label: 'pateó', emoji: '🦵', api: N, category: 'kick', fallbackApi: O, fallbackCategory: 'kick', texts: [
    '{a} pateó a {b} 🦵',
    '{a} le dio una patada a {b}, ¡órale! 😤',
    '{a} mandó a volar a {b} de una patada 🤣',
  ] },
  { name: 'abofetear', kind: 'pique', label: 'abofeteó', emoji: '🖐️', api: N, category: 'slap', fallbackApi: O, fallbackCategory: 'slap', texts: [
    '{a} abofeteó a {b} 🖐️',
    '{a} le soltó una cachetada a {b}, ¡pum! 😱',
    '{a} le dejó la mejilla roja a {b} de un golpe 😤',
  ] },
  { name: 'pellizcar', kind: 'pique', label: 'pellizcó', emoji: '🤏', api: N, category: 'poke', fallbackApi: O, fallbackCategory: 'poke', texts: [
    '{a} pellizcó a {b} 🤏',
    '{a} le dio un pellizco a {b}, ¡ay! 😖',
    '{a} anda pellizcando a {b}, qué mañoso 😂',
  ] },
  { name: 'perseguir', kind: 'pique', label: 'persiguió', emoji: '🏃', api: N, category: 'run', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} persiguió a {b} por todo el grupo 🏃',
    '{a} anda correteando a {b}, ¡huye! 😂',
    '{a} no deja en paz a {b}, lo persigue a todos lados 😤',
  ] },
  { name: 'esconder', kind: 'pique', label: 'se escondió', emoji: '🙈', api: N, category: 'lurk', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} se escondió de {b} 🙈',
    '{a} se escondió detrás del sillón para que {b} no lo vea 😂',
    '{a} anda escondiéndose de {b}, qué miedo 😅',
  ] },
  { name: 'asustar', kind: 'pique', label: 'asustó', emoji: '😱', api: N, category: 'shocked', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} asustó a {b} 😱',
    '{a} le dio un susto a {b}, casi se infarta 😂',
    '{a} saltó de la nada y asustó a {b}, ¡bu! 👻',
  ] },
  { name: 'odiar', kind: 'pique', label: 'odió', emoji: '😠', api: N, category: 'angry', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} odia a {b} con toda su alma 😠',
    '{a} no soporta a {b}, ni lo vean 😤',
    '{a} le tiene tirria a {b}, qué coraje 😡',
  ] },
  { name: 'celos', kind: 'pique', label: 'se puso celoso', emoji: '😒', api: N, category: 'pout', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} se puso celoso de {b} 😒',
    '{a} anda con celos por {b}, se le nota 😏',
    '{a} se muere de celos por {b}, qué oso 😅',
  ] },
  { name: 'enojar', kind: 'pique', label: 'se enojó', emoji: '😡', api: N, category: 'angry', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} enojó a {b} 😡',
    '{a} hizo enojar a {b}, aguas que explota 😤',
    '{a} tiene a {b} bien enojado, ni lo miren 😠',
  ] },
  { name: 'burlar', kind: 'pique', label: 'se burló', emoji: '😝', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} se burló de {b} 😝',
    '{a} se ríe de {b} en su cara, qué gacho 😂',
    '{a} le hace burla a {b}, no se vale 😤',
  ] },
  { name: 'ignorar', kind: 'pique', label: 'ignoró', emoji: '🙄', api: N, category: 'nope', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} ignoró a {b} por completo 🙄',
    '{a} dejó en visto a {b}, qué feo 😅',
    '{a} hace como que {b} no existe, pobrecito 🥺',
  ] },
  { name: 'empujar', kind: 'pique', label: 'empujó', emoji: '💢', api: N, category: 'yeet', fallbackApi: O, fallbackCategory: 'woah', texts: [
    '{a} empujó a {b} 💢',
    '{a} aventó a {b}, ¡quítate! 😤',
    '{a} le dio un empujón a {b}, se pasó 😱',
  ] },
  { name: 'insultar', kind: 'pique', label: 'insultó', emoji: '🤬', api: N, category: 'baka', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} insultó a {b} 🤬',
    '{a} le dijo de todo a {b}, se pasó de lanza 😤',
    '{a} anda mentándole la madre a {b}, qué bárbaro 😱',
  ] },
  { name: 'callar', kind: 'pique', label: 'calló', emoji: '🤫', api: N, category: 'stare', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} calló a {b} 🤫',
    '{a} le dijo a {b} que se calle, ¡shhh! 😤',
    '{a} mandó a callar a {b}, ni modo 😅',
  ] },
  { name: 'huir', kind: 'pique', label: 'huyó', emoji: '💨', api: N, category: 'run', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} huyó de {b} 💨',
    '{a} salió corriendo de {b}, ni lo alcanzó 😂',
    '{a} se fue de {b} a toda prisa, qué miedo 😅',
  ] },
  { name: 'golpear', kind: 'pique', label: 'golpeó', emoji: '💥', api: N, category: 'punch', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} golpeó a {b} 💥',
    '{a} le pegó a {b}, ¡eso dolió! 😖',
    '{a} le dio sus buenos golpes a {b} 😤',
  ] },
  { name: 'fastidiar', kind: 'pique', label: 'fastidió', emoji: '😩', api: N, category: 'bleh', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} fastidió a {b} 😩',
    '{a} no deja de molestar a {b}, qué castroso 😤',
    '{a} tiene harto a {b}, ya párele 😅',
  ] },
  { name: 'molestar', kind: 'pique', label: 'molestó', emoji: '😜', api: N, category: 'teehee', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} molestó a {b} 😜',
    '{a} anda picando a {b}, qué travieso 😏',
    '{a} no para de molestar a {b}, ya déjalo 😂',
  ] },
  { name: 'amenazar', kind: 'pique', label: 'amenazó', emoji: '🔪', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} amenazó a {b} 🔪',
    '{a} le echó la amenaza a {b}, aguas 😱',
    '{a} anda amenazando a {b}, qué miedo 😤',
  ] },
  { name: 'trollear', kind: 'pique', label: 'trolleó', emoji: '🤡', api: N, category: 'baka', fallbackApi: O, fallbackCategory: 'mad', texts: [
    '{a} trolleó a {b} 🤡',
    '{a} le hizo la broma pesada a {b}, cayó redondito 😂',
    '{a} anda trolleando a {b}, qué mala onda 😅',
  ] },

  /* ---------------- NEUTRO (no mueve el vínculo) ---------------- */
  { name: 'saludar', kind: 'neutro', label: 'saludó', emoji: '👋', api: N, category: 'wave', fallbackApi: O, fallbackCategory: 'wave', texts: [
    '{a} saludó a {b} 👋',
    '{a} le echó la mano a {b} para saludar 😄',
    '{a} le dijo hola a {b}, qué educado 👋',
  ] },
  { name: 'llorar', kind: 'neutro', label: 'lloró', emoji: '😭', api: N, category: 'cry', fallbackApi: O, fallbackCategory: 'cry', texts: [
    '{a} lloró en el hombro de {b} 😭',
    '{a} se puso a llorar con {b}, qué triste 🥺',
    '{a} soltó el llanto frente a {b} 😢',
  ] },
  { name: 'dormir', kind: 'neutro', label: 'se fue a dormir', emoji: '😴', api: N, category: 'sleep', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} se fue a dormir con {b} 😴',
    '{a} se quedó dormido junto a {b} 💤',
    '{a} y {b} se echaron la siesta juntos 😪',
  ] },
  { name: 'comer', kind: 'neutro', label: 'comió', emoji: '🍽️', api: N, category: 'nom', fallbackApi: O, fallbackCategory: 'nom', texts: [
    '{a} comió con {b} 🍽️',
    '{a} se echó unos tacos con {b} 🌮',
    '{a} compartió su comida con {b}, qué buen compa 😋',
  ] },
  { name: 'beber', kind: 'neutro', label: 'bebió', emoji: '🥤', api: N, category: 'sip', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} brindó con {b} 🥤',
    '{a} se echó unas chelas con {b} 🍻',
    '{a} tomó algo con {b}, salud 🥂',
  ] },
  { name: 'vergüenza', kind: 'neutro', label: 'se puso rojo de vergüenza', emoji: '🫣', api: N, category: 'blush', fallbackApi: O, fallbackCategory: 'blush', texts: [
    '{a} se puso rojo de vergüenza frente a {b} 🫣',
    '{a} no puede ni mirar a {b} de la pena 😳',
    '{a} se sonrojó con {b}, qué tierno 🥰',
  ] },
  { name: 'sorprender', kind: 'neutro', label: 'se sorprendió', emoji: '😲', api: N, category: 'shocked', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} sorprendió a {b} 😲',
    '{a} dejó a {b} con la boca abierta, ¡qué sorpresa! 😮',
    '{a} le dio la sorpresa a {b}, no se lo esperaba 🎉',
  ] },
  { name: 'mirar', kind: 'neutro', label: 'miró', emoji: '👀', api: N, category: 'stare', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} miró fijamente a {b} 👀',
    '{a} no le quita la mirada de encima a {b} 😳',
    '{a} se quedó mirando a {b}, qué incómodo 😅',
  ] },
  { name: 'pensar', kind: 'neutro', label: 'se puso a pensar', emoji: '🤔', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} se puso a pensar en {b} 🤔',
    '{a} anda pensando en {b}, ¿qué planeará? 😏',
    '{a} reflexionó sobre {b}, profundo 🧠',
  ] },
  { name: 'esperar', kind: 'neutro', label: 'esperó', emoji: '⏳', api: N, category: 'bored', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} esperó a {b} pacientemente ⏳',
    '{a} lleva horas esperando a {b}, qué paciencia 😅',
    '{a} está esperando a {b}, no tarda 😌',
  ] },
  { name: 'aburrir', kind: 'neutro', label: 'se aburrió', emoji: '🥱', api: N, category: 'bored', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} se aburrió con {b} 🥱',
    '{a} bostezó frente a {b}, qué aburrido 😅',
    '{a} está que se duerme con {b}, qué flojera 😴',
  ] },
  { name: 'ganar', kind: 'neutro', label: 'ganó', emoji: '🏆', api: N, category: 'happy', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} le ganó a {b} 🏆',
    '{a} venció a {b}, ¡qué crack! 🔥',
    '{a} dejó atrás a {b}, no hay rival 😎',
  ] },
  { name: 'perder', kind: 'neutro', label: 'perdió', emoji: '😞', api: N, category: 'cry', fallbackApi: O, fallbackCategory: 'cry', texts: [
    '{a} perdió contra {b} 😞',
    '{a} no pudo con {b}, ni modo 🤷',
    '{a} se rindió ante {b}, qué triste 🥺',
  ] },
  { name: 'chambear', kind: 'neutro', label: 'se puso a chambear', emoji: '💼', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} se puso a chambear con {b} 💼',
    '{a} y {b} andan en chinga, a darle 💪',
    '{a} chambeó junto a {b}, equipazo 👷',
  ] },
  { name: 'estudiar', kind: 'neutro', label: 'se puso a estudiar', emoji: '📚', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} estudió con {b} 📚',
    '{a} y {b} se pusieron a estudiar, qué aplicados 🤓',
    '{a} le ayudó a estudiar a {b}, qué buen compa 📖',
  ] },
  { name: 'leer', kind: 'neutro', label: 'se puso a leer', emoji: '📖', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} le leyó un cuento a {b} 📖',
    '{a} leyó con {b}, qué intelectuales 🤓',
    '{a} le mostró un libro a {b}, a ver qué dice 📚',
  ] },
  { name: 'escribir', kind: 'neutro', label: 'se puso a escribir', emoji: '✍️', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} le escribió una cartita a {b} ✍️💕',
    '{a} escribió sobre {b}, poeta el wey 📝',
    '{a} le dejó un mensaje escrito a {b} 💌',
  ] },
  { name: 'cocinar', kind: 'neutro', label: 'se puso a cocinar', emoji: '👨‍🍳', api: N, category: 'feed', fallbackApi: O, fallbackCategory: 'nom', texts: [
    '{a} cocinó para {b} 👨‍🍳',
    '{a} le preparó algo rico a {b}, ¡provecho! 🍲',
    '{a} hizo de comer con {b}, qué sabroso 😋',
  ] },
  { name: 'despedir', kind: 'neutro', label: 'se despidió', emoji: '👋', api: N, category: 'wave', fallbackApi: O, fallbackCategory: 'wave', texts: [
    '{a} se despidió de {b} 👋',
    '{a} le dijo adiós a {b}, nos vemos 😢',
    '{a} se fue despidiendo de {b}, cuídate 👋',
  ] },
  { name: 'recibir', kind: 'neutro', label: 'recibió', emoji: '😄', api: N, category: 'smile', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} recibió a {b} con los brazos abiertos 😄',
    '{a} le dio la bienvenida a {b}, pásale 🎉',
    '{a} recibió a {b} como se merece 🙌',
  ] },
  { name: 'pedir', kind: 'neutro', label: 'pidió', emoji: '🙏', api: N, category: 'poke', fallbackApi: O, fallbackCategory: 'poke', texts: [
    '{a} le pidió un favor a {b} 🙏',
    '{a} le pidió algo a {b}, ¿le hará caso? 😅',
    '{a} anda pidiéndole cosas a {b}, qué pediche 😂',
  ] },
  { name: 'soñar', kind: 'neutro', label: 'soñó', emoji: '💭', api: N, category: 'sleep', fallbackApi: O, fallbackCategory: 'cuddle', texts: [
    '{a} soñó con {b} 💭',
    '{a} anda soñando despierto con {b} 😴',
    '{a} soñó toda la noche con {b}, qué bonito 🥰',
  ] },
  { name: 'despertar', kind: 'neutro', label: 'despertó', emoji: '⏰', api: N, category: 'yawn', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} despertó a {b} ⏰',
    '{a} le dio los buenos días a {b}, arriba 😄',
    '{a} despertó a {b} con un sustito 😂',
  ] },
  { name: 'correr', kind: 'neutro', label: 'salió a correr', emoji: '🏃', api: N, category: 'run', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} salió a correr con {b} 🏃',
    '{a} y {b} se echaron una carrerita, ¿quién ganó? 😄',
    '{a} corrió junto a {b}, qué condición 💪',
  ] },
  { name: 'saltar', kind: 'neutro', label: 'saltó', emoji: '🦘', api: N, category: 'spin', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} saltó sobre {b} 🦘',
    '{a} se le echó encima a {b} de un salto 😂',
    '{a} brincó con {b}, qué energía 🤸',
  ] },
  { name: 'escuchar', kind: 'neutro', label: 'escuchó', emoji: '👂', api: N, category: 'nod', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} escuchó a {b} con atención 👂',
    '{a} le puso oreja a {b}, cuéntame todo 😌',
    '{a} escucha a {b} sin juzgar, qué buen compa 💛',
  ] },
  { name: 'hablar', kind: 'neutro', label: 'habló', emoji: '🗣️', api: N, category: 'nod', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} habló con {b} 🗣️',
    '{a} se puso a platicar con {b}, buena charla 😄',
    '{a} le contó todo a {b}, qué chisme 👀',
  ] },
  { name: 'gritar', kind: 'neutro', label: 'gritó', emoji: '📢', api: N, category: 'shocked', fallbackApi: O, fallbackCategory: 'woah', texts: [
    '{a} le gritó a {b} 📢',
    '{a} pegó el grito con {b}, ¡se escucha hasta acá! 😂',
    '{a} gritó junto a {b}, qué escándalo 🙉',
  ] },
  { name: 'susurrar', kind: 'neutro', label: 'susurró', emoji: '🤫', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} le susurró algo a {b} 🤫',
    '{a} le dijo un secreto al oído a {b} 😏',
    '{a} susurró con {b}, ¿qué se traen? 👀',
  ] },
  { name: 'mentir', kind: 'neutro', label: 'mintió', emoji: '🤥', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} le mintió a {b} 🤥',
    '{a} le echó un cuento a {b}, ¿le creerá? 😅',
    '{a} anda inventando cosas sobre {b} 😂',
  ] },
  { name: 'espiar', kind: 'neutro', label: 'espió', emoji: '🕵️', api: N, category: 'lurk', fallbackApi: O, fallbackCategory: 'nervous', texts: [
    '{a} espió a {b} 🕵️',
    '{a} anda de mirón con {b}, qué creepy 😅',
    '{a} vigila a {b} desde lejos, sospechoso 👀',
  ] },
  { name: 'vigilar', kind: 'neutro', label: 'vigiló', emoji: '👁️', api: N, category: 'stare', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} vigila a {b} 👁️',
    '{a} no le quita el ojo a {b}, qué intenso 😳',
    '{a} anda cuidando a {b} desde lejos 👀',
  ] },
  { name: 'retar', kind: 'neutro', label: 'retó', emoji: '😤', api: N, category: 'smug', fallbackApi: O, fallbackCategory: 'smug', texts: [
    '{a} retó a {b} 😤',
    '{a} le echó el reto a {b}, ¿te atreves? 🔥',
    '{a} desafió a {b}, se va a poner bueno 😏',
  ] },
  { name: 'competir', kind: 'neutro', label: 'compitió', emoji: '🏁', api: N, category: 'run', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} compitió contra {b} 🏁',
    '{a} se midió con {b}, a ver quién es mejor 😤',
    '{a} y {b} andan compitiendo, qué nivel 🔥',
  ] },
  { name: 'entrenar', kind: 'neutro', label: 'entrenó', emoji: '🏋️', api: N, category: 'spin', fallbackApi: O, fallbackCategory: 'happy', texts: [
    '{a} entrenó con {b} 🏋️',
    '{a} se puso mamado con {b}, al gym 💪',
    '{a} y {b} andan entrenando, qué disciplina 🔥',
  ] },
  { name: 'meditar', kind: 'neutro', label: 'meditó', emoji: '🧘', api: N, category: 'think', fallbackApi: O, fallbackCategory: 'smile', texts: [
    '{a} meditó con {b} 🧘',
    '{a} se puso zen con {b}, paz interior 😌',
    '{a} y {b} andan en modo relax, ommm 🕉️',
  ] },
];

/** Textos genéricos para el gesto en solitario (sin mención ni respuesta). */
export const SELF_TEXTS: Record<InteractionKind, string[]> = {
  carino: [
    '{a} {label} solito, anda necesitado de cariño 🥺',
    '{a} {label} sin nadie, qué triste pero tierno 😌',
  ],
  pique: [
    '{a} {label} solito, qué sad 😂',
    '{a} {label} a sí mismo, ni modo 🤣',
  ],
  neutro: [
    '{a} {label} solito 😌',
    '{a} {label} sin compañía 😅',
  ],
};

export function getAction(name: string): InteractionAction | undefined {
  return ACTIONS.find((a) => a.name === name);
}
