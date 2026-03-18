// ============================================================
//  Médicos, especialidades e horários (admin + funcionário)
// ============================================================
import { Router } from 'express';
import { pool } from '../server.js';

const router = Router();

// ── ESPECIALIDADES ────────────────────────────────────────────
router.get('/especialidades', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM especialidades ORDER BY ordem, nome'
  );
  res.json(rows);
});

router.post('/especialidades', async (req, res) => {
  const { nome, slug, descricao, cor } = req.body;
  const s = slug || nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,'-');
  const { rows } = await pool.query(
    'INSERT INTO especialidades (nome, slug, descricao, cor) VALUES ($1,$2,$3,$4) RETURNING *',
    [nome, s, descricao, cor || '#1D9E75']
  );
  res.status(201).json(rows[0]);
});

router.put('/especialidades/:id', async (req, res) => {
  const { nome, descricao, cor, ativo, ordem } = req.body;
  await pool.query(
    'UPDATE especialidades SET nome=$1, descricao=$2, cor=$3, ativo=$4, ordem=$5 WHERE id=$6',
    [nome, descricao, cor, ativo, ordem, req.params.id]
  );
  res.json({ ok: true });
});

// ── MÉDICOS ───────────────────────────────────────────────────
router.get('/medicos', async (req, res) => {
  const { rows } = await pool.query(`
    SELECT m.*, e.nome AS especialidade_nome, e.cor AS especialidade_cor
    FROM medicos m
    LEFT JOIN especialidades e ON e.id = m.especialidade_id
    WHERE m.ativo = true
    ORDER BY e.nome, m.nome
  `);
  res.json(rows);
});

router.post('/medicos', async (req, res) => {
  const { nome, crm, especialidade_id, valor_consulta, duracao_consulta_min, bio, telefone, email } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO medicos (nome, crm, especialidade_id, valor_consulta, duracao_consulta_min, bio, telefone, email)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [nome, crm, especialidade_id, valor_consulta || 0, duracao_consulta_min || 30, bio, telefone, email]
  );
  res.status(201).json(rows[0]);
});

router.put('/medicos/:id', async (req, res) => {
  const { nome, crm, especialidade_id, valor_consulta, duracao_consulta_min, bio, telefone, email, ativo } = req.body;
  await pool.query(
    `UPDATE medicos SET nome=$1, crm=$2, especialidade_id=$3, valor_consulta=$4,
     duracao_consulta_min=$5, bio=$6, telefone=$7, email=$8, ativo=$9 WHERE id=$10`,
    [nome, crm, especialidade_id, valor_consulta, duracao_consulta_min, bio, telefone, email, ativo, req.params.id]
  );
  res.json({ ok: true });
});

router.delete('/medicos/:id', async (req, res) => {
  await pool.query('UPDATE medicos SET ativo=false WHERE id=$1', [req.params.id]);
  res.json({ ok: true });
});

// ── HORÁRIOS ──────────────────────────────────────────────────
router.get('/medicos/:id/horarios', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM horarios_medico WHERE medico_id=$1 AND ativo=true ORDER BY dia_semana, hora_inicio',
    [req.params.id]
  );
  res.json(rows);
});

router.post('/medicos/:id/horarios', async (req, res) => {
  const { dia_semana, hora_inicio, hora_fim, intervalo_min } = req.body;
  try {
    const { rows } = await pool.query(
      `INSERT INTO horarios_medico (medico_id, dia_semana, hora_inicio, hora_fim, intervalo_min)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [req.params.id, dia_semana, hora_inicio, hora_fim, intervalo_min || 30]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    res.status(400).json({ erro: e.message });
  }
});

router.put('/medicos/:id/horarios/:hid', async (req, res) => {
  const { hora_inicio, hora_fim, intervalo_min, ativo } = req.body;
  await pool.query(
    'UPDATE horarios_medico SET hora_inicio=$1, hora_fim=$2, intervalo_min=$3, ativo=$4 WHERE id=$5 AND medico_id=$6',
    [hora_inicio, hora_fim, intervalo_min, ativo, req.params.hid, req.params.id]
  );
  res.json({ ok: true });
});

router.delete('/medicos/:id/horarios/:hid', async (req, res) => {
  await pool.query(
    'UPDATE horarios_medico SET ativo=false WHERE id=$1 AND medico_id=$2',
    [req.params.hid, req.params.id]
  );
  res.json({ ok: true });
});

// ── SLOTS DISPONÍVEIS (para o painel verificar) ───────────────
router.get('/medicos/:id/slots', async (req, res) => {
  const { data } = req.query;
  if (!data) return res.status(400).json({ erro: 'data obrigatória' });
  const { rows } = await pool.query(
    'SELECT slot_hora::text FROM fn_slots_disponiveis($1, $2::date)',
    [req.params.id, data]
  );
  res.json(rows.map(r => r.slot_hora.slice(0,5)));
});

export default router;
