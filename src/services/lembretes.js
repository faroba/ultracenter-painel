import { pool } from '../server.js';
import { enviarMensagemWhatsApp } from './evolution.js';
import { broadcast } from '../server.js';

// ─── Monta texto do lembrete ─────────────────────────────────
function montarTextoLembrete(agendamento, tipo) {
  const data = new Date(agendamento.data_hora);
  const dataStr = data.toLocaleDateString('pt-BR', {
    weekday: 'long', day: '2-digit', month: 'long',
    timeZone: 'America/Sao_Paulo',
  });
  const horaStr = data.toLocaleTimeString('pt-BR', {
    hour: '2-digit', minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });

  const base = tipo === '24h'
    ? `Olá, ${agendamento.paciente_nome}! 👋\n\nLembrete: você tem *${agendamento.especialidade_nome}* amanhã, *${dataStr}* às *${horaStr}* com ${agendamento.medico_nome}.\n`
    : `Olá, ${agendamento.paciente_nome}! ⏰\n\nDaqui a 2 horas é sua consulta de *${agendamento.especialidade_nome}* às *${horaStr}* com ${agendamento.medico_nome}.\n`;

  const preparo = agendamento.preparo_exame
    ? `\n📋 *Lembrete de preparo:*\n${agendamento.preparo_exame}\n`
    : '';

  const rodape = '\nQualquer dúvida, responda essa mensagem. Até logo! 🏥';

  return base + preparo + rodape;
}

// ─── Envia lembretes ─────────────────────────────────────────
export async function enviarLembretes(tipo) {
  const campo = tipo === '24h' ? 'lembrete_24h_enviado' : 'lembrete_2h_enviado';

  // Calcula janela de tempo
  let inicio, fim;
  const agora = new Date();

  if (tipo === '24h') {
    // Agendamentos de amanhã (janela de 24h a partir de agora)
    inicio = new Date(agora.getTime() + 23 * 60 * 60 * 1000);
    fim = new Date(agora.getTime() + 25 * 60 * 60 * 1000);
  } else {
    // Agendamentos nas próximas 2h (±15min)
    inicio = new Date(agora.getTime() + 105 * 60 * 1000);
    fim = new Date(agora.getTime() + 135 * 60 * 1000);
  }

  const { rows } = await pool.query(`
    SELECT
      a.id, a.data_hora,
      p.nome AS paciente_nome, p.telefone,
      m.nome AS medico_nome,
      e.nome AS especialidade_nome,
      ei.preparo AS preparo_exame
    FROM agendamentos a
    JOIN pacientes p ON p.id = a.paciente_id
    JOIN medicos m ON m.id = a.medico_id
    JOIN especialidades e ON e.id = a.especialidade_id
    LEFT JOIN exames_info ei ON ei.especialidade_id = a.especialidade_id
    WHERE a.status IN ('agendado', 'confirmado')
      AND a.${campo} = false
      AND a.data_hora BETWEEN $1 AND $2
  `, [inicio, fim]);

  console.log(`[LEMBRETES ${tipo}] ${rows.length} agendamentos encontrados`);

  for (const ag of rows) {
    try {
      const texto = montarTextoLembrete(ag, tipo);
      await enviarMensagemWhatsApp(ag.telefone, texto);

      await pool.query(
        `UPDATE agendamentos SET ${campo}=true WHERE id=$1`,
        [ag.id]
      );

      // Registra no log
      await pool.query(
        "INSERT INTO logs_sistema (nivel, origem, mensagem) VALUES ('info', 'lembretes', $1)",
        [`Lembrete ${tipo} enviado para ${ag.paciente_nome} (${ag.telefone}) - ${ag.data_hora}`]
      );

      broadcast('lembrete_enviado', {
        tipo,
        paciente: ag.paciente_nome,
        especialidade: ag.especialidade_nome,
        data_hora: ag.data_hora,
      });

      // Pequeno delay entre envios para não sobrecarregar
      await new Promise(r => setTimeout(r, 800));

    } catch (err) {
      console.error(`[LEMBRETES] Erro ao enviar para ${ag.telefone}:`, err.message);
    }
  }

  return rows.length;
}
