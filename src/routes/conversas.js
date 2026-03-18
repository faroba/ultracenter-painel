import { Router } from 'express';
import { pool } from '../server.js';
import { broadcast } from '../server.js';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM vw_conversas_resumo LIMIT 100');
    res.json(rows);
  } catch(e) { res.status(500).json({ erro: e.message }); }
});

router.get('/:id/mensagens', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM mensagens WHERE conversa_id=$1 ORDER BY criado_em LIMIT 200',
    [req.params.id]
  );
  res.json(rows);
});

// Envia mensagem manual (secretária sobrescreve o bot)
router.post('/:id/mensagens', async (req, res) => {
  const { conteudo } = req.body;
  try {
    const { rows: [conversa] } = await pool.query(
      'SELECT telefone FROM conversas WHERE id=$1', [req.params.id]
    );
    if (!conversa) return res.status(404).json({ erro: 'Conversa não encontrada' });

    const { enviarMensagemWhatsApp } = await import('../services/evolution.js');
    await enviarMensagemWhatsApp(conversa.telefone, conteudo);

    const { rows } = await pool.query(
      'INSERT INTO mensagens (conversa_id, direcao, conteudo, enviado_por) VALUES ($1,$2,$3,$4) RETURNING *',
      [req.params.id, 'saida', conteudo, 'humano']
    );

    broadcast('nova_mensagem', {
      conversa_id: req.params.id,
      telefone: conversa.telefone,
      texto: conteudo,
      direcao: 'saida',
      enviado_por: 'humano',
    });

    res.status(201).json(rows[0]);
  } catch(e) { res.status(500).json({ erro: e.message }); }
});

// Atualiza status da conversa (resolvido, ativo, aguardando_humano)
router.patch('/:id/status', async (req, res) => {
  const { status } = req.body;
  try {
    const { rows } = await pool.query(
      'UPDATE conversas SET status=$1 WHERE id=$2 RETURNING *',
      [status, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ erro: 'Não encontrado' });
    broadcast('conversa_status', { id: req.params.id, status });
    res.json(rows[0]);
  } catch(e) { res.status(500).json({ erro: e.message }); }
});

export default router;
