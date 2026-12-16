import { API_URL } from '@/config/api';
import { avisarSessaoExpirada, requisitar } from '@/lib/rede';

/**
 * Tela "Atendimento IA": tudo passa pelo backend do iBarber, que repassa para a
 * Stella (opus-agents). A chave da Opus nunca chega ao navegador.
 */
const BASE = `${API_URL}/company/atendimento-ia`;

const chamar = async (caminho: string, init?: RequestInit, tempoLimiteMs?: number) => {
  const token = localStorage.getItem('evolutech_token');
  const resposta = await requisitar(
    `${BASE}${caminho}`,
    { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } },
    { tempoLimiteMs }
  );
  if (resposta.status === 401 && token) avisarSessaoExpirada('equipe');
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw new Error(dados.error || `Erro ${resposta.status}`);
  return dados;
};

export interface ResumoStella {
  nome: string;
  assistente: string;
  link_agendamento: string | null;
  aviso_humano_para: string | null;
}

export interface RelatorioStella {
  periodo: { de: string; ate: string };
  leads: { novos: number; que_agendaram_pelo_bot: number; conversao_pct: number | null };
  conversas: {
    total: number;
    fora_do_horario: number;
    transferidas_para_humano: number;
    resolvidas_sem_humano: number;
    primeira_resposta_media_s: number | null;
    primeira_resposta_p90_s: number | null;
  };
  mensagens: { recebidas: number; enviadas_bot: number; enviadas_humano: number };
  custos: { llm_usd: number; llm_chamadas: number; whatsapp_brl_estimado: number };
}

export interface ConversaStella {
  id: number;
  status: 'bot' | 'humano' | 'encerrada';
  handoff_reason: string | null;
  started_at: string;
  last_inbound_at: string;
  wa_id: string;
  cliente: string | null;
  interesse: string | null;
  status_lead: string;
}

export interface MensagemStella {
  direction: 'in' | 'out';
  sender: 'lead' | 'bot' | 'humano';
  type: string;
  body: string | null;
  created_at: string;
}

export interface FalaChat {
  id: number;
  autor: 'dono' | 'stella';
  texto: string;
  criado_em: string;
}

export const atendimentoIaService = {
  resumo: () => chamar('') as Promise<ResumoStella>,
  relatorio: (de: string, ate: string) =>
    chamar(`/relatorio?${new URLSearchParams({ de, ate })}`) as Promise<RelatorioStella>,
  conversas: (status?: string) =>
    chamar(`/conversas${status ? `?status=${status}` : ''}`) as Promise<ConversaStella[]>,
  mensagens: (id: number) => chamar(`/conversas/${id}/mensagens`) as Promise<MensagemStella[]>,
  responder: (id: number, texto: string) =>
    chamar(`/conversas/${id}/responder`, { method: 'POST', body: JSON.stringify({ texto }) }),
  devolver: (id: number) => chamar(`/conversas/${id}/devolver`, { method: 'POST', body: '{}' }),
  chat: () => chamar('/chat', { cache: 'no-store' }) as Promise<FalaChat[]>,
  perguntar: (texto: string) =>
    chamar('/chat', { method: 'POST', body: JSON.stringify({ texto }) }, 70000) as Promise<{ reply: string }>,
};
