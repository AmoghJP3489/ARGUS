# syntax=docker/dockerfile:1

FROM node:22-alpine

WORKDIR /app

# Install dependencies first for better layer caching
COPY package.json package-lock.json ./
RUN npm ci

# Copy frontend source
COPY . .

EXPOSE 5173

# Bind to 0.0.0.0 so Vite is reachable from outside the container
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "5173"]
