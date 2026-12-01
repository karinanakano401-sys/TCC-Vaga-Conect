import prismaClient from '../prisma/index.js'
import { processarAtrasos } from './atrasoservice.js'
import { janelaDeChegada } from './chegadaservice.js'
import { erroHttp } from '../auth.js'


export async function criarReserva(dados) {
  const reserva = await prismaClient.reserva.create({
    data: {
      status:  dados.status,
      fk_vaga: dados.fk_vaga,
    }
  })
  return reserva
}


export async function listarReservas() {
  await processarAtrasos()
  const reservas = await prismaClient.reserva.findMany({
    include: {
      vaga: { include: { estacionamento: true } },
      reservasCli: { include: { usuario: { omit: { senha: true } } } }
    }
  })
  return reservas
}


export async function buscarReservaPorId(id) {
  await processarAtrasos()
  const reserva = await prismaClient.reserva.findUnique({
    where: { id },
    include: {
      vaga: { include: { estacionamento: true } },
      reservasCli: { include: { usuario: { omit: { senha: true } } } }
    }
  })
  return reserva
}


// Marcar 'Ativa' por aqui também é registrar a chegada: vale a mesma janela
// de "Cliente chegou" / "Confirmar presença" (20 min antes do horário).
async function conferirAtivacao(id, dados) {
  if (dados.status !== 'Ativa') return

  const atual = await prismaClient.reserva.findUnique({
    where: { id },
    select: { status: true, reservasCli: { select: { hora: true }, take: 1 } }
  })

  if (!atual || atual.status === 'Ativa') return

  const janela = janelaDeChegada({ hora: atual.reservasCli[0]?.hora, reserva: { status: atual.status } })

  if (!janela.liberada) {
    throw erroHttp(409, `A chegada só pode ser registrada em reserva aguardando o cliente, a partir de ${janela.antecedenciaMin} minutos antes do horário agendado.`)
  }
}


export async function atualizarReserva(id, dados) {
  await conferirAtivacao(id, dados)

  const reserva = await prismaClient.reserva.update({
    where: { id },
    data: {
      status:  dados.status,
      fk_vaga: dados.fk_vaga,
    }
  })
  return reserva
}


export async function deletarReserva(id) {
  await prismaClient.reserva.delete({
    where: { id }
  })
}