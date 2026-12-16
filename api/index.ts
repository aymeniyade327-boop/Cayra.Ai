import type { Express, Request, Response } from 'express';
import { createApiApp } from './_apiApp.js';

let cachedApp: Express | null = null;

function getApp(): Express {
  if (!cachedApp) {
    cachedApp = createApiApp();
  }
  return cachedApp;
}

export default function handler(req: Request, res: Response) {
  try {
    const app = getApp();
    return app(req, res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Cayra Vercel Handler Error]', msg.slice(0, 160));
    if (!res.headersSent) {
      res.status(500).json({
        error: 'Unable to process API request on the server right now. Please try again.',
      });
    }
  }
}
