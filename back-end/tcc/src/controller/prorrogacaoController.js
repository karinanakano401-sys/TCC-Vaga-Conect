import express from 'express'
import * as prorrogacaoService from '../services/prorrogacaoservice.js'
import { autenticar, soCliente, soEquipe, responderErro } from '../permissoes.js'

const router = express.Router()

// Adiamento da chegada: o cliente pede, funcionário/administrador decide.
router.use(autenticar)


function responder(res, status, dados) {
  res.status(status).json(dados)
}


// Cliente: os pedidos dele. Equipe: os do próprio pátio. Filtros: status, fk_reservacli
router.get('/', async (req, res) => {
  try {
    const lista = await prorrogacaoService.listar(req.auth, {
      status: req.query.status ? String(req.query.status) : undefined,
      fk_reservacli: req.query.fk_reservacli ? String(req.query.fk_reservacli) : undefined
    })
    responder(res, 200, lista)
  } catch (error) {
    responderErro(res, error, 500)
  }
})


// Cliente: horários que ele pode escolher para a reserva (com a saída já calculada)
router.get('/opcoes/:reservaCliId', soCliente, async (req, res) => {
  try {
    responder(res, 200, await prorrogacaoService.opcoes(req.params.reservaCliId, req.auth))
  } catch (error) {
    responderErro(res, error, 400)
  }
})


// Cliente: pede para adiar a chegada. A reserva só muda quando o pátio aprovar.
router.post('/', soCliente, async (req, res) => {
  try {
    responder(res, 201, await prorrogacaoService.solicitar(req.body, req.auth))
  } catch (error) {
    if (error.conflito) {
      return res.status(error.status || 409).json({ erro: error.message, conflito: { tipo: error.conflito.tipo } })
    }

    responderErro(res, error, 400)
  }
})


router.post('/:id/cancelar', soCliente, async (req, res) => {
  try {
    responder(res, 200, await prorrogacaoService.cancelarPedido(req.params.id, req.auth))
  } catch (error) {
    responderErro(res, error, 400)
  }
})


// Equipe: aprova (confere a vaga de novo, tudo numa transação)
router.post('/:id/aprovar', soEquipe, async (req, res) => {
  try {
    responder(res, 200, await prorrogacaoService.aprovar(req.params.id, req.auth))
  } catch (error) {
    if (error.conflito) {
      return res.status(error.status || 409).json({ erro: error.message, conflito: { tipo: error.conflito.tipo } })
    }

    responderErro(res, error, 400)
  }
})


// Equipe: recusa com justificativa obrigatória (o cliente vê o motivo)
router.post('/:id/recusar', soEquipe, async (req, res) => {
  try {
    responder(res, 200, await prorrogacaoService.recusar(req.params.id, req.body, req.auth))
  } catch (error) {
    responderErro(res, error, 400)
  }
})

export default router
