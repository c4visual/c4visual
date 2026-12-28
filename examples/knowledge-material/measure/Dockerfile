# The trial container of run-readers.mjs: Node and the two readers it compares, for the processor it is built on.
# For measuring only: nothing of it is shipped, and no package of this repository depends on these readers.
FROM node:24-trixie-slim
WORKDIR /app
RUN npm install --ignore-scripts --no-audit --no-fund --save-exact unpdf@3.1.0 @llamaindex/liteparse@2.26.0
USER node
