import { NextFunction, Request, Response, Router } from 'express';
import { AuthedRequest } from '../types';
import { authenticateToken } from '../middlewares/auth.middleware';
import {
  chaveConfere,
  CompanyServiceError,
  OpusIntegracaoError,
  opusIntegracaoService,
} from '../services/opus-integracao.service';

/**
 * Rotas da integracao com a Stella (opus-agents).
 *
 * integracoesOpusRoutes -> /api/integracoes/opus  (a Stella le o iBarber; chave OPUS_INTEGRACAO_KEY)
 * atendimentoIaRoutes   -> /api/company/atendimento-ia (tela do dono; login normal do iBarber)
 */

const responderErro = (error: unknown, res: Response) => {
  if (error instanceof OpusIntegracaoError || error instanceof CompanyServiceError) {
    return res.status((error as any).statusCode || 400).json({ error: error.message });
  }
  console.error('[opus]', error);
  return res.status(500).json({ error: 'Erro interno' });
};

const rota =
  (fn: (req: AuthedRequest) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    try {
      return res.json(await fn(req as AuthedRequest));
    } catch (error) {
      return responderErro(error, res);
    }
  };

// ---------------------------------------------------------------------------
// A Stella lendo o iBarber
// ---------------------------------------------------------------------------

const exigirChaveDaOpus = (req: Request, res: Response, next: NextFunction) => {
  const recebida = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!chaveConfere(recebida, String(process.env.OPUS_INTEGRACAO_KEY || ''))) {
    return res.status(401).json({ error: 'nao autorizado' });
  }
  return next();
};

export const integracoesOpusRoutes = Router();
integracoesOpusRoutes.use(exigirChaveDaOpus);
integracoesOpusRoutes.get(
  '/empresas/:companyId/opcoes',
  rota((req) => opusIntegracaoService.opcoes(req.params.companyId))
);
integracoesOpusRoutes.get(
  '/empresas/:companyId/agenda',
  rota((req) => opusIntegracaoService.agenda(req.params.companyId, String(req.query.data || '')))
);
integracoesOpusRoutes.get(
  '/empresas/:companyId/faturamento',
  rota((req) =>
    opusIntegracaoService.faturamento(req.params.companyId, String(req.query.de || ''), String(req.query.ate || ''))
  )
);

// ---------------------------------------------------------------------------
// Tela "Atendimento IA" do dono (repasse para o opus-agents)
// ---------------------------------------------------------------------------

export const atendimentoIaRoutes = Router();
atendimentoIaRoutes.use(authenticateToken);

const empresa = (req: AuthedRequest) =>
  opusIntegracaoService.empresaDoDono(req.user!, { company_id: String(req.query.company_id || '') });
const idConversa = (req: AuthedRequest) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new OpusIntegracaoError('Conversa invalida');
  return `/conversas/${id}`;
};

atendimentoIaRoutes.get(
  '/',
  rota(async (req) => opusIntegracaoService.stella(await empresa(req), 'GET', ''))
);
atendimentoIaRoutes.get(
  '/relatorio',
  rota(async (req) =>
    opusIntegracaoService.stella(await empresa(req), 'GET', '/relatorio', undefined, {
      de: String(req.query.de || ''),
      ate: String(req.query.ate || ''),
    })
  )
);
atendimentoIaRoutes.get(
  '/conversas',
  rota(async (req) =>
    opusIntegracaoService.stella(await empresa(req), 'GET', '/conversas', undefined, {
      status: String(req.query.status || ''),
    })
  )
);
atendimentoIaRoutes.get(
  '/conversas/:id/mensagens',
  rota(async (req) => opusIntegracaoService.stella(await empresa(req), 'GET', `${idConversa(req)}/mensagens`))
);
atendimentoIaRoutes.post(
  '/conversas/:id/responder',
  rota(async (req) =>
    opusIntegracaoService.stella(await empresa(req), 'POST', `${idConversa(req)}/responder`, {
      texto: String(req.body?.texto || ''),
    })
  )
);
atendimentoIaRoutes.post(
  '/conversas/:id/devolver',
  rota(async (req) => opusIntegracaoService.stella(await empresa(req), 'POST', `${idConversa(req)}/devolver`, {}))
);
atendimentoIaRoutes.get(
  '/chat',
  rota(async (req) => opusIntegracaoService.stella(await empresa(req), 'GET', '/chat'))
);
atendimentoIaRoutes.post(
  '/chat',
  rota(async (req) =>
    opusIntegracaoService.stella(await empresa(req), 'POST', '/chat', { texto: String(req.body?.texto || '') })
  )
);
