FROM node:24.23.0-bookworm-slim
RUN npm install --global pnpm@10.34.5
WORKDIR /workspace
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm --filter @paygate/web... install --frozen-lockfile
COPY --chown=node:node packages/shared packages/shared
COPY --chown=node:node apps/web apps/web
RUN chown node:node /workspace/apps/web
ENV NEXT_TELEMETRY_DISABLED=1
USER node
RUN pnpm --filter @paygate/web build
EXPOSE 3000
CMD ["pnpm", "--filter", "@paygate/web", "start", "--hostname", "0.0.0.0"]
