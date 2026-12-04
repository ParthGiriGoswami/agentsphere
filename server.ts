import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { AgentSphereStore } from './server/store.ts';
import { createApiApp } from './server/routes.ts';

async function startServer(): Promise<void> {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const apiOnly = process.env.API_ONLY === 'true';
  const isProd = process.env.NODE_ENV === 'production';

  const store = new AgentSphereStore();
  const app = createApiApp(store);

  if (!apiOnly) {
    if (!isProd) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(distDir)) {
        app.use(express.static(distDir, { index: false }));
        app.get('*', (_req, res) => {
          if (fs.existsSync(indexHtml)) {
            res.sendFile(indexHtml);
          } else {
            res.status(404).json({ error: { code: 'BUILD_MISSING', message: 'Frontend build not found.' } });
          }
        });
      }
    }
  }

  const server = app.listen(port, host, () => {
    console.log(
      JSON.stringify({
        level: 'info',
        event: 'server.started',
        service: 'agentsphere',
        mode: apiOnly ? 'api-only' : isProd ? 'production' : 'development',
        url: `http://${host}:${port}`,
        ts: new Date().toISOString(),
      }),
    );
  });

  // Graceful shutdown handling for Docker / SIGTERM / SIGINT
  const shutdown = (signal: string) => {
    console.log(
      JSON.stringify({
        level: 'info',
        event: 'server.shutdown',
        signal,
        ts: new Date().toISOString(),
      }),
    );
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void startServer();
