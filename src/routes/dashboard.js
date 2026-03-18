import { Router } from 'express';
import { pool } from '../server.js';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    const amanha = new Date(hoje.getTime() + 86400000);
    const seteDias = new Date(hoje.getTime() - 7 * 86400000);

    const [agHoje, msgs, lembretes, pacientes, porEspecialidade, conversasStatus] = await Promise.all([
      pool.query(
        "SELECT COUNT(*) FROM agendamentos WHERE data_hora BETWEEN $1 AND $2 AND status != 'cancelado'",
        [hoje, amanha]
      ),
      pool.query("SELECT COUNT(*) FROM mensagens WHERE criado_em > $1", [hoje]),
      pool.query(
        "SELECT COUNT(*) FROM agendamentos WHERE (lembrete_24h_enviado=true OR lembrete_2h_enviado=true) AND data_hora > $1",
        [seteDias]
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
      pool.query("SELECT status, COUNT(*) FROM conversas GROUP BY status"),
    ]);

    res.json({
      agendamentos_hoje: parseInt(agHoje.rows[0].count),
      mensagens_hoje: parseInt(msgs.rows[0].count),
      lembretes_semana: parseInt(lembretes.rows[0].count),
      pacientes_ativos: parseInt(pacientes.rows[0].count),
      por_especialidade: porEspecialidade.rows,
      conversas: Object.fromEntries(conversasStatus.rows.map(r => [r.status, parseInt(r.count)])),
    });
  } catch(e) { res.status(500).json({ erro: e.message }); }
});

export default router;
