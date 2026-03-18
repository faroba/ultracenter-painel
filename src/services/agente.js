import { pool } from '../server.js';
import { enviarMensagemWhatsApp } from './evolution.js';
import { broadcast } from '../server.js';

const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_MODEL   = process.env.GROQ_MODEL   || 'llama-3.3-70b-versatile';
const GROQ_URL     = 'https://api.groq.com/openai/v1/chat/completions';

// ─── Groq API ─────────────────────────────────────────────────
async function chamarGroq(systemPrompt, messages, maxTokens = 700) {
  const inicio = Date.now();
  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${GROQ_API_KEY}` },
    body: JSON.stringify({ model: GROQ_MODEL, max_tokens: maxTokens, temperature: 0.3,
      messages: [{ role: 'system', content: systemPrompt }, ...messages] }),
  });
  if (!res.ok) throw new Error(`Groq erro ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const resposta = data.choices?.[0]?.message?.content?.trim() || '';
  console.log(`[AGENTE] Respondeu (${resposta.length} chars) — ${GROQ_MODEL} — ${Date.now()-inicio}ms`);
  return resposta;
}

// ─── Busca slots disponíveis (próximos 14 dias) ───────────────
async function buscarProximosSlots(especialidade, dias = 14) {
  const medico = await pool.query(
    `SELECT m.id, m.nome FROM medicos m
     JOIN especialidades e ON e.id = m.especialidade_id
     WHERE unaccent(lower(e.nome)) ILIKE unaccent(lower($1)) AND m.ativo=true LIMIT 1`,
    [`%${especialidade}%`]
  );
  if (!medico.rows.length) return [];

  const medicoId = medico.rows[0].id;
  const medicoNome = medico.rows[0].nome;
  const slots = [];
  const hoje = new Date();

  for (let i = 1; i <= dias; i++) {
    const data = new Date(hoje);
    data.setDate(hoje.getDate() + i);
    const dataStr = data.toISOString().split('T')[0];

    const res = await pool.query(
      `SELECT slot_hora::text FROM fn_slots_disponiveis($1, $2::date) LIMIT 3`,
      [medicoId, dataStr]
    );

    if (res.rows.length > 0) {
      const diaNome = data.toLocaleDateString('pt-BR', {
        weekday: 'long', day: '2-digit', month: '2-digit',
        timeZone: 'America/Sao_Paulo'
      });
      slots.push({
        data: dataStr,
        dia_nome: diaNome,
        medico: medicoNome,
        horarios: res.rows.map(r => r.slot_hora.slice(0,5)),
      });
      if (slots.length >= 3) break;
    }
  }
  return slots;
}

// ─── Verifica se slot específico está disponível ──────────────
async function verificarSlot(especialidade, dataHora) {
  const dt = new Date(dataHora);
  if (isNaN(dt.getTime())) return { disponivel: false, motivo: 'data inválida' };

  const medico = await pool.query(
    `SELECT m.id, m.nome FROM medicos m
     JOIN especialidades e ON e.id = m.especialidade_id
     WHERE unaccent(lower(e.nome)) ILIKE unaccent(lower($1)) AND m.ativo=true LIMIT 1`,
    [`%${especialidade}%`]
  );
  if (!medico.rows.length) return { disponivel: false, motivo: 'especialidade não encontrada' };

  const dataStr = dt.toISOString().split('T')[0];
  const horaStr = dt.toTimeString().slice(0, 5);

  const slots = await pool.query(
    `SELECT slot_hora::text FROM fn_slots_disponiveis($1, $2::date)`,
    [medico.rows[0].id, dataStr]
  );

  const disponivel = slots.rows.some(r => r.slot_hora.slice(0,5) === horaStr);
  const proximosHorarios = slots.rows.slice(0,3).map(r => r.slot_hora.slice(0,5));

  return {
    disponivel,
    medico_id: medico.rows[0].id,
    medico_nome: medico.rows[0].nome,
    proximos_horarios: disponivel ? [] : proximosHorarios,
  };
}

// ─── Monta prompt do sistema ──────────────────────────────────
async function montarSystemPrompt(dataHoraAtual) {
  const [cfg, regras, especialidades] = await Promise.all([
    pool.query('SELECT chave, valor FROM configuracoes'),
    pool.query('SELECT chave, conteudo FROM bot_regras WHERE ativo=true ORDER BY ordem'),
    pool.query('SELECT nome FROM especialidades WHERE ativo=true ORDER BY ordem'),
  ]);

  const c = Object.fromEntries(cfg.rows.map(r => [r.chave, r.valor]));
  const r = Object.fromEntries(regras.rows.map(r => [r.chave, r.conteudo]));
  const specs = especialidades.rows.map(e => `• ${e.nome}`).join('\n');

  return `Você é ${c.bot_nome || 'Últra'}, assistente virtual da ${c.clinica_nome}.
Responda SEMPRE em português brasileiro. Seja cordial e objetivo. Máximo 5 linhas por resposta.

CLÍNICA:
- Endereço: ${c.clinica_endereco}
- Telefone/WhatsApp: ${c.clinica_telefone}
- E-mail: ${c.clinica_email}
- Horário: ${c.clinica_horario}
- Instagram: ${c.clinica_instagram}
- Responsável: ${c.responsavel_tecnico}

ESPECIALIDADES:
${specs}

DATA/HORA ATUAL: ${dataHoraAtual}

REGRAS DE ATENDIMENTO:
- Horário: ${r.horario_funcionamento || c.clinica_horario}
- Convênios: ${r.convenios || 'Ligar para ' + c.clinica_telefone}
- Emergências: ${r.emergencia || 'SAMU 192'}

FLUXO DE AGENDAMENTO:
1. Perguntar especialidade desejada
2. Perguntar se tem data preferida (ou sugerir as mais próximas disponíveis via ação "buscar_slots")
3. Verificar disponibilidade via ação "verificar_slot"
4. Se disponível: confirmar com o paciente
5. Após confirmação: executar ação "agendar"
6. Se indisponível: sugerir horários próximos da mesma data

NUNCA invente horários disponíveis — use sempre as ações para consultar a agenda real.
NUNCA mostre o JSON ao paciente — ele é processado automaticamente.

AÇÕES (coloque o JSON SOZINHO na ÚLTIMA linha, sem texto depois):
- Buscar próximos slots: {"acao":"buscar_slots","especialidade":"Nome"}
- Verificar slot específico: {"acao":"verificar_slot","especialidade":"Nome","data_hora":"2026-03-20T10:00"}
- Agendar (após confirmação do paciente): {"acao":"agendar","paciente_nome":"Nome","especialidade":"Nome","data_hora":"2026-03-20T10:00"}
- Transferir para humano: {"acao":"transferir_humano","motivo":"..."}`;
}

// ─── Histórico ────────────────────────────────────────────────
async function buscarHistorico(conversaId, limite = 10) {
  const { rows } = await pool.query(
    `SELECT direcao, conteudo FROM mensagens
     WHERE conversa_id=$1 ORDER BY criado_em DESC LIMIT $2`,
    [conversaId, limite]
  );
  return rows.reverse().map(r => ({
    role: r.direcao === 'entrada' ? 'user' : 'assistant',
    content: r.conteudo,
  }));
}

// ─── Executa ações ────────────────────────────────────────────
async function executarAcao(acao, telefone, conversaId) {
  // Buscar próximos slots disponíveis
  if (acao.acao === 'buscar_slots') {
    const slots = await buscarProximosSlots(acao.especialidade);
    if (!slots.length) {
      return `Não encontrei horários disponíveis para ${acao.especialidade} nos próximos dias. Ligue para confirmar: (33) 99148-8020`;
    }
    const texto = slots.map(s =>
      `📅 *${s.dia_nome}*: ${s.horarios.join(', ')}`
    ).join('\n');
    return `Encontrei esses horários disponíveis para *${acao.especialidade}*:\n\n${texto}\n\nQual prefere?`;
  }

  // Verificar slot específico
  if (acao.acao === 'verificar_slot') {
    const result = await verificarSlot(acao.especialidade, acao.data_hora);
    if (result.disponivel) {
      const dt = new Date(acao.data_hora);
      const dataFmt = dt.toLocaleDateString('pt-BR', {
        weekday: 'long', day: '2-digit', month: 'long',
        timeZone: 'America/Sao_Paulo'
      });
      const horaFmt = dt.toLocaleTimeString('pt-BR', {
        hour: '2-digit', minute: '2-digit',
        timeZone: 'America/Sao_Paulo'
      });
      return `✅ Horário disponível!\n\n📅 *${dataFmt}* às *${horaFmt}*\n🩺 ${acao.especialidade}\n👨‍⚕️ ${result.medico_nome}\n\nPosso confirmar o agendamento?`;
    } else {
      if (result.proximos_horarios?.length) {
        return `Esse horário não está disponível. Outros horários disponíveis nessa data: *${result.proximos_horarios.join(', ')}*. Algum serve?`;
      }
      return `Não há horários disponíveis nessa data para ${acao.especialidade}. Posso verificar outra data?`;
    }
  }

  // Agendar
  if (acao.acao === 'agendar') {
    const dataHora = new Date(acao.data_hora);
    if (isNaN(dataHora.getTime())) {
      console.warn('[AGENTE] Data inválida:', acao.data_hora);
      return null;
    }

    // Busca ou cria paciente
    let paciente = await pool.query('SELECT id FROM pacientes WHERE telefone=$1', [telefone]);
    if (!paciente.rows.length) {
      paciente = await pool.query(
        'INSERT INTO pacientes (nome, telefone) VALUES ($1,$2) RETURNING id',
        [acao.paciente_nome || 'Paciente WhatsApp', telefone]
      );
    } else if (acao.paciente_nome && acao.paciente_nome !== 'Paciente WhatsApp') {
      await pool.query('UPDATE pacientes SET nome=$1 WHERE id=$2 AND nome=$3',
        [acao.paciente_nome, paciente.rows[0].id, 'Paciente WhatsApp']);
    }
    const pacienteId = paciente.rows[0].id;

    // Busca médico e especialidade
    const medico = await pool.query(
      `SELECT m.id, m.especialidade_id FROM medicos m
       JOIN especialidades e ON e.id = m.especialidade_id
       WHERE unaccent(lower(e.nome)) ILIKE unaccent(lower($1)) AND m.ativo=true LIMIT 1`,
      [`%${acao.especialidade}%`]
    );

    const medicoId = medico.rows[0]?.id || null;
    const especialidadeId = medico.rows[0]?.especialidade_id || null;

    await pool.query(
      `INSERT INTO agendamentos
         (paciente_id, medico_id, especialidade_id, data_hora, tipo, agendado_via)
       VALUES ($1,$2,$3,$4,'consulta','whatsapp')`,
      [pacienteId, medicoId, especialidadeId, dataHora]
    );

    broadcast('novo_agendamento', {
      paciente: acao.paciente_nome,
      especialidade: acao.especialidade,
      data_hora: acao.data_hora,
    });

    // Monta mensagem de confirmação
    const regra = await pool.query(
      "SELECT conteudo FROM bot_regras WHERE chave='confirmacao_agendamento'"
    );
    const template = regra.rows[0]?.conteudo || '';
    const dataFmt = dataHora.toLocaleDateString('pt-BR', {
      weekday:'long', day:'2-digit', month:'long', year:'numeric',
      timeZone:'America/Sao_Paulo'
    });
    const horaFmt = dataHora.toLocaleTimeString('pt-BR', {
      hour:'2-digit', minute:'2-digit', timeZone:'America/Sao_Paulo'
    });

    const confirmacao = template
      .replace('{paciente_nome}', acao.paciente_nome || 'Paciente')
      .replace('{especialidade}', acao.especialidade)
      .replace('{data}', dataFmt)
      .replace('{hora}', horaFmt);

    console.log(`[AGENTE] Agendamento salvo: ${acao.paciente_nome} — ${acao.especialidade} — ${acao.data_hora}`);
    return confirmacao || null;
  }

  // Transferir para humano
  if (acao.acao === 'transferir_humano') {
    await pool.query("UPDATE conversas SET status='aguardando_humano' WHERE id=$1", [conversaId]);
    broadcast('transferencia_humano', { conversa_id: conversaId });
    const regra = await pool.query(
      "SELECT conteudo FROM bot_regras WHERE chave='transferencia_humano'"
    );
    return regra.rows[0]?.conteudo || '⚠️ Transferindo para nossa equipe. Em breve alguém vai te atender!';
  }

  return null;
}

// ─── Processa mensagem recebida ───────────────────────────────
export async function processarMensagem(telefone, textoRecebido, wahaData = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const pacRes = await client.query('SELECT id, nome FROM pacientes WHERE telefone=$1', [telefone]);
    const paciente = pacRes.rows[0] || null;

    const convRes = await client.query(
      "SELECT id, status FROM conversas WHERE telefone=$1 AND status!='resolvido' ORDER BY criado_em DESC LIMIT 1",
      [telefone]
    );

    let conversaId;
    if (!convRes.rows.length) {
      const nova = await client.query(
        'INSERT INTO conversas (telefone, paciente_id) VALUES ($1,$2) RETURNING id',
        [telefone, paciente?.id || null]
      );
      conversaId = nova.rows[0].id;
    } else {
      conversaId = convRes.rows[0].id;
      if (convRes.rows[0].status === 'aguardando_humano') {
        await client.query(
          'INSERT INTO mensagens (conversa_id, direcao, conteudo, enviado_por, lido) VALUES ($1,$2,$3,$4,$5)',
          [conversaId, 'entrada', textoRecebido, 'paciente', false]
        );
        await client.query('COMMIT');
        broadcast('nova_mensagem', { telefone, texto: textoRecebido, aguardando_humano: true });
        return;
      }
    }

    await client.query(
      'INSERT INTO mensagens (conversa_id, direcao, conteudo, enviado_por, waha_message_id) VALUES ($1,$2,$3,$4,$5)',
      [conversaId, 'entrada', textoRecebido, 'paciente', wahaData.messageId || null]
    );
    await client.query("UPDATE conversas SET ultima_mensagem_em=NOW() WHERE id=$1", [conversaId]);
    await client.query('COMMIT');

    broadcast('nova_mensagem', {
      conversa_id: conversaId, telefone,
      paciente_nome: paciente?.nome, texto: textoRecebido, direcao: 'entrada',
    });

    const botAtivo = await pool.query("SELECT valor FROM configuracoes WHERE chave='bot_ativo'");
    if (botAtivo.rows[0]?.valor !== 'true') return;

    const agora = new Date().toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });

    const [systemPrompt, historico] = await Promise.all([
      montarSystemPrompt(agora),
      buscarHistorico(conversaId, 8),
    ]);

    let respostaTexto = await chamarGroq(
      systemPrompt,
      [...historico, { role: 'user', content: textoRecebido }]
    );

    // Extrai e executa ação JSON
    const jsonMatch = respostaTexto.match(/\{[^{}]*"acao"\s*:[^{}]*\}/s);
    if (jsonMatch) {
      try {
        const acao = JSON.parse(jsonMatch[0]);
        const resultado = await executarAcao(acao, telefone, conversaId);
        respostaTexto = respostaTexto.replace(jsonMatch[0], '').trim();
        if (resultado) {
          respostaTexto = respostaTexto ? respostaTexto + '\n\n' + resultado : resultado;
        }
      } catch (e) {
        console.warn('[AGENTE] Erro ao parsear JSON:', e.message);
        respostaTexto = respostaTexto.replace(/\{[^{}]*\}/gs, '').trim();
      }
    }

    respostaTexto = respostaTexto.trim();
    if (!respostaTexto) return;

    await enviarMensagemWhatsApp(telefone, respostaTexto);

    await pool.query(
      'INSERT INTO mensagens (conversa_id, direcao, conteudo, enviado_por) VALUES ($1,$2,$3,$4)',
      [conversaId, 'saida', respostaTexto, 'bot']
    );

    broadcast('nova_mensagem', {
      conversa_id: conversaId, telefone,
      texto: respostaTexto, direcao: 'saida', enviado_por: 'bot',
    });

  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[AGENTE] Erro ao processar mensagem:', err.message);
  } finally {
    client.release();
  }
}
