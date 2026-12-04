# CMDI Pro — image du serveur (serveur local de la clinique ou hébergement).
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates postgresql-client && apt-get clean
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci
COPY . .
RUN npx prisma generate && npx next build
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
# Au démarrage : migrations contrôlées → données de base → premier administrateur (si aucun) → serveur
CMD ["./scripts/docker-start.sh"]
