import { timingSafeEqual } from 'crypto';
import { prisma } from '../db';
import { AuthenticatedUser } from '../types';
import { interpretarDataHora, limitesDoDia } from '../config/fuso';
import { CompanyService, CompanyServiceError } from './company.service';

/**
 * Integracao com a Stella (opus-agents), a secretaria de WhatsApp da Opus.
 *
 * Dois sentidos, duas chaves:
 *  - a Stella le o iBarber (agenda, faturamento, servicos) para responder o dono
 *    no chat. Chega em /api/integracoes/opus com OPUS_INTEGRACAO_KEY. So leitura:
 *    nada aqui grava agendamento, cliente ou pagamento.
 *  - a tela "Atendimento IA" do dono pede conversas, relatorio e chat. O backend
 *    repassa para o opus-agents com OPUS_AGENTS_KEY, que nunca vai para o navegador.
 *    A empresa sai do token do usuario logado, nunca do que o front manda.
 *
 * A agenda continua so no iBarber: a Stella manda o link /agendar/<slug> para o
 * cliente marcar.
 */

export const MODULO_ATENDIMENTO_IA = 'atendimento_ia';

export class OpusIntegracaoError extends Error {
  constructor(message: string, public statusCode = 400) {
    super(message);
    this.name = 'OpusIntegracaoError';
  }
}

const companyService = new CompanyService();

/** Compara a chave sem vazar o tamanho/conteudo pelo tempo de resposta. */
export function chaveConfere(recebida: string | undefined, esperada: string): boolean {
  if (!esperada || !recebida) return false;
  const a = Buffer.from(recebida);
  const b = Buffer.from(esperada);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Usuario de sistema para reaproveitar as consultas da tela de Relatorios (mesmo padrao da regua de cobranca). */
function usuarioDeSistema(companyId: string): AuthenticatedUser {
  return {
    id: 'opus-stella',
    email: 'stella@opus.local',
    fullName: 'Stella (Opus)',
    role: 'SUPER_ADMIN_EVOLUTECH',
    companyId,
    companyName: null,
  };
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: unknown) => (v == null ? null : Number(v));

export class OpusIntegracaoService {
  // ---------------------------------------------------------------------
  // Leitura para a Stella (chat do dono)
  // ---------------------------------------------------------------------

  private async empresaAtiva(companyId: string) {
    const company = await prisma.company.findFirst({
      where: { id: String(companyId || ''), status: 'active' },
      select: { id: true, name: true, slug: true },
    });
    if (!company) throw new OpusIntegracaoError('Empresa nao encontrada ou inativa', 404);
    return company;
  }

  /** Servicos (preco, duracao) e equipe: o mesmo que o link de agendamento mostra. */
  async opcoes(companyId: string) {
    const company = await this.empresaAtiva(companyId);
    if (!company.slug) throw new OpusIntegracaoError('Empresa sem link de agendamento (slug)', 409);
    const op = await companyService.getPublicBookingOptions(company.slug);
    return { company: op.company, professionals: op.professionals, services: op.services };
  }

  /** Agenda de um dia, com cliente e valor: so para o dono, por isso nao reaproveita a rota publica. */
  async agenda(companyId: string, data: string) {
    const company = await this.empresaAtiva(companyId);
    if (!DATA.test(String(data || ''))) throw new OpusIntegracaoError('data invalida, use AAAA-MM-DD');
    const dia = limitesDoDia(interpretarDataHora(data)!);
    const rows = await (prisma as any).appointment.findMany({
      where: { companyId: company.id, scheduledAt: { gte: dia.inicio, lte: dia.fim } },
      orderBy: { scheduledAt: 'asc' },
      select: {
        scheduledAt: true,
        customerName: true,
        serviceName: true,
        professionalName: true,
        status: true,
        price: true,
        durationMinutes: true,
      },
    });
    const hora = (d: Date) =>
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return {
      data,
      total: rows.length,
      atendimentos: rows.map((item: any) => ({
        hora: hora(new Date(item.scheduledAt)),
        cliente: item.customerName || 'Sem cadastro',
        servico: item.serviceName,
        profissional: item.professionalName,
        status: item.status,
        valor: num(item.price),
        duracao_min: item.durationMinutes,
      })),
    };
  }

  /** Mesmos numeros das telas Relatorios e Financeiro, resumidos. */
  async faturamento(companyId: string, de: string, ate: string) {
    const company = await this.empresaAtiva(companyId);
    if (!DATA.test(String(de || '')) || !DATA.test(String(ate || ''))) {
      throw new OpusIntegracaoError('periodo invalido, use de e ate em AAAA-MM-DD');
    }
    const user = usuarioDeSistema(company.id);
    const filtro = { company_id: company.id, dateFrom: de, dateTo: ate };
    const [relatorio, financeiro] = await Promise.allSettled([
      companyService.getReportsOverview(user, filtro),
      companyService.getFinancialOverview(user, filtro),
    ]);
    const r: any = relatorio.status === 'fulfilled' ? relatorio.value : null;
    const f: any = financeiro.status === 'fulfilled' ? financeiro.value : null;
    if (!r && !f) throw new OpusIntegracaoError('Nao foi possivel calcular o faturamento agora', 502);
    return {
      periodo: { de, ate },
      movimento: r
        ? {
            receita_total: r.summary.revenue_total,
            comandas: r.summary.orders_total,
            comandas_pagas: r.summary.paid_orders,
            agendamentos: r.summary.appointments_total,
            clientes_novos: r.summary.new_customers,
            clientes_total: r.summary.customers_total,
            agendamentos_por_status: r.charts.appointments_by_status,
            mais_vendidos: (r.charts.top_items || []).slice(0, 10),
            receita_por_dia: r.charts.revenue_by_day,
          }
        : null,
      financeiro: f
        ? {
            recebido_no_periodo: f.summary.revenue_in_period,
            a_receber: f.summary.pending_amount,
            ticket_medio: f.summary.ticket_medio,
            mensalidades_mes_atual: f.summary.mrr_current,
            mensalidades_mes_anterior: f.summary.mrr_previous,
          }
        : null,
    };
  }

  // ---------------------------------------------------------------------
  // Tela "Atendimento IA" do dono: repasse para o opus-agents
  // ---------------------------------------------------------------------

  /** Dono (ou admin da Evolutech) da empresa, com o modulo ativo. Funcionario nao ve conversa de cliente. */
  async empresaDoDono(user: AuthenticatedUser, query: { company_id?: string } = {}) {
    const ehAdmin = user.role === 'SUPER_ADMIN_EVOLUTECH' || user.role === 'ADMIN_EVOLUTECH';
    if (!ehAdmin && user.role !== 'DONO_EMPRESA') {
      throw new OpusIntegracaoError('Apenas o dono acessa o Atendimento IA', 403);
    }
    const companyId = ehAdmin ? String(query.company_id || user.companyId || '') : String(user.companyId || '');
    if (!companyId) throw new OpusIntegracaoError('Empresa nao identificada', 400);
    const ativo = await prisma.companyModule.findFirst({
      where: {
        companyId,
        isActive: true,
        modulo: { codigo: MODULO_ATENDIMENTO_IA, status: 'active' },
      },
      select: { id: true },
    });
    if (!ativo) throw new OpusIntegracaoError('Modulo Atendimento IA nao esta ativo para esta empresa', 403);
    return companyId;
  }

  /** Chamada ao opus-agents. Erro de la volta com a mensagem de la e status coerente. */
  async stella(companyId: string, method: 'GET' | 'POST', caminho: string, corpo?: unknown, query?: Record<string, string>) {
    const base = String(process.env.OPUS_AGENTS_URL || '').replace(/\/+$/, '');
    const chave = String(process.env.OPUS_AGENTS_KEY || '');
    if (!base || !chave) throw new OpusIntegracaoError('Integracao com a Stella nao configurada (OPUS_AGENTS_URL/OPUS_AGENTS_KEY)', 503);
    const qs = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v)).toString() : '';
    const url = `${base}/v1/ibarber/empresas/${encodeURIComponent(companyId)}${caminho}${qs ? `?${qs}` : ''}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${chave}`,
          ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
        // O chat consulta o modelo e as vezes o proprio iBarber: ate 60 s. O resto e leitura rapida.
        signal: AbortSignal.timeout(caminho === '/chat' && method === 'POST' ? 60_000 : 20_000),
      });
    } catch (error: any) {
      // Render free dorme: o primeiro acesso depois de um tempo pode demorar ou falhar.
      throw new OpusIntegracaoError('A Stella nao respondeu agora. Tente de novo em alguns segundos.', 504);
    }
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const status = res.status === 404 ? 404 : res.status >= 500 ? 502 : 400;
      const msg = res.status === 404 && !body?.error?.includes('conversa')
        ? 'Esta empresa ainda nao tem a Stella ligada. Fale com a Opus.'
        : body?.error || 'Falha ao falar com a Stella';
      throw new OpusIntegracaoError(msg, status);
    }
    return body;
  }
}

export const opusIntegracaoService = new OpusIntegracaoService();
export { CompanyServiceError };
