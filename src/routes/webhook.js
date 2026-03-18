import { Router } from 'express';
import { processarMensagem } from '../services/agente.js';
import { broadcast } from '../server.js';

const router = Router();

// ─── Webhook WAHA — recebe mensagens do WhatsApp ─────────────
router.post('/waha', async (req, res) => {
  res.sendStatus(200); // responde rápido para o WAHA não retentar

  try {
    const body = req.body;
    const event = body.event;

    // ── Mensagem recebida ─────────────────────────────────────
    if (event === 'message') {
      const payload = body.payload;

      // Ignora mensagens enviadas por nós mesmos
      if (payload?.fromMe) return;
      // Ignora grupos
      if (payload?.from?.endsWith('@g.us')) return;
      // Ignora status broadcast
      if (payload?.from === 'status@broadcast') return;

      const telefone = payload.from.replace('@c.us', '');
      const texto = payload?.body || payload?.caption || '[mensagem não suportada]';

      if (!texto || texto === '[mensagem não suportada]') return;

      await processarMensagem(telefone, texto, {
        messageId: payload?.id,
        pushName: payload?.notifyName || payload?._data?.notifyName,
      });
    }

    // ── Atualização de status da sessão ──────────────────────
    if (event === 'session.status') {
      const status = body.payload?.status;
      broadcast('conexao_status', { state: status });
      console.log(`[WAHA] Sessão: ${status}`);
    }

  } catch (err) {
    console.error('[WEBHOOK WAHA] Erro:', err.message);
  }
});

// ─── Rota legada Evolution (mantida por compatibilidade) ─────
router.post('/evolution', async (req, res) => {
  res.sendStatus(200);
});

// ─── Status da conexão WhatsApp ───────────────────────────────
router.get('/status', async (req, res) => {
  try {
    const { statusConexao } = await import('../services/evolution.js');
    const status = await statusConexao();
    res.json(status);
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

// ─── QR Code ─────────────────────────────────────────────────
router.get('/qr', async (req, res) => {
  try {
    const { buscarQRCode } = await import('../services/evolution.js');
    const data = await buscarQRCode();
    res.json(data);
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

export default router;
