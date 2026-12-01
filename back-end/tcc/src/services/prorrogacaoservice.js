// Adiamento da chegada ("prorrogação"): fonte única da verdade (back-end).
//
// O cliente pede para CHEGAR MAIS TARDE. A reserva inteira é deslocada para frente e a
// duração contratada é mantida:
//
//     chegada 07:30 + duração 2 h  ->  saída 09:30
//     adiar 1 h                    ->  chegada 08:30, saída 10:30
//
// O pedido NÃO muda a reserva. Ela só muda quando um funcionário ou administrador
// aprova, e a aprovação confere de novo a agenda da vaga (vaga travada, na mesma
// transação que grava o novo horário).
//
// Regras:
//   - só reserva 'Reservada' (aguardando a chegada), sem entrada registrada e com a
//     hora de chegada ainda no futuro. Quem já entrou, cancelou, concluiu ou está em
//     tolerância/atraso não adia (valem as regras de permanência e saída);
//   - adia de 30 em 30 minutos, de 30 min até 2 h;
//   - 1 pedido pendente por vez e 1 adiamento aprovado por reserva (a trava é aqui,
//     não no navegador); pedido recusado ou cancelado libera um novo;
//   - o valor pago não muda: a duração é a mesma e o preço é por hora de uso da vaga
//     (Vaga.preco), sem preço por faixa de horário. Nenhum pagamento nem reembolso
//     é criado ou alterado por aqui;
//   - conflito com outra reserva: o pedido não é aprovado. O funcionário recusa com
//     justificativa e o cliente vê o motivo. Nenhuma reserva de outra pessoa é mexida.
//
// ARMAZENAMENTO: sem tabela nova. Os pedidos (com o histórico de cada decisão) ficam
// em data/prorrogacoes.json, gravado de forma atômica (arquivo temporário + rename) e
// sempre dentro de uma fila, para um pedido não atropelar o outro. Na aprovação, o
// arquivo é gravado DENTRO da transação do banco: se a gravação falhar, o horário da
// reserva volta ao que era (nada parcial). Para trocar por uma tabela depois, só as
// funções ler()/gravar() precisam mudar.

import fs from 'node:fs/promises'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import prismaClient from '../prisma/index.js'
import { erroHttp, ehEquipe } from '../auth.js'
import { conferirPeriodoNaVaga } from './reservacliservice.js'

export const PASSO_MIN = 30
export const MAXIMO_MIN = 120

const FUSO = 'America/Sao_Paulo'
const ARQUIVO = process.env.PRORROGACOES_ARQUIVO
  || fileURLToPath(new URL('../../data/prorrogacoes.json', import.meta.url))


// =====================================================
// ARMAZENAMENTO (arquivo JSON + fila)
// =====================================================

let fila = Promise.resolve()

// Uma operação por vez: ler -> decidir -> gravar sem ninguém no meio
function exclusivo(tarefa) {
  const execucao = fila.then(tarefa)
  fila = execucao.catch(() => {})
  return execucao
}

async function ler() {
  let texto

  try {
    texto = await fs.readFile(ARQUIVO, 'utf8')
  } catch (erro) {
    if (erro.code === 'ENOENT') return []
    throw erro
  }

  if (!texto.trim()) return []

  // arquivo ilegível: melhor parar do que sobrescrever e perder o histórico
  const lista = JSON.parse(texto)

  if (!Array.isArray(lista)) throw new Error('prorrogacoes.json está em um formato inesperado.')

  return lista
}

async function gravar(lista) {
  await fs.mkdir(path.dirname(ARQUIVO), { recursive: true })

  const temporario = `${ARQUIVO}.${process.pid}.tmp`

  try {
    await fs.writeFile(temporario, JSON.stringify(lista, null, 2), 'utf8')
    await fs.rename(temporario, ARQUIVO)
  } catch (erro) {
    await fs.rm(temporario, { force: true }).catch(() => {})

    // o detalhe (caminho do arquivo etc.) fica só no log do servidor
    console.error('[prorrogacao] falha ao gravar o registro dos pedidos:', erro.message)
    throw erroHttp(500, 'Não foi possível salvar o pedido agora. Nada foi alterado. Tente novamente.')
  }
}


// =====================================================
// AJUDANTES
// =====================================================

function formatar(valor) {
  return new Date(valor).toLocaleString('pt-BR', {
    timeZone: FUSO,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

// 'YYYY-MM-DD' do dia no fuso do sistema
function diaNoFuso(valor) {
  return new Date(valor).toLocaleDateString('en-CA', { timeZone: FUSO })
}

function iso(valor) {
  return new Date(valor).toISOString()
}

const incluirReserva = {
  usuario: { select: { id: true, nome: true } },
  carro: { select: { placacarro: true, modelo: true } },
  reserva: { include: { vaga: { include: { estacionamento: { select: { id: true, nome: true } } } } } }
}

// Quem pode adiar: reserva aguardando chegada, sem entrada, chegada ainda no futuro.
// Devolve o motivo (texto) se não puder, ou null se puder.
function motivoDeNaoPoder(item, agora = new Date()) {
  const status = item.reserva?.status

  if (status === 'Cancelada') return 'Esta reserva foi cancelada.'
  if (status === 'Concluída') return 'Esta reserva já foi finalizada.'

  if (status === 'Ativa' || item.entradaEm) {
    return 'Você já entrou na vaga, então não é possível alterar o horário de chegada.'
  }

  if (status !== 'Reservada') {
    return 'O adiamento só vale antes do horário de chegada. Esta reserva já está em tolerância ou atraso.'
  }

  if (new Date(item.hora).getTime() <= agora.getTime()) {
    return 'O horário de chegada já começou. Só é possível adiar antes dele.'
  }

  if (!item.horaSaida) return 'Esta reserva não tem horário de saída definido.'

  return null
}

function mensagemDeConflito(conflito) {
  if (conflito?.tipo === 'margem_24h') {
    return 'A vaga tem outra reserva muito próxima desse novo horário (cada reserva protege a vaga por 24 horas antes do início).'
  }

  return `A vaga já está reservada por outra pessoa em parte desse período (ocupada até ${formatar(conflito.fim)}).`
}

// Tenta conferir o período na agenda da vaga e devolve o conflito (ou null).
// `cliente` pode ser o prisma ou uma transação.
async function acharConflito(cliente, item, novaHora, novaSaida) {
  try {
    await conferirPeriodoNaVaga(cliente, item, novaHora, novaSaida)
    return null
  } catch (erro) {
    if (erro.conflito) return erro.conflito
    throw erro
  }
}

function erroDeAdiamento(conflito) {
  const erro = erroHttp(409, `Não é possível adiar a chegada: ${mensagemDeConflito(conflito)}`)
  erro.conflito = conflito
  return erro
}

function calcular(item, minutos) {
  const duracaoMs = new Date(item.horaSaida).getTime() - new Date(item.hora).getTime()
  const novaHora = new Date(new Date(item.hora).getTime() + minutos * 60000)
  const novaSaida = new Date(novaHora.getTime() + duracaoMs)

  return { duracaoMs, novaHora, novaSaida }
}

function validarMinutos(minutos) {
  if (!Number.isInteger(minutos) || minutos <= 0) {
    throw erroHttp(400, 'Escolha um novo horário de chegada depois do atual.')
  }

  if (minutos % PASSO_MIN !== 0) {
    throw erroHttp(400, `O adiamento precisa ser em intervalos de ${PASSO_MIN} minutos.`)
  }

  if (minutos > MAXIMO_MIN) {
    throw erroHttp(400, `Você pode adiar a chegada em até ${MAXIMO_MIN / 60} horas.`)
  }
}

async function equipeLogada(auth) {
  if (!ehEquipe(auth)) throw erroHttp(403, 'Só funcionários e administradores podem decidir adiamentos.')

  const funcionario = await prismaClient.funcionario.findUnique({
    where: { id: auth.sub },
    select: { id: true, nome: true, fk_est: true }
  })

  if (!funcionario) throw erroHttp(401, 'Faça login para continuar.')

  return { ...funcionario, perfil: auth.perfil }
}

function conferirPatio(equipe, pedido) {
  if (pedido.fk_est !== equipe.fk_est) {
    throw erroHttp(403, 'Este pedido é de outro estacionamento.')
  }
}

function registrar(pedido, acao, quem, detalhe) {
  pedido.historico.push({ em: new Date().toISOString(), acao, por: quem, detalhe })
}

function quemCliente(auth, nome) {
  return { id: auth.sub, nome: nome || auth.nome || '', perfil: 'cliente' }
}

function quemEquipe(equipe) {
  return { id: equipe.id, nome: equipe.nome, perfil: equipe.perfil }
}


// =====================================================
// DETALHES PARA AS TELAS
// =====================================================

// Junta ao pedido os dados da reserva e, se ainda está pendente, confere AGORA se
// o pedido pode ser aprovado (situação da reserva e conflito com outras reservas).
async function detalhar(pedido) {
  const item = await prismaClient.reservaCli.findUnique({
    where: { id: pedido.fk_reservacli },
    include: incluirReserva
  })

  const resumo = {
    id: pedido.id,
    fk_reservacli: pedido.fk_reservacli,
    status: pedido.status,
    minutos: pedido.minutos,
    duracaoMinutos: pedido.duracaoMinutos,
    horaOriginal: pedido.horaOriginal,
    saidaOriginal: pedido.saidaOriginal,
    novaHora: pedido.novaHora,
    novaSaida: pedido.novaSaida,
    criadoEm: pedido.criadoEm,
    decididoEm: pedido.decididoEm || null,
    decididoPor: pedido.decididoPor || null,
    justificativa: pedido.justificativa || '',
    historico: pedido.historico,
    cliente: item?.usuario ? { id: item.usuario.id, nome: item.usuario.nome } : { id: pedido.fk_idCliente, nome: pedido.clienteNome || '' },
    veiculo: item?.carro ? { placa: item.carro.placacarro, modelo: item.carro.modelo } : null,
    vaga: item?.reserva?.vaga
      ? { numero: item.reserva.vaga.numero, tipo: item.reserva.vaga.tipo }
      : { numero: pedido.vagaNumero || '--', tipo: '' },
    estacionamento: item?.reserva?.vaga?.estacionamento?.nome || pedido.estacionamentoNome || '',
    situacaoReserva: item?.reserva?.status || 'Removida',
    horaAtual: item ? iso(item.hora) : null,
    saidaAtual: item?.horaSaida ? iso(item.horaSaida) : null,
    conflito: null,
    podeAprovar: false,
    bloqueio: null
  }

  if (pedido.status !== 'Pendente') return resumo

  if (!item) {
    resumo.bloqueio = 'A reserva deste pedido não existe mais.'
    return resumo
  }

  // a reserva mudou depois do pedido (outro ajuste, chegada, cancelamento...)
  if (iso(item.hora) !== pedido.horaOriginal || (item.horaSaida && iso(item.horaSaida) !== pedido.saidaOriginal)) {
    resumo.bloqueio = 'O horário da reserva mudou depois do pedido. Recuse o pedido para o cliente pedir de novo.'
    return resumo
  }

  const motivo = motivoDeNaoPoder(item)

  if (motivo) {
    resumo.bloqueio = motivo
    return resumo
  }

  const novaHora = new Date(pedido.novaHora)
  const novaSaida = new Date(pedido.novaSaida)

  const conflito = await acharConflito(prismaClient, item, novaHora, novaSaida)

  if (conflito) {
    const outra = await prismaClient.reservaCli.findUnique({
      where: { id: conflito.reservaCliId },
      include: { usuario: { select: { nome: true } }, reserva: { include: { vaga: true } } }
    })

    resumo.conflito = {
      tipo: conflito.tipo,
      mensagem: mensagemDeConflito(conflito),
      reservaCliId: conflito.reservaCliId,
      cliente: outra?.usuario?.nome || '',
      vaga: outra?.reserva?.vaga?.numero || '',
      inicio: conflito.inicio,
      fim: conflito.fim
    }
    resumo.bloqueio = 'Há conflito com outra reserva. Recuse o pedido explicando o motivo ao cliente.'
    return resumo
  }

  resumo.podeAprovar = true
  return resumo
}


// =====================================================
// CLIENTE
// =====================================================

// Quais horários de chegada o cliente pode escolher agora, já com a saída calculada
// e se a vaga fica livre em cada um (mesma regra do servidor na hora de pedir).
export async function opcoes(reservaCliId, auth) {
  if (auth?.perfil !== 'cliente') throw erroHttp(403, 'Só o cliente dono da reserva vê as opções de adiamento.')

  const item = await prismaClient.reservaCli.findUnique({
    where: { id: reservaCliId },
    include: { reserva: true }
  })

  if (!item) throw erroHttp(404, 'Reserva de cliente não encontrada.')
  if (item.fk_idCliente !== auth.sub) throw erroHttp(403, 'Esta reserva pertence a outra pessoa.')

  const base = {
    passoMinutos: PASSO_MIN,
    maximoMinutos: MAXIMO_MIN,
    horaAtual: iso(item.hora),
    saidaAtual: item.horaSaida ? iso(item.horaSaida) : null
  }

  const naoPode = motivoDeNaoPoder(item)

  if (naoPode) return { ...base, elegivel: false, motivo: naoPode, opcoes: [] }

  const lista = await ler()
  const aberto = lista.find((p) => p.fk_reservacli === item.id && ['Pendente', 'Aprovada'].includes(p.status))

  if (aberto) {
    return {
      ...base,
      elegivel: false,
      motivo: aberto.status === 'Pendente'
        ? 'Você já tem um pedido de adiamento aguardando aprovação.'
        : 'A chegada desta reserva já foi adiada uma vez. Cada reserva pode ser adiada apenas uma vez.',
      opcoes: []
    }
  }

  const resultado = []

  for (let minutos = PASSO_MIN; minutos <= MAXIMO_MIN; minutos += PASSO_MIN) {
    const { novaHora, novaSaida } = calcular(item, minutos)
    const conflito = await acharConflito(prismaClient, item, novaHora, novaSaida)

    resultado.push({
      minutos,
      novaHora: iso(novaHora),
      novaSaida: iso(novaSaida),
      disponivel: !conflito,
      motivo: conflito ? mensagemDeConflito(conflito) : null
    })
  }

  return { ...base, elegivel: true, motivo: null, opcoes: resultado }
}


export async function solicitar(dados, auth) {
  if (auth?.perfil !== 'cliente') throw erroHttp(403, 'Só o cliente dono da reserva pode pedir o adiamento da chegada.')

  const reservaCliId = String(dados?.fk_reservacli || '')
  const novaHoraPedida = new Date(dados?.novaHora)

  if (!reservaCliId) throw erroHttp(400, 'Informe a reserva.')
  if (!dados?.novaHora || isNaN(novaHoraPedida.getTime())) throw erroHttp(400, 'Escolha o novo horário de chegada.')

  return exclusivo(async () => {
    const lista = await ler()

    const item = await prismaClient.reservaCli.findUnique({
      where: { id: reservaCliId },
      include: incluirReserva
    })

    if (!item) throw erroHttp(404, 'Reserva de cliente não encontrada.')
    if (item.fk_idCliente !== auth.sub) throw erroHttp(403, 'Esta reserva pertence a outra pessoa.')

    const naoPode = motivoDeNaoPoder(item)

    if (naoPode) throw erroHttp(409, naoPode)

    const aberto = lista.find((p) => p.fk_reservacli === item.id && ['Pendente', 'Aprovada'].includes(p.status))

    if (aberto?.status === 'Pendente') {
      throw erroHttp(409, 'Você já tem um pedido de adiamento aguardando aprovação.')
    }

    if (aberto?.status === 'Aprovada') {
      throw erroHttp(409, 'A chegada desta reserva já foi adiada uma vez. Cada reserva pode ser adiada apenas uma vez.')
    }

    const minutos = (novaHoraPedida.getTime() - new Date(item.hora).getTime()) / 60000

    validarMinutos(minutos)

    const { duracaoMs, novaHora, novaSaida } = calcular(item, minutos)

    // aviso imediato: não adianta enviar um pedido que já não cabe na vaga.
    // (A decisão final confere de novo, com a vaga travada.)
    const conflito = await acharConflito(prismaClient, item, novaHora, novaSaida)

    if (conflito) throw erroDeAdiamento(conflito)

    const agora = new Date().toISOString()
    const quem = quemCliente(auth, item.usuario?.nome)

    const pedido = {
      id: crypto.randomUUID(),
      fk_reservacli: item.id,
      fk_idCliente: item.fk_idCliente,
      fk_est: item.reserva.vaga.fk_est,
      fk_vaga: item.reserva.fk_vaga,
      status: 'Pendente',
      minutos,
      duracaoMinutos: Math.round(duracaoMs / 60000),
      horaOriginal: iso(item.hora),
      saidaOriginal: iso(item.horaSaida),
      novaHora: iso(novaHora),
      novaSaida: iso(novaSaida),
      criadoEm: agora,
      decididoEm: null,
      decididoPor: null,
      justificativa: '',
      clienteNome: item.usuario?.nome || '',
      vagaNumero: item.reserva.vaga.numero,
      estacionamentoNome: item.reserva.vaga.estacionamento?.nome || '',
      historico: []
    }

    registrar(
      pedido,
      'solicitado',
      quem,
      `Chegada de ${formatar(item.hora)} para ${formatar(novaHora)}; saída de ${formatar(item.horaSaida)} para ${formatar(novaSaida)}.`
    )

    lista.push(pedido)
    await gravar(lista)

    return detalhar(pedido)
  })
}


export async function cancelarPedido(id, auth) {
  if (auth?.perfil !== 'cliente') throw erroHttp(403, 'Só o cliente que fez o pedido pode cancelá-lo.')

  return exclusivo(async () => {
    const lista = await ler()
    const pedido = lista.find((p) => p.id === id)

    if (!pedido) throw erroHttp(404, 'Pedido não encontrado.')
    if (pedido.fk_idCliente !== auth.sub) throw erroHttp(403, 'Este pedido pertence a outra pessoa.')
    if (pedido.status !== 'Pendente') throw erroHttp(409, 'Este pedido já foi respondido e não pode mais ser cancelado.')

    pedido.status = 'Cancelada'
    pedido.decididoEm = new Date().toISOString()
    pedido.decididoPor = quemCliente(auth, pedido.clienteNome)
    registrar(pedido, 'cancelado pelo cliente', pedido.decididoPor, 'Pedido cancelado antes da decisão do pátio.')

    await gravar(lista)

    return detalhar(pedido)
  })
}


// =====================================================
// LISTAR (cliente: os dele · equipe: os do próprio pátio)
// =====================================================

export async function listar(auth, filtros = {}) {
  let lista = await ler()

  if (ehEquipe(auth)) {
    const equipe = await equipeLogada(auth)
    lista = lista.filter((p) => p.fk_est === equipe.fk_est)
  } else if (auth?.perfil === 'cliente') {
    lista = lista.filter((p) => p.fk_idCliente === auth.sub)
  } else {
    throw erroHttp(403, 'Você não tem permissão para ver os pedidos.')
  }

  if (filtros.status) lista = lista.filter((p) => p.status === filtros.status)
  if (filtros.fk_reservacli) lista = lista.filter((p) => p.fk_reservacli === filtros.fk_reservacli)

  lista.sort((a, b) => new Date(b.criadoEm) - new Date(a.criadoEm))

  return Promise.all(lista.map(detalhar))
}


// =====================================================
// EQUIPE: APROVAR / RECUSAR
// =====================================================

export async function aprovar(id, auth) {
  const equipe = await equipeLogada(auth)

  return exclusivo(async () => {
    const lista = await ler()
    const pedido = lista.find((p) => p.id === id)

    if (!pedido) throw erroHttp(404, 'Pedido não encontrado.')

    conferirPatio(equipe, pedido)

    if (pedido.status !== 'Pendente') {
      throw erroHttp(409, `Este pedido já foi ${pedido.status === 'Aprovada' ? 'aprovado' : pedido.status === 'Recusada' ? 'recusado' : 'cancelado'} e não pode ser processado de novo.`)
    }

    const novaHora = new Date(pedido.novaHora)
    const novaSaida = new Date(pedido.novaSaida)

    // Tudo ou nada: trava da vaga, conferência, novo horário e registro do pedido.
    // Qualquer falha desfaz o horário da reserva.
    await prismaClient.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Vaga" WHERE id = ${pedido.fk_vaga} FOR UPDATE`

      const atual = await tx.reservaCli.findUnique({
        where: { id: pedido.fk_reservacli },
        include: { reserva: true }
      })

      if (!atual) throw erroHttp(404, 'A reserva deste pedido não existe mais.')

      if (atual.reserva.fk_vaga !== pedido.fk_vaga) {
        throw erroHttp(409, 'A reserva mudou de vaga depois do pedido. Recuse o pedido para o cliente pedir de novo.')
      }

      if (iso(atual.hora) !== pedido.horaOriginal || iso(atual.horaSaida) !== pedido.saidaOriginal) {
        throw erroHttp(409, 'O horário da reserva mudou depois do pedido. Recuse o pedido para o cliente pedir de novo.')
      }

      const naoPode = motivoDeNaoPoder(atual)

      if (naoPode) throw erroHttp(409, naoPode)

      const conflito = await acharConflito(tx, atual, novaHora, novaSaida)

      if (conflito) throw erroDeAdiamento(conflito)

      const dadosNovos = { hora: novaHora, horaSaida: novaSaida }

      // o campo "data" guarda o dia da chegada: acompanha se o adiamento virar o dia
      if (diaNoFuso(novaHora) !== diaNoFuso(atual.hora)) {
        dadosNovos.data = new Date(diaNoFuso(novaHora))
      }

      await tx.reservaCli.update({ where: { id: atual.id }, data: dadosNovos })

      pedido.status = 'Aprovada'
      pedido.decididoEm = new Date().toISOString()
      pedido.decididoPor = quemEquipe(equipe)
      pedido.justificativa = ''
      registrar(
        pedido,
        'aprovado',
        pedido.decididoPor,
        `Chegada alterada de ${formatar(atual.hora)} para ${formatar(novaHora)}; saída de ${formatar(atual.horaSaida)} para ${formatar(novaSaida)}.`
      )

      // por último: se não gravar, a transação inteira é desfeita
      await gravar(lista)
    })

    return detalhar(pedido)
  })
}


export async function recusar(id, dados, auth) {
  const equipe = await equipeLogada(auth)
  const justificativa = String(dados?.justificativa || '').trim()

  if (justificativa.length < 5) {
    throw erroHttp(400, 'Escreva a justificativa da recusa (mínimo de 5 caracteres). O cliente vai lê-la.')
  }

  if (justificativa.length > 300) {
    throw erroHttp(400, 'A justificativa pode ter no máximo 300 caracteres.')
  }

  return exclusivo(async () => {
    const lista = await ler()
    const pedido = lista.find((p) => p.id === id)

    if (!pedido) throw erroHttp(404, 'Pedido não encontrado.')

    conferirPatio(equipe, pedido)

    if (pedido.status !== 'Pendente') {
      throw erroHttp(409, `Este pedido já foi ${pedido.status === 'Aprovada' ? 'aprovado' : pedido.status === 'Recusada' ? 'recusado' : 'cancelado'} e não pode ser processado de novo.`)
    }

    pedido.status = 'Recusada'
    pedido.decididoEm = new Date().toISOString()
    pedido.decididoPor = quemEquipe(equipe)
    pedido.justificativa = justificativa
    registrar(pedido, 'recusado', pedido.decididoPor, justificativa)

    await gravar(lista)

    return detalhar(pedido)
  })
}
