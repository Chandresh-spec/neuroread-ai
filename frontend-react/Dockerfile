FROM node:20-alpine AS build

WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
ARG VITE_ASSET_CDN_URL=""
ENV VITE_ASSET_CDN_URL=$VITE_ASSET_CDN_URL
ARG VITE_ADMIN_PORTAL_PATH=""
ENV VITE_ADMIN_PORTAL_PATH=$VITE_ADMIN_PORTAL_PATH
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
