# --- build ---
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The browser talks to the API through the same origin (nginx proxies /api), so no absolute URL is baked in.
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
# Clerk's publishable key is public by design; Vite bakes it into the bundle, so it is needed at build time.
ARG VITE_CLERK_PUBLISHABLE_KEY=""
ENV VITE_CLERK_PUBLISHABLE_KEY=${VITE_CLERK_PUBLISHABLE_KEY}
RUN test -n "$VITE_CLERK_PUBLISHABLE_KEY" || { echo 'CLERK_PUBLISHABLE_KEY is empty. Set it in "DataPilot AI/.env" and run: docker compose --env-file "DataPilot AI/.env" up --build'; exit 1; }
RUN npm run build

# --- serve ---
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
