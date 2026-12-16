FROM node:24-slim AS b
WORKDIR /a
COPY package*.json ./
RUN npm ci
COPY . .
RUN STANDALONE=1 npm run build
FROM node:24-slim
WORKDIR /a
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 AUTO_MIGRATE=1 INTERNAL_CRON=1
COPY --from=b /a/.next/standalone ./
COPY --from=b /a/.next/static ./.next/static
COPY --from=b /a/public ./public
COPY --from=b /a/db ./db
USER node
EXPOSE 3000
HEALTHCHECK CMD node -e "fetch('http://localhost:3000/api/saglik').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server.js"]
