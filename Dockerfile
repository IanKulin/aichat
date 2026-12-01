FROM node:24-alpine

WORKDIR /app

# Copy package management files
COPY package.json package-lock.json ./

# Install dependencies
# --ignore-scripts: better-sqlite3 ships prebuilt binaries; npm would otherwise
# try to compile it with node-gyp, which needs python/make/g++ (absent on alpine)
RUN npm ci --ignore-scripts

# Copy application source code
COPY server.ts ./
COPY tsconfig.json ./
COPY lib/ ./lib/
COPY controllers/ ./controllers/
COPY middleware/ ./middleware/
COPY repositories/ ./repositories/
COPY services/ ./services/
COPY types/ ./types/

# Copy public assets and data
COPY public/ ./public/
COPY data/ ./data/

# Expose the port the app runs on
EXPOSE 3000

# Set the command to start the server
CMD ["npm", "start"]
