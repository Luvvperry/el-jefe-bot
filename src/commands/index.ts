import { registerCommands } from './registry';
import { generalCommands } from './general';
import { iaCommands } from './ia';
import { stickerCommands } from './stickers';
import { juegosCommands } from './juegos';
import { socialCommands } from './social';
import { adminCommands } from './admin';
import { musicaCommands } from './musica';
import { descargasCommands } from './descargas';
import { edicionCommands } from './edicion';
import { utilidadesCommands } from './utilidades';
import { economiaCommands } from './economia';
import { tiendaCommands } from './tienda';
import { cartasCommands } from './cartas';
import { minijuegosCommands } from './minijuegos';
import { lote4Commands } from './lote4';
import { interaccionesCommands } from './interacciones';
import { lote6Commands } from './lote6';
import { lote7Commands } from './lote7';

export function registerAllCommands(): void {
  registerCommands(generalCommands);
  registerCommands(iaCommands);
  registerCommands(stickerCommands);
  registerCommands(juegosCommands);
  registerCommands(socialCommands);
  registerCommands(adminCommands);
  registerCommands(musicaCommands);
  registerCommands(descargasCommands);
  registerCommands(edicionCommands);
  registerCommands(utilidadesCommands);
  registerCommands(economiaCommands);
  registerCommands(tiendaCommands);
  registerCommands(cartasCommands);
  registerCommands(minijuegosCommands);
  registerCommands(lote4Commands);
  registerCommands(interaccionesCommands);
  registerCommands(lote6Commands);
  registerCommands(lote7Commands);
}

export { listCommands, getCommand, parseCommand, commandCount } from './registry';
export { messageText, downloadQuotedOrOwnMedia, quotedMessage, mentionsBot, isReplyToBot } from './helpers';
export { handleAiTrigger } from './ia';
export { handleHangmanGuess } from './juegos';
export { handleAuctionBid } from './cartas';
export { handleFreeTextGameAnswer } from './minijuegos';
