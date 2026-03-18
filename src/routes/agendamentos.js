// ============================================================
//  routes/agendamentos.js
// ============================================================
import { Router } from 'express';
import { pool } from '../server.js';
import { broadcast } from '../server.js';

const router = Router();

// Lista agendamentos (com filtros de data)
router.get('/', async (req, res) => {
  const { data_inicio, data_fim, status, especialidade } = req.query;
  const params = [];
  const where = ['1=1'];

  if (data_inicio) { params.push(data_inicio); where.push(`a.data_hora >= $${params.length}`); }
  if (data_fim)    { params.push(data_fim);    where.push(`a.data_hora <= $${params.length}`); }
  if (status)      { params.push(status);      where.push(`a.status = $${params.length}`); }
  if (especialidade){ params.push(`%${especialidade}%`); where.push(`e.nome ILIKE $${params.length}`); }

  const { rows } = await pool.query(`
    SELECT a.*, p.nome AS paciente_nome, p.telefone AS paciente_telefone,
           m.nome AS medico_nome, e.nome AS especialidade_nome
    FROM agendamentos a
    JOIN pacientes p ON p.id = a.paciente_id
    JOIN medicos m ON m.id = a.medico_id
    JOIN especialidades e ON e.id = a.especialidade_id
    WHERE ${where.join(' AND ')}
    ORDER BY a.data_hora
  `, params);
  res.json(rows);
});

// Cria agendamento
router.post('/', async (req, res) => {
  const { paciente_id, medico_id, especialidade_id, data_hora, tipo, observacoes } = req.body;
  const { rows } = await pool.query(`
    INSERT INTO agendamentos (paciente_id, medico_id, especialidade_id, data_hora, tipo, observacoes, agendado_via)
    VALUES ($1,$2,$3,$4,$5,$6,'painel') RETURNING *
  `, [paciente_id, medico_id, especialidade_id, data_hora, tipo || 'consulta', observacoes]);
  broadcast('novo_agendamento', rows[0]);
  res.status(201).json(rows[0]);
});

// Atualiza status
router.patch('/:id/status', async (req, res) => {
  const { status } = req.body;
  const { rows } = await pool.query(
    'UPDATE agendamentos SET status=$1 WHERE id=$2 RETURNING *',
    [status, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ erro: 'Não encontrado' });
  broadcast('agendamento_atualizado', rows[0]);
  res.json(rows[0]);
});

// Agenda do dia / semana (para calendário)
router.get('/calendario', async (req, res) => {
  const { mes, ano } = req.query;
  const m = parseInt(mes) || new Date().getMonth() + 1;
  const a = parseInt(ano) || new Date().getFullYear();
  const inicio = new Date(a, m - 1, 1);
  const fim = new Date(a, m, 0, 23, 59, 59);

  const { rows } = await pool.query(`
    SELECT a.id, a.data_hora, a.status, a.tipo,
           p.nome AS paciente_nome,
           e.nome AS especialidade_nome,
           e.slug AS especialidade_slug
    FROM agendamentos a
    JOIN pacientes p ON p.id = a.paciente_id
    JOIN especialidades e ON e.id = a.especialidade_id
    WHERE a.data_hora BETWEEN $1 AND $2
      AND a.status != 'cancelado'
    ORDER BY a.data_hora
  `, [inicio, fim]);
  res.json(rows);
});

export default router;
