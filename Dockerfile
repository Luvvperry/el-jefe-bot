# EL JEFE — Bot de WhatsApp para grupos
FROM node:20-slim

# ffmpeg (stickers animados y audio30) + herramientas para compilar better-sqlite3
# ca-certificates es obligatorio: sin él, curl falla con error 77
# ("error setting certificate file") ao baixar o yt-dlp — foi o que
# quebrou o primeiro deploy no Render (dep-dcm4v556e07s73cn4o0g).
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    make \
    g++ \
    curl \
    ca-certificates \
    fontconfig \
  && rm -rf /var/lib/apt/lists/*

# Fuente del bot (Montserrat, open-source, en assets/fonts/): sin ella los
# textos SVG del sharp caen a DejaVu. Se instala en el sistema y se
# regenera la caché de fuentes.
COPY assets/fonts/ /usr/share/fonts/truetype/montserrat/
RUN fc-cache -f >/dev/null 2>&1 || true

# yt-dlp en el PATH (el bot usa ./bin/yt-dlp si existe, si no, el del PATH).
# Versión fijada igual a la instalada localmente (2026.12.12).
RUN curl -L https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp \
    -o /usr/local/bin/yt-dlp && chmod +x /usr/local/bin/yt-dlp

WORKDIR /app

# Dependencias primero (caché de capas)
COPY package.json package-lock.json ./
RUN npm ci

# Código y build
COPY . .
RUN npm run build && npm prune --omit=dev

# Sesión de WhatsApp, base de datos y logs persistentes
VOLUME ["/app/auth", "/app/data", "/app/logs"]
EXPOSE 3000

CMD ["node", "dist/src/index.js"]
