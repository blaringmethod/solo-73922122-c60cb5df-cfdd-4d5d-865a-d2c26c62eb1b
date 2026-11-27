# 构建阶段：安装依赖并产出静态文件（与本地 `npm ci && npm run build` 完全一致）
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
RUN npm run build

# 运行阶段：nginx 托管静态产物
FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
