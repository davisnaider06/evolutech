/**
 * Liga o modulo "Atendimento IA" (a Stella, secretaria de WhatsApp da Opus) em UMA empresa.
 *
 * POR QUE FICA FORA DO SISTEMA BASE
 * O /auth/me soma os modulos do sistema base aos da empresa. Se o modulo entrasse
 * em barbearia-modulos.js, toda barbearia veria o menu, mesmo sem ter contratado a
 * Stella. Aqui ele so existe para quem foi ligado de proposito.
 *
 * O QUE ELE FAZ
 * 1. Cria o modulo no catalogo, se ainda nao existir (codigo atendimento_ia).
 * 2. Liga o modulo para a empresa (empresa_modulos), so para o dono.
 * Nao toca em cliente, agendamento, servico, equipe nem pagamento.
 *
 * USO
 *   node prisma/ativar-atendimento-ia.js --empresa slug             simula
 *   node prisma/ativar-atendimento-ia.js --empresa slug --aplicar   grava
 *   node prisma/ativar-atendimento-ia.js --empresa slug --desligar --aplicar
 *
 * Depois, na Opus: ficha da Stella com ibarber_company_id = id impresso abaixo.
 */
require('dotenv/config');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const APLICAR = process.argv.includes('--aplicar');
const DESLIGAR = process.argv.includes('--desligar');
const idx = process.argv.indexOf('--empresa');
const SLUG = idx > -1 ? process.argv[idx + 1] : '';

const MODULO = {
  codigo: 'atendimento_ia',
  nome: 'Atendimento IA',
  descricao: 'Stella no WhatsApp: conversas, relatorio e chat com a assistente',
  icone: 'Bot',
  preco: 0, // cobrado no pacote da Opus, fora da mensalidade do iBarber
};

const log = (...a) => console.log(...a);
const marca = () => (APLICAR ? '' : '   (simulacao)');

async function main() {
  if (!SLUG) throw new Error('Informe --empresa <slug>.');
  log(`\n${APLICAR ? '>> APLICANDO' : '>> SIMULACAO: nada sera gravado. Use --aplicar.'}\n`);

  const empresa = await prisma.company.findUnique({ where: { slug: SLUG }, select: { id: true, name: true, slug: true } });
  if (!empresa) throw new Error(`Empresa "${SLUG}" nao encontrada.`);
  log(`Empresa: ${empresa.name} (${empresa.slug})`);
  log(`ibarber_company_id para a ficha da Stella: ${empresa.id}\n`);

  let modulo = await prisma.modulo.findUnique({ where: { codigo: MODULO.codigo }, select: { id: true } });
  if (!modulo) {
    log(`  + modulo no catalogo: ${MODULO.codigo}${marca()}`);
    if (APLICAR) {
      modulo = await prisma.modulo.create({
        data: {
          nome: MODULO.nome,
          codigo: MODULO.codigo,
          descricao: MODULO.descricao,
          icone: MODULO.icone,
          precoMensal: MODULO.preco,
          isCore: false,
          status: 'active',
          nicho: 'barbearia',
          isPro: false,
          allowedRoles: ['DONO_EMPRESA'],
        },
        select: { id: true },
      });
    }
  } else {
    log(`  = modulo ${MODULO.codigo} ja existe no catalogo`);
  }

  log(`  ${DESLIGAR ? '-' : '+'} empresa_modulos: ${MODULO.codigo} ${DESLIGAR ? 'desligado' : 'ligado (so dono)'}${marca()}`);
  if (APLICAR && modulo) {
    await prisma.companyModule.upsert({
      where: { companyId_moduloId: { companyId: empresa.id, moduloId: modulo.id } },
      update: { isActive: !DESLIGAR, allowedRoles: ['DONO_EMPRESA'] },
      create: { companyId: empresa.id, moduloId: modulo.id, isActive: !DESLIGAR, allowedRoles: ['DONO_EMPRESA'] },
    });
  }
  log(APLICAR ? '\nFeito.' : '\nNada foi gravado.');
}

main()
  .catch((e) => {
    console.error('\nERRO:', e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
