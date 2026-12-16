/**
 * Atendimento IA: a Stella (secretaria de WhatsApp da Opus) dentro do iBarber.
 *
 * Tres abas, so para o dono:
 *  - Falar com a Stella: o dono pergunta (leads, conversas, agenda, faturamento) e ela responde.
 *  - Conversas: o que ela conversou no WhatsApp; o dono pode responder e devolver para ela.
 *  - Relatorio: numeros do atendimento no periodo.
 *
 * A agenda continua sendo a do iBarber: a Stella so manda o link de agendamento.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Loader2, MessageCircle, RefreshCw, Send, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/crud/PageHeader';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  atendimentoIaService,
  type ConversaStella,
  type FalaChat,
  type MensagemStella,
  type RelatorioStella,
  type ResumoStella,
} from '@/services/atendimento-ia';
import { formatarDataHora } from '@/lib/horario';
import { cn } from '@/lib/utils';

const SUGESTOES = [
  'Quantos clientes falaram com você hoje?',
  'Quem pediu preço e não marcou essa semana?',
  'Como está a agenda de hoje?',
  'Quanto faturamos este mês?',
];

const STATUS_CONVERSA: Record<ConversaStella['status'], { rotulo: string; variante: 'default' | 'secondary' | 'destructive' }> = {
  bot: { rotulo: 'Stella atendendo', variante: 'secondary' },
  humano: { rotulo: 'Precisa de você', variante: 'destructive' },
  encerrada: { rotulo: 'Encerrada', variante: 'default' },
};

/** Texto com quebras de linha e *negrito* do WhatsApp, sem HTML vindo de fora. */
const TextoStella: React.FC<{ texto: string }> = ({ texto }) => (
  <>
    {texto.split('\n').map((linha, i) => (
      <p key={i} className={cn(!linha.trim() && 'h-2')}>
        {linha.split(/(\*[^*\n]+\*)/g).map((parte, j) =>
          /^\*[^*]+\*$/.test(parte) ? <strong key={j}>{parte.slice(1, -1)}</strong> : <React.Fragment key={j}>{parte}</React.Fragment>
        )}
      </p>
    ))}
  </>
);

// ---------------------------------------------------------------------------
// Falar com a Stella
// ---------------------------------------------------------------------------

const ChatComStella: React.FC<{ nome: string }> = ({ nome }) => {
  const [falas, setFalas] = useState<FalaChat[] | null>(null);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const fim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    atendimentoIaService
      .chat()
      .then(setFalas)
      .catch((e) => {
        toast.error(e.message);
        setFalas([]);
      });
  }, []);

  useEffect(() => {
    fim.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [falas, enviando]);

  const perguntar = async (pergunta: string) => {
    const limpa = pergunta.trim();
    if (!limpa || enviando) return;
    setEnviando(true);
    setTexto('');
    const agora = new Date().toISOString();
    setFalas((atual) => [...(atual || []), { id: -Date.now(), autor: 'dono', texto: limpa, criado_em: agora }]);
    try {
      const { reply } = await atendimentoIaService.perguntar(limpa);
      setFalas((atual) => [...(atual || []), { id: -Date.now() - 1, autor: 'stella', texto: reply, criado_em: new Date().toISOString() }]);
    } catch (e: any) {
      toast.error(e.message || 'A Stella não respondeu agora');
      setTexto(limpa);
      setFalas((atual) => (atual || []).filter((f) => f.criado_em !== agora));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Card className="flex h-[calc(100dvh-16rem)] min-h-[420px] flex-col">
      <CardContent className="flex-1 space-y-3 overflow-y-auto p-4">
        {falas === null && <Skeleton className="h-16 w-2/3" />}
        {falas?.length === 0 && (
          <div className="space-y-3 py-6 text-center">
            <Bot className="mx-auto h-10 w-10 text-primary" />
            <p className="text-sm text-muted-foreground">
              Pergunte para a {nome} sobre os atendimentos no WhatsApp, a agenda ou o faturamento.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGESTOES.map((s) => (
                <Button key={s} variant="outline" size="sm" onClick={() => perguntar(s)}>
                  {s}
                </Button>
              ))}
            </div>
          </div>
        )}
        {falas?.map((f) => (
          <div key={f.id} className={cn('flex gap-2', f.autor === 'dono' ? 'justify-end' : 'justify-start')}>
            {f.autor === 'stella' && <Bot className="mt-1 h-5 w-5 shrink-0 text-primary" />}
            <div
              className={cn(
                'max-w-[85%] space-y-0.5 rounded-2xl px-3 py-2 text-sm',
                f.autor === 'dono' ? 'bg-primary text-primary-foreground' : 'bg-muted'
              )}
            >
              <TextoStella texto={f.texto} />
            </div>
          </div>
        ))}
        {enviando && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {nome} está consultando...
          </div>
        )}
        <div ref={fim} />
      </CardContent>
      <form
        className="flex gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          perguntar(texto);
        }}
      >
        <Textarea
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              perguntar(texto);
            }
          }}
          placeholder={`Pergunte para a ${nome}...`}
          maxLength={2000}
          rows={1}
          className="min-h-[44px] resize-none text-base"
        />
        <Button type="submit" size="icon" className="h-11 w-11 shrink-0" disabled={enviando || !texto.trim()} aria-label="Enviar">
          <Send className="h-4 w-4" />
        </Button>
      </form>
    </Card>
  );
};

// ---------------------------------------------------------------------------
// Conversas no WhatsApp
// ---------------------------------------------------------------------------

const Conversas: React.FC<{ nome: string }> = ({ nome }) => {
  const [lista, setLista] = useState<ConversaStella[] | null>(null);
  const [filtro, setFiltro] = useState<'' | 'humano'>('');
  const [aberta, setAberta] = useState<ConversaStella | null>(null);
  const [mensagens, setMensagens] = useState<MensagemStella[] | null>(null);
  const [resposta, setResposta] = useState('');
  const [enviando, setEnviando] = useState(false);

  const carregar = useCallback(() => {
    setLista(null);
    atendimentoIaService
      .conversas(filtro || undefined)
      .then(setLista)
      .catch((e) => {
        toast.error(e.message);
        setLista([]);
      });
  }, [filtro]);
  useEffect(carregar, [carregar]);

  const abrir = async (c: ConversaStella) => {
    setAberta(c);
    setMensagens(null);
    try {
      setMensagens(await atendimentoIaService.mensagens(c.id));
    } catch (e: any) {
      toast.error(e.message);
      setMensagens([]);
    }
  };

  const responder = async () => {
    if (!aberta || !resposta.trim()) return;
    setEnviando(true);
    try {
      await atendimentoIaService.responder(aberta.id, resposta.trim());
      setResposta('');
      toast.success(`Enviado. A ${nome} pausa nesta conversa até você devolver.`);
      await abrir({ ...aberta, status: 'humano' });
      carregar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setEnviando(false);
    }
  };

  const devolver = async () => {
    if (!aberta) return;
    try {
      await atendimentoIaService.devolver(aberta.id);
      toast.success(`Conversa devolvida para a ${nome}`);
      setAberta({ ...aberta, status: 'bot' });
      carregar();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-3">
          <div className="flex gap-2">
            <Button size="sm" variant={filtro === '' ? 'default' : 'outline'} onClick={() => setFiltro('')}>
              Todas
            </Button>
            <Button size="sm" variant={filtro === 'humano' ? 'default' : 'outline'} onClick={() => setFiltro('humano')}>
              Precisam de você
            </Button>
          </div>
          <Button size="icon" variant="ghost" onClick={carregar} aria-label="Atualizar">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </CardHeader>
        <CardContent className="max-h-[60vh] space-y-2 overflow-y-auto">
          {lista === null && [0, 1, 2].map((i) => <Skeleton key={i} className="h-14 w-full" />)}
          {lista?.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma conversa.</p>}
          {lista?.map((c) => (
            <button
              key={c.id}
              onClick={() => abrir(c)}
              className={cn(
                'w-full rounded-lg border p-3 text-left transition-colors hover:bg-muted',
                aberta?.id === c.id && 'border-primary bg-muted'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{c.cliente || `+${c.wa_id}`}</span>
                <Badge variant={STATUS_CONVERSA[c.status].variante}>{STATUS_CONVERSA[c.status].rotulo}</Badge>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {formatarDataHora(c.last_inbound_at)}
                {c.interesse ? ` · ${c.interesse}` : ''}
                {c.status === 'humano' && c.handoff_reason ? ` · ${c.handoff_reason}` : ''}
              </p>
            </button>
          ))}
        </CardContent>
      </Card>

      <Card>
        {!aberta ? (
          <CardContent className="py-16 text-center text-sm text-muted-foreground">
            <MessageCircle className="mx-auto mb-2 h-8 w-8" />
            Escolha uma conversa para ler.
          </CardContent>
        ) : (
          <>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">{aberta.cliente || `+${aberta.wa_id}`}</CardTitle>
              <CardDescription>
                +{aberta.wa_id} · {STATUS_CONVERSA[aberta.status].rotulo}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="max-h-[45vh] space-y-2 overflow-y-auto rounded-lg bg-muted/40 p-3">
                {mensagens === null && <Skeleton className="h-12 w-2/3" />}
                {mensagens?.map((m, i) => (
                  <div key={i} className={cn('flex', m.direction === 'out' ? 'justify-end' : 'justify-start')}>
                    <div
                      className={cn(
                        'max-w-[85%] rounded-2xl px-3 py-2 text-sm',
                        m.direction === 'out' ? 'bg-primary/10' : 'bg-background'
                      )}
                    >
                      <p className="mb-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        {m.sender === 'bot' ? <Bot className="h-3 w-3" /> : <UserRound className="h-3 w-3" />}
                        {m.sender === 'bot' ? nome : m.sender === 'humano' ? 'Equipe' : 'Cliente'} ·{' '}
                        {formatarDataHora(m.created_at)}
                      </p>
                      <TextoStella texto={m.body || ''} />
                    </div>
                  </div>
                ))}
              </div>
              <Textarea
                value={resposta}
                onChange={(e) => setResposta(e.target.value)}
                placeholder="Responder o cliente pelo WhatsApp da Stella..."
                maxLength={4000}
                className="text-base"
              />
              <div className="flex flex-wrap justify-end gap-2">
                {aberta.status === 'humano' && (
                  <Button variant="outline" onClick={devolver}>
                    Devolver para a {nome}
                  </Button>
                )}
                <Button onClick={responder} disabled={enviando || !resposta.trim()}>
                  {enviando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                  Enviar
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Ao responder, a {nome} para de responder esta conversa até você devolver (ou até passar o tempo
                combinado). Se o cliente não falou nas últimas 24 h, o WhatsApp pode recusar a mensagem.
              </p>
            </CardContent>
          </>
        )}
      </Card>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Relatorio
// ---------------------------------------------------------------------------

const PERIODOS = [
  { dias: 1, rotulo: 'Hoje' },
  { dias: 7, rotulo: '7 dias' },
  { dias: 30, rotulo: '30 dias' },
];

const Relatorio: React.FC = () => {
  const [dias, setDias] = useState(7);
  const [dados, setDados] = useState<RelatorioStella | null>(null);

  useEffect(() => {
    setDados(null);
    const ate = new Date();
    const de = new Date(ate.getTime() - dias * 86400_000);
    atendimentoIaService.relatorio(de.toISOString(), ate.toISOString()).then(setDados).catch((e) => toast.error(e.message));
  }, [dias]);

  const segundos = (s: number | null) => (s == null ? '–' : s < 60 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);
  const cartoes = dados
    ? [
        { rotulo: 'Clientes novos', valor: dados.leads.novos },
        { rotulo: 'Conversas', valor: dados.conversas.total },
        { rotulo: 'Fora do horário', valor: dados.conversas.fora_do_horario },
        { rotulo: 'Resolvidas sem você', valor: dados.conversas.resolvidas_sem_humano },
        { rotulo: 'Passadas para você', valor: dados.conversas.transferidas_para_humano },
        { rotulo: 'Primeira resposta (média)', valor: segundos(dados.conversas.primeira_resposta_media_s) },
        { rotulo: 'Mensagens recebidas', valor: dados.mensagens.recebidas },
        { rotulo: 'Mensagens da Stella', valor: dados.mensagens.enviadas_bot },
      ]
    : [];

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {PERIODOS.map((p) => (
          <Button key={p.dias} size="sm" variant={dias === p.dias ? 'default' : 'outline'} onClick={() => setDias(p.dias)}>
            {p.rotulo}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {!dados && [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}
        {cartoes.map((c) => (
          <Card key={c.rotulo}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{c.rotulo}</p>
              <p className="text-2xl font-bold tabular-nums">{c.valor}</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------

const AtendimentoIA: React.FC = () => {
  const [resumo, setResumo] = useState<ResumoStella | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    atendimentoIaService.resumo().then(setResumo).catch((e) => setErro(e.message));
  }, []);

  const nome = resumo?.assistente || 'Stella';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Atendimento IA"
        description={`A ${nome} atende seus clientes no WhatsApp e manda o link de agendamento. Aqui você acompanha e conversa com ela.`}
      />
      {erro ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">{erro}</CardContent>
        </Card>
      ) : (
        <Tabs defaultValue="chat">
          <TabsList>
            <TabsTrigger value="chat">Falar com a {nome}</TabsTrigger>
            <TabsTrigger value="conversas">Conversas</TabsTrigger>
            <TabsTrigger value="relatorio">Relatório</TabsTrigger>
          </TabsList>
          <TabsContent value="chat">
            <ChatComStella nome={nome} />
          </TabsContent>
          <TabsContent value="conversas">
            <Conversas nome={nome} />
          </TabsContent>
          <TabsContent value="relatorio">
            <Relatorio />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
};

export default AtendimentoIA;
