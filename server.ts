import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createProductionDependencies, createServerApp } from './server/app.ts';
import { getFirebaseServerStatus } from './server/firebaseAdmin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const deps = createProductionDependencies();
  const app = createServerApp({ deps });

  const fbStatus = getFirebaseServerStatus();
  if (fbStatus.configured) {
    try {
      const seeded = await deps.repo.ensureReferenceDataSeeded();
      if (seeded) {
        console.log('[startup] Seeded initial Wang Group reference data in Firestore.');
      }
    } catch (err: unknown) {
      console.error(
        '[startup] Warning: unable to check/seed Firestore reference data on startup:',
        (err as Error)?.message || err,
      );
    }
  } else {
    console.warn(`[startup] ${fbStatus.error}`);
  }

  if (isProduction) {
    const distPath = path.resolve(__dirname, 'dist');
    app.get('/manifest.webmanifest', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.sendFile(path.join(distPath, 'manifest.webmanifest'));
    });
    app.get('/sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'sw.js'));
    });
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const publicPath = path.resolve(__dirname, 'public');
    app.get('/manifest.webmanifest', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.sendFile(path.join(publicPath, 'manifest.webmanifest'));
    });
    app.get('/sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(publicPath, 'sw.js'));
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Wang Group Staff Claims Portal listening on http://localhost:${PORT}`);
  });
}

startServer();
