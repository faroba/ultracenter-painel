// ============================================================
//  routes/pacientes.js
// ============================================================
import { Router as R } from 'express';
import { pool } from '../server.js';

const pacientesRouter = R();

pacientesRouter.get('/', async (req, res) => {
  const { busca, page = 1, limit = 50 } = req.query;
  const offset = (page - 1) * limit;
  const params = [`%${busca || ''}%`];
  const { rows } = await pool.query(`
    SELECT p.*,
      (SELECT COUNT(*) FROM agendamentos WHERE paciente_id = p.id) AS total_consultas,
      (SELECT MAX(data_hora) FROM agendamentos WHERE paciente_id = p.id) AS ultima_consulta
    FROM pacientes p
    WHERE unaccent(lower(p.nome)) ILIKE unaccent(lower($1))
       OR p.telefone ILIKE $1
    ORDER BY p.nome
    LIMIT $2 OFFSET $3
  `, [params[0], limit, offset]);
  res.json(rows);
});

pacientesRouter.get('/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM pacientes WHERE id=$1', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Não encontrado' });
  res.json(rows[0]);
});

pacientesRouter.post('/', async (req, res) => {
  const { nome, telefone, email, data_nascimento, cpf, convenio, observacoes } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO pacientes (nome, telefone, email, data_nascimento, cpf, convenio, observacoes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [nome, telefone, email, data_nascimento, cpf, convenio, observacoes]
  );
  res.status(201).json(rows[0]);
});

pacientesRouter.put('/:id', async (req, res) => {
  const { nome, email, data_nascimento, cpf, convenio, observacoes, ativo } = req.body;
  const { rows } = await pool.query(
    'UPDATE pacientes SET nome=$1,email=$2,data_nascimento=$3,cpf=$4,convenio=$5,observacoes=$6,ativo=$7 WHERE id=$8 RETURNING *',
    [nome, email, data_nascimento, cpf, convenio, observacoes, ativo, req.params.id]
  );
  res.json(rows[0]);
});

export { pacientesRouter as default };

// ============================================================
//  routes/conversas.js
// ============================================================
import { Router as R2 } from 'express';
const conversasRouter = R2();

conversasRouter.get('/', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM vw_conversas_resumo LIMIT 100');
  res.json(rows);
});

conversasRouter.get('/:id/mensagens', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM mensagens WHERE conversa_id=$1 ORDER BY criado_em LIMIT 200',
    [req.params.id]
  );
  res.json(rows);
});

// Envia mensagem manual (secretária sobrescreve bot)
conversasRouter.post('/:id/mensagens', async (req, res) => {
  const { conteudo } = req.body;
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
  res.status(201).json(rows[0]);
});

// Marcar como resolvido / reativar bot
conversasRouter.patch('/:id/status', async (req, res) => {
  const { status } = req.body;
  const { rows } = await pool.query(
    'UPDATE conversas SET status=$1 WHERE id=$2 RETURNING *',
    [status, req.params.id]
  );
  res.json(rows[0]);
});

export { conversasRouter as default };

// ============================================================
//  routes/dashboard.js
// ============================================================
import { Router as R3 } from 'express';
const dashboardRouter = R3();

dashboardRouter.get('/', async (req, res) => {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const amanha = new Date(hoje.getTime() + 86400000);

  const [agHoje, msgs, lembretes, pacientes, porEspecialidade] = await Promise.all([
    pool.query(
      "SELECT COUNT(*) FROM agendamentos WHERE data_hora BETWEEN $1 AND $2 AND status != 'cancelado'",
      [hoje, amanha]
    ),
    pool.query(
      "SELECT COUNT(*) FROM mensagens WHERE criado_em > $1",
      [hoje]
    ),
    pool.query(
      "SELECT COUNT(*) FROM agendamentos WHERE (lembrete_24h_enviado=true OR lembrete_2h_enviado=true) AND data_hora > $1 - interval '7 days'",
      [hoje]
    ),
    pool.query("SELECT COUNT(*) FROM pacientes WHERE ativo=true"),
    pool.query(`
      SELECT e.nome, e.slug, COUNT(a.id) AS total
      FROM agendamentos a
      JOIN especialidades e ON e.id = a.especialidade_id
      WHERE a.data_hora BETWEEN $1 AND $2
      GROUP BY e.id, e.nome, e.slug
      ORDER BY total DESC
    `, [hoje, amanha]),
  ]);

  // Conversas por status
  const conversasStatus = await pool.query(`
    SELECT status, COUNT(*) FROM conversas GROUP BY status
  `);

  res.json({
    agendamentos_hoje: parseInt(agHoje.rows[0].count),
    mensagens_hoje: parseInt(msgs.rows[0].count),
    lembretes_semana: parseInt(lembretes.rows[0].count),
    pacientes_ativos: parseInt(pacientes.rows[0].count),
    por_especialidade: porEspecialidade.rows,
    conversas: Object.fromEntries(conversasStatus.rows.map(r => [r.status, parseInt(r.count)])),
  });
});

export { dashboardRouter as default };

// ============================================================
//  routes/auth.js
// ============================================================
import { Router as R4 } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
const authRouter = R4();

// Usuário hardcoded para simplicidade (em produção, use tabela users)
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'admin@ultracenter.com',
  senha: process.env.ADMIN_PASSWORD || 'Admin@2024',
  nome: 'Administrador Ultracenter',
};

authRouter.post('/login', async (req, res) => {
  const { email, senha } = req.body;
  if (email !== ADMIN.email || senha !== ADMIN.senha) {
    return res.status(401).json({ erro: 'Email ou senha incorretos' });
  }
  const token = jwt.sign(
    { email: ADMIN.email, nome: ADMIN.nome },
    process.env.JWT_SECRET || 'secret',
    { expiresIn: '8h' }
  );
  res.json({ token, nome: ADMIN.nome, email: ADMIN.email });
});

authRouter.get('/me', (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const user = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    res.json(user);
  } catch {
    res.status(401).json({ erro: 'Token inválido' });
  }
});

export { authRouter as default };
