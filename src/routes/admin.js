// ============================================================
//  Rotas administrativas — apenas perfil 'admin'
// ============================================================
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool } from '../server.js';
import { adminOnly } from '../middleware/auth.js';

const router = Router();
router.use(adminOnly); // Todas as rotas deste arquivo exigem admin

// ── USUÁRIOS ──────────────────────────────────────────────────
router.get('/usuarios', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT id, nome, email, perfil, ativo, ultimo_acesso, criado_em FROM usuarios ORDER BY nome'
  );
  res.json(rows);
});

router.post('/usuarios', async (req, res) => {
  const { nome, email, senha, perfil } = req.body;
  try {
    const hash = await bcrypt.hash(senha, 10);
    const { rows } = await pool.query(
      'INSERT INTO usuarios (nome, email, senha_hash, perfil) VALUES ($1,$2,$3,$4) RETURNING id, nome, email, perfil',
      [nome, email, hash, perfil || 'funcionario']
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    res.status(400).json({ erro: e.message });
  }
});

router.put('/usuarios/:id', async (req, res) => {
  const { nome, email, perfil, ativo, senha } = req.body;
  try {
    if (senha) {
      const hash = await bcrypt.hash(senha, 10);
      await pool.query(
        'UPDATE usuarios SET nome=$1, email=$2, perfil=$3, ativo=$4, senha_hash=$5 WHERE id=$6',
        [nome, email, perfil, ativo, hash, req.params.id]
      );
    } else {
      await pool.query(
        'UPDATE usuarios SET nome=$1, email=$2, perfil=$3, ativo=$4 WHERE id=$5',
        [nome, email, perfil, ativo, req.params.id]
      );
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ erro: e.message });
  }
});

router.delete('/usuarios/:id', async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ erro: 'Não pode excluir a si mesmo' });
  await pool.query('UPDATE usuarios SET ativo=false WHERE id=$1', [req.params.id]);
  res.json({ ok: true });
});

// ── REGRAS DO BOT ─────────────────────────────────────────────
router.get('/bot-regras', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM bot_regras ORDER BY categoria, ordem'
  );
  res.json(rows);
});

router.put('/bot-regras/:id', async (req, res) => {
  const { titulo, conteudo, ativo } = req.body;
  await pool.query(
    'UPDATE bot_regras SET titulo=$1, conteudo=$2, ativo=$3, atualizado_em=NOW(), atualizado_por=$4 WHERE id=$5',
    [titulo, conteudo, ativo, req.user.id, req.params.id]
  );
  res.json({ ok: true });
});

router.post('/bot-regras', async (req, res) => {
  const { chave, titulo, conteudo, categoria, descricao } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO bot_regras (chave, titulo, conteudo, categoria, descricao, atualizado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [chave, titulo, conteudo, categoria || 'geral', descricao, req.user.id]
  );
  res.status(201).json(rows[0]);
});

// ── CONFIGURAÇÕES ─────────────────────────────────────────────
router.get('/config', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM configuracoes ORDER BY chave');
  res.json(Object.fromEntries(rows.map(r => [r.chave, r.valor])));
});

router.put('/config', async (req, res) => {
  for (const [chave, valor] of Object.entries(req.body)) {
    await pool.query(
      'INSERT INTO configuracoes (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor=$2, atualizado_em=NOW()',
      [chave, valor]
    );
  }
  res.json({ ok: true });
});

export default router;
