import { Router } from 'express';
import { pool } from '../server.js';

const router = Router();

router.get('/', async (req, res) => {
  const { busca = '', page = 1, limit = 50 } = req.query;
  const offset = (page - 1) * limit;
  try {
    const { rows } = await pool.query(`
      SELECT p.*,
        (SELECT COUNT(*) FROM agendamentos WHERE paciente_id = p.id) AS total_consultas,
        (SELECT MAX(data_hora) FROM agendamentos WHERE paciente_id = p.id) AS ultima_consulta
      FROM pacientes p
      WHERE unaccent(lower(p.nome)) ILIKE unaccent(lower($1))
         OR p.telefone ILIKE $1
      ORDER BY p.nome
      LIMIT $2 OFFSET $3
    `, [`%${busca}%`, limit, offset]);
    res.json(rows);
  } catch(e) { res.status(500).json({ erro: e.message }); }
});

router.get('/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM pacientes WHERE id=$1', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Não encontrado' });
  res.json(rows[0]);
});

router.post('/', async (req, res) => {
  const { nome, telefone, email, data_nascimento, cpf, convenio, observacoes } = req.body;
  try {
    const { rows } = await pool.query(
      'INSERT INTO pacientes (nome, telefone, email, data_nascimento, cpf, convenio, observacoes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [nome, telefone, email, data_nascimento, cpf, convenio, observacoes]
    );
    res.status(201).json(rows[0]);
  } catch(e) { res.status(400).json({ erro: e.message }); }
});

router.put('/:id', async (req, res) => {
  const { nome, email, data_nascimento, cpf, convenio, observacoes, ativo } = req.body;
  const { rows } = await pool.query(
    'UPDATE pacientes SET nome=$1, email=$2, data_nascimento=$3, cpf=$4, convenio=$5, observacoes=$6, ativo=$7 WHERE id=$8 RETURNING *',
    [nome, email, data_nascimento, cpf, convenio, observacoes, ativo, req.params.id]
  );
  res.json(rows[0]);
});

export default router;
