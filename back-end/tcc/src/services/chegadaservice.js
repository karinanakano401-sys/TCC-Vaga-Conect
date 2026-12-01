// Liberação da chegada: fonte única da regra (back-end).
//
// "Cliente chegou" (a equipe gera o código de entrada) e "Confirmar presença"
// (o cliente digita esse código) seguem a MESMA condição:
//
//     agora >= hora - 20 min
//
// Reserva das 07:00 libera às 06:40 em ponto; 06:39:59 ainda não. Depois do
// horário continua liberada enquanto a reserva aguarda a chegada (Reservada,
// Tolerância ou Atraso); cancelada, concluída ou já ativa nunca libera.
//
// A comparação é em milissegundos UTC pelo relógio do servidor: não depende do
// fuso do navegador nem do banco (o Prisma grava e lê DateTime em UTC).

import { STATUS_AGUARDANDO_CHEGADA } from './ocupacaoservice.js'

export const ANTECEDENCIA_CHEGADA_MIN = 20
export const ANTECEDENCIA_CHEGADA_MS = ANTECEDENCIA_CHEGADA_MIN * 60 * 1000


// Instante em que a chegada passa a valer (ou null se a reserva não tem hora válida)
export function inicioDaChegada(hora) {
  const horaMs = new Date(hora).getTime()

  return isNaN(horaMs) ? null : new Date(horaMs - ANTECEDENCIA_CHEGADA_MS)
}


//   aguardando  a reserva está num status que aceita registrar a chegada
//   noHorario   o relógio já chegou aos 20 min de antecedência
//   liberada    as duas coisas juntas: os botões podem ser usados
//   liberadaEm  ISO do instante de liberação (o front agenda a troca do botão por ele)
export function janelaDeChegada(item, agora = new Date()) {
  const aguardando = STATUS_AGUARDANDO_CHEGADA.includes(item?.reserva?.status)
  const inicio = inicioDaChegada(item?.hora)

  // reserva antiga sem hora válida: sem horário para esperar
  const noHorario = inicio === null || new Date(agora).getTime() >= inicio.getTime()

  return {
    aguardando,
    noHorario,
    liberada: aguardando && noHorario,
    liberadaEm: inicio ? inicio.toISOString() : null,
    antecedenciaMin: ANTECEDENCIA_CHEGADA_MIN
  }
}
