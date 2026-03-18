import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import pg from 'pg';
import cron from 'node-cron';

import agendamentosRouter from './routes/agendamentos.js';
import pacientesRouter    from './routes/pacientes.js';
import conversasRouter    from './routes/conversas.js';
import webhookRouter      from './routes/webhook.js';
import authRouter         from './routes/auth.js';
import dashboardRouter    from './routes/dashboard.js';
import adminRouter        from './routes/admin.js';
import medicosRouter      from './routes/medicos.js';
import { authMiddleware } from './middleware/auth.js';
import { enviarLembretes } from './services/lembretes.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── Banco de dados ───────────────────────────────────────────
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ||
    'postgresql://ultracenter:ultrapass123@localhost:5432/ultracenter',
  max: 20,
  idleTimeoutMillis: 30000,
});
pool.on('error', (err) => console.error('PostgreSQL erro:', err));

// ─── App + HTTP ───────────────────────────────────────────────
const app = express();
const httpServer = createServer(app);

// ─── WebSocket ────────────────────────────────────────────────
export const wss = new WebSocketServer({ server: httpServer });
const clients = new Set();
wss.on('connection', (ws) => {
  clients.add(ws);
  ws.on('close', () => clients.delete(ws));
});
export function broadcast(tipo, dados) {
  const payload = JSON.stringify({ tipo, dados, ts: Date.now() });
  clients.forEach(ws => { if (ws.readyState === 1) ws.send(payload); });
}

// ─── Middlewares ──────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(join(__dirname, '../public')));

// ─── Rotas públicas ───────────────────────────────────────────
app.use('/api/auth',    authRouter);
app.use('/webhook',     webhookRouter);

// ─── Rotas protegidas ─────────────────────────────────────────
app.use('/api/dashboard',    authMiddleware, dashboardRouter);
app.use('/api/agendamentos', authMiddleware, agendamentosRouter);
app.use('/api/pacientes',    authMiddleware, pacientesRouter);
app.use('/api/conversas',    authMiddleware, conversasRouter);
app.use('/api/medicos',      authMiddleware, medicosRouter);
app.use('/api/especialidades', authMiddleware, medicosRouter);

// Rotas admin (perfil admin apenas)
app.use('/api/admin', authMiddleware, adminRouter);

// WhatsApp status e QR (protegidas)
app.get('/api/whatsapp/status', authMiddleware, async (req, res) => {
  const { statusConexao } = await import('./services/evolution.js');
  res.json(await statusConexao());
});
app.get('/api/whatsapp/qr', authMiddleware, async (req, res) => {
  const { buscarQRCode } = await import('./services/evolution.js');
  res.json(await buscarQRCode());
});

// ─── Lembretes internos (chamado pelo n8n ou cron) ────────────
app.post('/api/lembretes/disparar', async (req, res) => {
  const { tipo } = req.body;
  if (!['24h','2h'].includes(tipo)) return res.status(400).json({ erro: 'tipo inválido' });
  const total = await enviarLembretes(tipo).catch(e => { console.error(e); return 0; });
  res.json({ ok: true, enviados: total });
});

// ─── SPA fallback ─────────────────────────────────────────────
app.get('*', (req, res) => {
  if (!req.path.startsWith('/api') && !req.path.startsWith('/webhook')) {
    res.sendFile(join(__dirname, '../public/index.html'));
  }
});

// ─── Cron Jobs ────────────────────────────────────────────────
cron.schedule('0 18 * * *', () => enviarLembretes('24h').catch(console.error),
  { timezone: 'America/Sao_Paulo' });
cron.schedule('0 * * * *', () => enviarLembretes('2h').catch(console.error),
  { timezone: 'America/Sao_Paulo' });

// ─── Start ────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`\n🏥 Ultracenter Painel rodando na porta ${PORT}`);
  console.log(`   Painel: http://localhost:${PORT}`);
  console.log(`   API:    http://localhost:${PORT}/api`);
  console.log(`   WS:     ws://localhost:${PORT}\n`);
});

export default app;
