import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './server/app';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = createApp();

  // Secure ZIP download route for the sanitized project archive if generated
  app.get('/api/download-zip', (_req, res) => {
    const zipPath = path.resolve(__dirname, 'ShifaCare_AI_Clinic_Booking_Assistant.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'Project ZIP archive has not been generated yet.' });
      return;
    }
    res.download(zipPath, 'ShifaCare_AI_Clinic_Booking_Assistant.zip');
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ShifaCare server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ShifaCare server:', err);
  process.exit(1);
});
