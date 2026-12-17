/**
 * Deixa pronta a barbearia ficticia para testar a Stella no iBarber, de ponta a ponta.
 *
 * O QUE ELE FAZ (pode rodar de novo, nao duplica nada)
 * 1. Cria a empresa "Barbearia Teste Stella" no sistema base Barbearia, com os modulos
 *    do sistema base e o servico inicial (Corte Tradicional, 30 min, R$ 40), igual a
 *    tela Empresas > Nova Empresa.
 * 2. Cria o dono (login para a tela) com uma senha nova, impressa no final.
 * 3. Liga o modulo Atendimento IA SO nessa empresa (fora do sistema base).
 * 4. Se OPUS_ADMIN_TOKEN estiver definido: grava a ficha da Stella no opus-agents
 *    (link de agendamento, id da empresa, WhatsApp do dono) e importa servicos e equipe.
 * Nao toca em nenhuma outra empresa.
 *
 * USO (Windows cmd, dentro de backend-evolutech)
 *   set "DATABASE_URL=<banco do iBarber>"
 *   set "OPUS_ADMIN_TOKEN=<ADMIN_TOKEN do opus-agents no Render>"
 *   node prisma/preparar-teste-stella.js            simula
 *   node prisma/preparar-teste-stella.js --aplicar  grava
 */
require('dotenv/config');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const APLICAR = process.argv.includes('--aplicar');

const EMPRESA = { nome: 'Barbearia Teste Stella', slug: 'barbearia-teste-stella' };
const DONO = { nome: 'Dono Teste Stella', email: 'dono@teste-stella.invalid' };
const SITE = process.env.IBARBER_SITE_URL || 'https://evolutech-three.vercel.app';
const OPUS_URL = process.env.OPUS_AGENTS_URL || 'https://opus-agents.onrender.com';
const OPUS_TOKEN = process.env.OPUS_ADMIN_TOKEN || '';
const WHATSAPP_DONO = process.env.WHATSAPP_DONO || '5512991015266';
const FICHA_SLUG = 'ibarber-teste';

const log = (...a) => console.log(...a);
const sim = () => (APLICAR ? '' : '   (simulacao)');

async function empresa() {
  const existente = await prisma.company.findUnique({ where: { slug: EMPRESA.slug }, select: { id: true } });
  if (existente) {
    log(`= empresa ${EMPRESA.slug} ja existe`);
    return existente.id;
  }

  const sistema = await prisma.sistemaBase.findFirst({
    where: { nome: { contains: 'barbearia', mode: 'insensitive' }, isActive: true },
    include: { modulos: { select: { moduloId: true, allowedRoles: true, modulo: { select: { codigo: true } } } } },
  });
  if (!sistema) throw new Error('Sistema base "Barbearia" nao encontrado.');
  log(`+ empresa ${EMPRESA.nome} (sistema base ${sistema.nome}, ${sistema.modulos.length} modulos)${sim()}`);
  if (!APLICAR) return null;

  return prisma.$transaction(async (tx) => {
    const company = await tx.company.create({
      data: { name: EMPRESA.nome, slug: EMPRESA.slug, plan: 'starter', status: 'active', sistemaBaseId: sistema.id },
    });
    for (const item of sistema.modulos) {
      await tx.companyModule.create({
        data: {
          companyId: company.id,
          moduloId: item.moduloId,
          isActive: true,
          allowedRoles: item.allowedRoles && item.allowedRoles.length ? item.allowedRoles : ['DONO_EMPRESA', 'FUNCIONARIO_EMPRESA'],
        },
      });
    }
    await tx.appointmentService.create({
      data: { companyId: company.id, name: 'Corte Tradicional', description: 'Servico de teste', durationMinutes: 30, price: 40, isActive: true },
    });
    return company.id;
  });
}

async function dono(companyId) {
  const senha = `Stella-${crypto.randomBytes(4).toString('hex')}`;
  const user = await prisma.user.findUnique({ where: { email: DONO.email }, select: { id: true } });
  log(`${user ? '~ senha nova para' : '+'} dono ${DONO.email}${sim()}`);
  if (!APLICAR) return null;

  const hash = await bcrypt.hash(senha, 10);
  const u = user
    ? await prisma.user.update({ where: { id: user.id }, data: { passwordHash: hash, isActive: true } })
    : await prisma.user.create({ data: { fullName: DONO.nome, email: DONO.email, passwordHash: hash, isActive: true } });
  const papel = await prisma.userRole.findFirst({ where: { userId: u.id, companyId }, select: { id: true } });
  if (!papel) await prisma.userRole.create({ data: { userId: u.id, role: 'DONO_EMPRESA', companyId } });
  return senha;
}

async function moduloStella(companyId) {
  let modulo = await prisma.modulo.findUnique({ where: { codigo: 'atendimento_ia' }, select: { id: true } });
  log(`${modulo ? '=' : '+'} modulo atendimento_ia no catalogo; + ligado so nesta empresa${sim()}`);
  if (!APLICAR) return;
  if (!modulo) {
    modulo = await prisma.modulo.create({
      data: {
        nome: 'Atendimento IA',
        codigo: 'atendimento_ia',
        descricao: 'Stella no WhatsApp: conversas, relatorio e chat com a assistente',
        icone: 'Bot',
        precoMensal: 0,
        isCore: false,
        status: 'active',
        nicho: 'barbearia',
        isPro: false,
        allowedRoles: ['DONO_EMPRESA'],
      },
      select: { id: true },
    });
  }
  await prisma.companyModule.upsert({
    where: { companyId_moduloId: { companyId, moduloId: modulo.id } },
    update: { isActive: true, allowedRoles: ['DONO_EMPRESA'] },
    create: { companyId, moduloId: modulo.id, isActive: true, allowedRoles: ['DONO_EMPRESA'] },
  });
}

async function opus(path, method, body) {
  const res = await fetch(`${OPUS_URL}${path}`, {
    method,
    headers: { authorization: `Bearer ${OPUS_TOKEN}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const texto = await res.text();
  if (!res.ok) throw new Error(`opus-agents ${method} ${path}: ${res.status} ${texto}`);
  return texto;
}

async function fichaStella(companyId) {
  if (!OPUS_TOKEN) {
    log('! OPUS_ADMIN_TOKEN vazio: ficha da Stella NAO gravada no opus-agents');
    return;
  }
  log(`+ ficha ${FICHA_SLUG} no opus-agents + importar servicos/equipe${sim()}`);
  if (!APLICAR) return;
  const ficha = {
    slug: FICHA_SLUG,
    name: EMPRESA.nome,
    business_hours: { 1: [], 2: [['09:00', '19:00']], 3: [['09:00', '19:00']], 4: [['09:00', '19:00']], 5: [['09:00', '19:00']], 6: [['09:00', '18:00']], 7: [] },
    knowledge_base: 'Barbearia ficticia para teste. Rua Exemplo, 100. Aceitamos Pix e cartao.',
    niche: 'barbearia',
    scheduling: false,
    booking_url: `${SITE}/agendar/${EMPRESA.slug}`,
    ibarber_company_id: companyId,
    owner_whatsapp: WHATSAPP_DONO,
  };
  await opus(`/admin/fichas/${FICHA_SLUG}`, 'PUT', ficha);
  log('  ' + (await opus(`/admin/fichas/${FICHA_SLUG}/importar-ibarber`, 'POST', {})));
}

async function main() {
  log(`\n${APLICAR ? '>> APLICANDO' : '>> SIMULACAO: nada sera gravado. Use --aplicar.'}\n`);
  const companyId = await empresa();
  if (!companyId) return log('\nNada foi gravado.');
  const senha = await dono(companyId);
  await moduloStella(companyId);
  await fichaStella(companyId);

  log('\n================ PRONTO ================');
  log(`Entrar no iBarber:   ${SITE}/login`);
  log(`  e-mail:            ${DONO.email}`);
  log(`  senha:             ${senha}`);
  log(`Tela da Stella:      ${SITE}/empresa/atendimento-ia`);
  log(`Link de agendamento: ${SITE}/agendar/${EMPRESA.slug}`);
  log(`Simular cliente:     ${OPUS_URL}/simulador  (cliente "${FICHA_SLUG}")`);
  log(`id da empresa:       ${companyId}`);
}

main()
  .catch((e) => {
    console.error('\nERRO:', e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
