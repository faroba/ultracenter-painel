import axios from 'axios';

// ─── WAHA API — WhatsApp HTTP API (versão gratuita) ──────────
// Sessão fixa 'default' (versão Core gratuita suporta apenas 1 sessão)
const WAHA_URL = process.env.WAHA_URL || 'http://waha:3000';
const WAHA_KEY = process.env.WAHA_API_KEY || '';
const SESSION  = 'default';

const waha = axios.create({
  baseURL: WAHA_URL,
  headers: {
    'X-Api-Key': WAHA_KEY,
    'Content-Type': 'application/json',
  },
  timeout: 15000,
});

// ─── Formata telefone para padrão WAHA ───────────────────────
// Entrada: "33984642279" ou "5533984642279"
// Saída:   "5533984642279@c.us"
export function formatarTelefone(telefone) {
  const digits = telefone.replace(/\D/g, '');
  const numero = digits.startsWith('55') ? digits : `55${digits}`;
  return `${numero}@c.us`;
}

// ─── Envia mensagem de texto ──────────────────────────────────
export async function enviarMensagemWhatsApp(telefone, texto) {
  const chatId = formatarTelefone(telefone);
  try {
    const res = await waha.post('/api/sendText', {
      session: SESSION,
      chatId,
      text: texto,
    });
    return res.data;
  } catch (err) {
    console.error('[WAHA] Erro ao enviar:', err.response?.data || err.message);
    throw err;
  }
}

// ─── Status da conexão ────────────────────────────────────────
export async function statusConexao() {
  try {
    const res = await waha.get(`/api/sessions/${SESSION}`);
    const status = res.data?.status;
    return {
      conectado: status === 'WORKING',
      status,
      numero: res.data?.me?.id?.replace('@c.us', '') || '',
    };
  } catch (err) {
    return { conectado: false, status: 'ERROR', erro: err.message };
  }
}

// ─── Busca QR Code ────────────────────────────────────────────
export async function buscarQRCode() {
  try {
    const res = await waha.get(`/api/${SESSION}/auth/qr`);
    return {
      status: 'qr_code',
      qrcode: res.data?.value,
      mimetype: res.data?.mimetype,
    };
  } catch (err) {
    return { status: 'error', message: err.message };
  }
}

// ─── Inicia sessão ────────────────────────────────────────────
export async function iniciarSessao() {
  try {
    const res = await waha.post(`/api/sessions/${SESSION}/start`);
    return res.data;
  } catch (err) {
    return { erro: err.message };
  }
}
