/* =====================================================
   VagaConnect · Prorrogações (adiamento da chegada)
   Administrador e funcionário usam este mesmo arquivo.

   O cliente pede para CHEGAR MAIS TARDE: a reserva inteira
   se desloca para frente e a duração contratada fica igual
   (a saída é recalculada). Esta tela lista os pedidos do
   pátio e permite:

     Aprovar   confere a vaga de novo e grava o novo horário
               (no servidor, numa única transação).
     Recusar   exige uma justificativa; o cliente a lê na tela
               de reservas. Serve também para conflitos: nenhuma
               reserva de outra pessoa é alterada.
     Analisar  mostra o pedido, o conflito e o histórico.

   Quem decide e quando fica registrado no servidor.
===================================================== */


// =====================================================
// CONFIGURAÇÃO
// =====================================================


// O sessao.js já define API; se não definir, cai no padrão.
const api = (typeof API !== "undefined") ? API : "http://localhost:3333";

// A tela do funcionário define window.PERFIL_PRORROGACOES = "funcionario".
const PERFIL = window.PERFIL_PRORROGACOES || "admin";


const funcionario = (typeof exigirLogin === "function")
    ? exigirLogin(PERFIL, "../../Base/HTML/OpçãoLogin.html")
    : JSON.parse(localStorage.getItem("funcionarioLogado") || "null");


if(!funcionario){

    // exigirLogin já redirecionou
    throw new Error("sem sessão");

}


let pedidos = [];   // pedidos de adiamento do pátio (vêm do servidor)



// =====================================================
// ELEMENTOS
// =====================================================


const linhas         = document.getElementById("linhas");

const contagem       = document.getElementById("contagem");

const filtroStatus   = document.getElementById("filtroStatus");

const busca          = document.getElementById("busca");

const btnAtualizar   = document.getElementById("btnAtualizar");

const menuButton     = document.getElementById("menuButton");

const sidebar        = document.getElementById("sidebar");


const totalPendentes = document.getElementById("totalPendentes");

const totalAprovadas = document.getElementById("totalAprovadas");

const totalRecusadas = document.getElementById("totalRecusadas");

const totalHoras     = document.getElementById("totalHoras");



// =====================================================
// PERFIL NA SIDEBAR
// =====================================================


(function mostrarPerfil(){

    const nome = funcionario.nome || "Funcionário";

    document.getElementById("nomeFuncionario").textContent = nome;

    document.getElementById("inicialFuncionario").textContent = nome.charAt(0).toUpperCase();

    document.getElementById("cargoFuncionario").textContent = funcionario.cargo || PERFIL;

})();



// =====================================================
// AJUDANTES
// =====================================================


function esc(texto){

    return String(texto == null ? "" : texto)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

}


function mostrarDataHora(texto){

    if(!texto) return "--";

    const data = new Date(texto);

    if(isNaN(data)) return "--";

    const dia    = String(data.getDate()).padStart(2, "0");

    const mes    = String(data.getMonth() + 1).padStart(2, "0");

    const hora   = String(data.getHours()).padStart(2, "0");

    const minuto = String(data.getMinutes()).padStart(2, "0");

    return `${dia}/${mes} ${hora}:${minuto}`;

}


function textoDuracao(min){

    min = Number(min || 0);

    const h = Math.floor(min / 60);

    const m = min % 60;

    if(h === 0) return m + " min";

    return m === 0 ? h + " h" : h + " h " + m + " min";

}


function ehHoje(texto){

    if(!texto) return false;

    return new Date(texto).toDateString() === new Date().toDateString();

}


function pedidoPorId(id){

    return pedidos.find(item => item.id === id) || null;

}



// =====================================================
// CARREGAR OS DADOS
// =====================================================


async function carregar(){

    btnAtualizar.classList.add("girando");

    try {

        const resposta = await fetch(api + "/prorrogacao");

        const lista = await resposta.json();

        if(!resposta.ok) throw new Error(lista.erro || "Erro ao carregar os pedidos");

        pedidos = lista;

        render();

    } catch (error) {

        const texto = error.message === "Failed to fetch"
            ? "Não foi possível carregar. Verifique se o servidor está ligado."
            : (error.message || "Não foi possível carregar. Verifique se o servidor está ligado.");

        linhas.innerHTML = `<tr><td colspan="9" class="vazio">${esc(texto)}</td></tr>`;

        contagem.textContent = "Erro ao carregar";

    } finally {

        btnAtualizar.classList.remove("girando");

    }

}



// =====================================================
// AÇÕES
// (a decisão e todas as conferências são do servidor)
// =====================================================


async function enviarDecisao(id, acao, corpo){

    const resposta = await fetch(api + "/prorrogacao/" + encodeURIComponent(id) + "/" + acao, {

        method: "POST",

        headers: { "Content-Type": "application/json" },

        body: JSON.stringify(corpo || {})

    });

    let retorno = {};

    try { retorno = await resposta.json(); } catch (erro) { /* resposta sem corpo */ }

    if(!resposta.ok) throw new Error(retorno.erro || "Não foi possível concluir a operação.");

    return retorno;

}


async function aprovar(id){

    const pedido = pedidoPorId(id);

    if(!pedido) return;


    const ok = await confirmar({

        tom:     "azul",

        titulo:  "Aprovar o adiamento?",

        texto:   `${pedido.cliente.nome} passa a chegar em ${mostrarDataHora(pedido.novaHora)} ` +
                 `(antes ${mostrarDataHora(pedido.horaOriginal)}) e sai em ${mostrarDataHora(pedido.novaSaida)}. ` +
                 `A duração de ${textoDuracao(pedido.duracaoMinutos)} continua igual. ` +
                 `A vaga é conferida de novo antes de salvar.`,

        nao:     "Voltar",

        sim:     "Aprovar"

    });

    if(!ok) return;


    try {

        await enviarDecisao(id, "aprovar");

        aviso(

            "sucesso",

            "Adiamento aprovado",

            `Chegada em ${mostrarDataHora(pedido.novaHora)} e saída em ${mostrarDataHora(pedido.novaSaida)}.`

        );

    } catch (error) {

        aviso("erro", "Não deu para aprovar", error.message);

    }

    await carregar();

}


async function recusar(id){

    const pedido = pedidoPorId(id);

    if(!pedido) return;


    // com conflito, já sugere o motivo (o funcionário pode editar)
    const sugestao = pedido.conflito
        ? "A vaga já está reservada por outra pessoa nesse período, então não conseguimos adiar a sua chegada para esse horário."
        : "";


    const justificativa = await pedirJustificativa(pedido, sugestao);

    if(justificativa === null) return;


    try {

        await enviarDecisao(id, "recusar", { justificativa: justificativa });

        aviso("aviso", "Pedido recusado", "O cliente vê o motivo na tela de reservas. A reserva continua no horário original.");

    } catch (error) {

        aviso("erro", "Não deu para recusar", error.message);

    }

    await carregar();

}


function analisar(id){

    const pedido = pedidoPorId(id);

    if(pedido) mostrarDetalhes(pedido);

}


window.aprovar  = aprovar;

window.recusar  = recusar;

window.analisar = analisar;



// =====================================================
// DESENHAR A TABELA
// =====================================================


function celulaSituacao(pedido){

    const reserva = `<span class="sit-reserva">Reserva: ${esc(pedido.situacaoReserva)}</span>`;

    if(pedido.status !== "Pendente") return reserva;

    if(pedido.conflito){

        return `
            <span class="sit conflito" title="${esc(pedido.conflito.mensagem)}">
                Conflito com ${esc(pedido.conflito.cliente || "outra reserva")}
                ${pedido.conflito.vaga ? "· vaga " + esc(pedido.conflito.vaga) : ""}
            </span>
            ${reserva}`;

    }

    if(pedido.bloqueio){

        return `<span class="sit bloqueado" title="${esc(pedido.bloqueio)}">Não pode ser aprovado</span>${reserva}`;

    }

    return `<span class="sit livre">Sem conflito</span>${reserva}`;

}


function celulaDecisao(pedido){

    if(pedido.status === "Pendente") return `<span class="sem-acao">aguardando</span>`;

    const quem = pedido.decididoPor
        ? `${esc(pedido.decididoPor.nome)} · ${mostrarDataHora(pedido.decididoEm)}`
        : mostrarDataHora(pedido.decididoEm);

    return `<small class="decisao">${quem}</small>` +
           (pedido.justificativa ? `<small class="decisao just">${esc(pedido.justificativa)}</small>` : "");

}


function render(){

    const status = filtroStatus.value;

    const texto  = busca.value.trim().toLowerCase();


    const filtrados = pedidos.filter(pedido => {

        const procura = `
            ${pedido.cliente.nome}
            ${pedido.vaga.numero}
            ${pedido.estacionamento}
            ${pedido.veiculo ? pedido.veiculo.placa : ""}
        `.toLowerCase();

        return (!status || pedido.status === status) && procura.includes(texto);

    });


    atualizarResumo();


    if(filtrados.length === 0){

        linhas.innerHTML = `<tr><td colspan="9" class="vazio">Nenhum pedido por aqui</td></tr>`;

        contagem.textContent = "0 pedidos";

        return;

    }


    linhas.innerHTML = filtrados.map(pedido => {

        const aberto = pedido.status === "Pendente";

        const pode   = aberto && pedido.podeAprovar;

        const rotulo = pedido.status === "Cancelada" ? "Cancelada pelo cliente" : pedido.status;


        return `
        <tr>

            <td class="quando">${mostrarDataHora(pedido.criadoEm)}</td>

            <td class="cliente">
                <div class="av-linha">${(typeof Avatar !== "undefined") ? Avatar.tag({ nome: pedido.cliente.nome }) : ""}<div><strong>${esc(pedido.cliente.nome)}</strong>
                <small>${pedido.veiculo ? esc(pedido.veiculo.placa) : "sem veículo"}</small></div></div>
            </td>

            <td class="vaga"><b>${esc(pedido.vaga.numero)}</b><small class="est">${esc(pedido.estacionamento)}</small></td>

            <td class="hora">
                <span class="de">${mostrarDataHora(pedido.horaOriginal)}</span>
                <span class="para">→ ${mostrarDataHora(pedido.novaHora)}</span>
                <small class="mais">+${textoDuracao(pedido.minutos)}</small>
            </td>

            <td class="nova-saida">
                <span class="de">${mostrarDataHora(pedido.saidaOriginal)}</span>
                <span class="para">→ ${mostrarDataHora(pedido.novaSaida)}</span>
            </td>

            <td class="duracao">${textoDuracao(pedido.duracaoMinutos)}</td>

            <td class="situacao">${celulaSituacao(pedido)}</td>

            <td>
                <span class="status ${pedido.status.toLowerCase()}">${esc(rotulo)}</span>
                ${celulaDecisao(pedido)}
            </td>

            <td class="row-actions">
                ${aberto ? `
                    <button class="aprovar" onclick="aprovar('${pedido.id}')" ${pode ? "" : "disabled"}
                        title="${pode ? "" : esc(pedido.bloqueio || "")}">Aprovar</button>
                    <button class="recusar" onclick="recusar('${pedido.id}')">Recusar</button>
                ` : ""}
                <button class="analisar" onclick="analisar('${pedido.id}')">Analisar</button>
            </td>

        </tr>`;

    }).join("");


    contagem.textContent = `${filtrados.length} de ${pedidos.length} pedidos`;

}


function atualizarResumo(){

    const pendentes = pedidos.filter(p => p.status === "Pendente");

    totalPendentes.textContent = pendentes.length;

    totalAprovadas.textContent = pedidos.filter(p => p.status === "Aprovada" && ehHoje(p.decididoEm)).length;

    totalRecusadas.textContent = pedidos.filter(p => p.status === "Recusada" && ehHoje(p.decididoEm)).length;

    // formato curto (2h30) para caber no cartão do resumo
    const minutosPendentes = pendentes.reduce((soma, p) => soma + Number(p.minutos || 0), 0);

    totalHoras.textContent = minutosPendentes < 60
        ? minutosPendentes + " min"
        : Math.floor(minutosPendentes / 60) + "h" + (minutosPendentes % 60 ? String(minutosPendentes % 60).padStart(2, "0") : "");

}



// =====================================================
// EVENTOS
// =====================================================


filtroStatus.addEventListener("change", render);

busca.addEventListener("input", render);

btnAtualizar.addEventListener("click", carregar);


if(menuButton){

    menuButton.addEventListener("click", () => sidebar.classList.toggle("open"));

    document.addEventListener("click", (evento) => {

        if(window.innerWidth <= 850

            && !sidebar.contains(evento.target)

            && !evento.target.closest("#menuButton")){

            sidebar.classList.remove("open");

        }

    });

}


document.getElementById("btnSair").addEventListener("click", async (evento) => {

    evento.preventDefault();

    const ok = await confirmar({

        tom:    "azul",

        titulo: "Sair da sua conta?",

        texto:  "Você volta para a tela inicial do VagaConnect.",

        nao:    "Ficar",

        sim:    "Sair"

    });

    if(ok){

        if(typeof sair === "function") sair("../../Base/HTML/Abertura.html");

        else window.location.href = "../../Base/HTML/Abertura.html";

    }

});



// atualiza sozinho a cada 30 segundos
setInterval(carregar, 30000);


carregar();




/* =====================================================
   JANELA DE CONFIRMAÇÃO E AVISOS
   (mesmo visual das outras telas)
===================================================== */

function estilosDaJanela(){

    const css = document.createElement("style");

    css.textContent = `
    .vc-fundo{
        position:fixed; inset:0; z-index:10000;
        display:grid; place-items:center; padding:20px;
        background:rgba(3,11,22,.74); backdrop-filter:blur(4px);
        opacity:0; transition:opacity .18s ease;
        font-family:'Poppins',sans-serif;
    }
    .vc-fundo.on{ opacity:1; }
    .vc-modal{
        width:min(360px,100%); padding:22px;
        border:1px solid rgba(120,170,220,.2);
        border-top:2px solid var(--c);
        background:#071426;
        box-shadow:0 28px 60px rgba(0,0,0,.6);
        color:#e9f2fc; text-align:center;
        transform:translateY(10px); transition:transform .2s ease;
    }
    .vc-fundo.on .vc-modal{ transform:none; }
    .vc-modal h3{ font-size:16px; font-weight:600; margin:0 0 6px; }
    .vc-modal p{ color:#93aec9; font-size:12.5px; line-height:1.55; margin:0 0 18px; }
    .vc-botoes{ display:grid; grid-template-columns:1fr 1fr; gap:9px; }
    .vc-botoes button{
        height:42px; border-radius:4px; border:1px solid transparent;
        font-family:ui-monospace,'Consolas',monospace; font-size:10.5px; font-weight:600;
        letter-spacing:.14em; text-transform:uppercase; cursor:pointer;
        transition:background .18s, border-color .18s, color .18s;
    }
    .vc-nao{ border-color:rgba(120,170,220,.34); background:transparent; color:#dceaf8; }
    .vc-nao:hover{ background:rgba(120,170,220,.12); }
    .vc-sim{ border-color:var(--c); background:transparent; color:var(--c); }
    .vc-sim:hover{ background:var(--c); color:#04121f; }
    .vc-botoes button:focus-visible{ outline:2px solid #8cc2ff; outline-offset:2px; }

    .vc-avisos{
        position:fixed; top:18px; right:18px; z-index:10001;
        display:flex; flex-direction:column; gap:9px;
        width:min(320px, calc(100vw - 36px)); pointer-events:none;
    }
    .vc-aviso{
        position:relative; padding:12px 14px;
        border:1px solid rgba(120,170,220,.2);
        border-left:2px solid var(--c);
        background:#071426; box-shadow:0 18px 40px rgba(0,0,0,.5);
        color:#e9f2fc; font-family:'Poppins',sans-serif;
        pointer-events:auto; cursor:pointer;
        opacity:0; transform:translateX(14px);
        transition:opacity .2s, transform .2s;
    }
    .vc-aviso.on{ opacity:1; transform:none; }
    .vc-aviso b{
        display:block; margin-bottom:3px; color:var(--c);
        font-family:ui-monospace,'Consolas',monospace; font-size:9.5px;
        letter-spacing:.14em; text-transform:uppercase;
    }
    .vc-aviso span{ display:block; color:#cfe0f2; font-size:12.5px; line-height:1.45; }
    .vc-horas{
        display:grid; grid-template-columns:repeat(3,1fr); gap:6px; margin-bottom:14px;
    }
    .vc-hora{
        position:relative; height:44px;
        border:1px solid rgba(120,170,220,.28); border-radius:4px;
        background:transparent; color:#93aec9;
        font-family:ui-monospace,'Consolas',monospace; font-size:13px; font-weight:600;
        cursor:pointer; transition:border-color .18s, background .18s, color .18s;
    }
    .vc-hora:hover{ border-color:#8cc2ff; color:#fff; }
    .vc-hora.escolhida{ border-color:#2f7dff; background:rgba(47,125,255,.18); color:#fff; }
    .vc-hora:focus-visible{ outline:2px solid #8cc2ff; outline-offset:2px; }
    .vc-hora small{
        position:absolute; top:-7px; left:50%; transform:translateX(-50%);
        padding:1px 6px; border:1px solid rgba(245,183,49,.5);
        background:#0a1d33; color:#f5b731; font-size:8px; font-weight:500;
        letter-spacing:.12em; text-transform:uppercase; white-space:nowrap;
    }
    .vc-previa{
        margin-bottom:18px; padding:10px;
        border-top:1px solid rgba(120,170,220,.16);
        border-bottom:1px solid rgba(120,170,220,.16);
        color:#93aec9; font-family:ui-monospace,'Consolas',monospace;
        font-size:10px; letter-spacing:.12em; text-transform:uppercase;
    }
    .vc-previa b{ color:#3ddc97; font-weight:600; }
    .liberado{
        display:block; margin-top:3px; color:#3ddc97;
        font-family:ui-monospace,'Consolas',monospace; font-size:9.5px;
        letter-spacing:.06em; text-transform:uppercase;
    }
    @media (max-width:400px){ .vc-horas{ grid-template-columns:repeat(2,1fr); } }

    @media (prefers-reduced-motion:reduce){
        .vc-fundo,.vc-modal,.vc-aviso{ transition:none; }
    }
    @media (max-width:600px){
        .vc-avisos{ top:auto; bottom:14px; left:14px; right:14px; width:auto; }
    }`;

    document.head.appendChild(css);

}


estilosDaJanela();


const cores = {
    sucesso: "#3ddc97",
    aviso:   "#f5b731",
    erro:    "#ff7a7a",
    perigo:  "#ff7a7a",
    azul:    "#8cc2ff"
};


const caixaAvisos = document.createElement("div");

caixaAvisos.className = "vc-avisos";

caixaAvisos.setAttribute("role", "status");

caixaAvisos.setAttribute("aria-live", "polite");

document.body.appendChild(caixaAvisos);


function aviso(tom, titulo, texto){

    const el = document.createElement("div");

    el.className = "vc-aviso";

    el.style.setProperty("--c", cores[tom] || cores.azul);

    el.innerHTML = "<b></b><span></span>";

    el.querySelector("b").textContent = titulo;

    el.querySelector("span").textContent = texto || "";


    function fechar(){

        el.classList.remove("on");

        setTimeout(() => el.remove(), 220);

    }

    el.onclick = fechar;

    caixaAvisos.appendChild(el);

    requestAnimationFrame(() => el.classList.add("on"));

    setTimeout(fechar, tom === "erro" ? 6000 : 4200);

    while(caixaAvisos.children.length > 3) caixaAvisos.firstElementChild.remove();

}


function confirmar(op){

    return new Promise(function(responder){

        const fundo = document.createElement("div");

        fundo.className = "vc-fundo";

        fundo.style.setProperty("--c", cores[op.tom] || cores.azul);

        fundo.innerHTML = `
            <div class="vc-modal" role="dialog" aria-modal="true" aria-labelledby="vcTit">
                <h3 id="vcTit"></h3>
                <p></p>
                <div class="vc-botoes">
                    <button class="vc-nao" type="button"></button>
                    <button class="vc-sim" type="button"></button>
                </div>
            </div>`;

        fundo.querySelector("h3").textContent = op.titulo || "Tem certeza?";

        fundo.querySelector("p").textContent  = op.texto  || "";

        const naoBtn = fundo.querySelector(".vc-nao");

        const simBtn = fundo.querySelector(".vc-sim");

        naoBtn.textContent = op.nao || "Voltar";

        simBtn.textContent = op.sim || "Confirmar";


        const focoAnterior = document.activeElement;

        document.body.appendChild(fundo);

        requestAnimationFrame(() => fundo.classList.add("on"));

        naoBtn.focus();


        function fechar(valor){

            fundo.classList.remove("on");

            setTimeout(() => fundo.remove(), 200);

            document.removeEventListener("keydown", tecla);

            if(focoAnterior && focoAnterior.focus) focoAnterior.focus();

            responder(valor);

        }

        function tecla(e){ if(e.key === "Escape") fechar(false); }

        document.addEventListener("keydown", tecla);

        naoBtn.onclick = () => fechar(false);

        simBtn.onclick = () => fechar(true);

        fundo.onclick  = (e) => { if(e.target === fundo) fechar(false); };

    });

}


/* =====================================================
   RECUSAR · justificativa obrigatória
   Devolve o texto ou null se cancelar.
===================================================== */

function pedirJustificativa(pedido, sugestao){

    return new Promise(function(responder){

        const fundo = document.createElement("div");

        fundo.className = "vc-fundo";

        fundo.style.setProperty("--c", cores.perigo);

        fundo.innerHTML = `
            <div class="vc-modal largo" role="dialog" aria-modal="true" aria-labelledby="vcTit">

                <h3 id="vcTit">Recusar o adiamento?</h3>

                <p>
                    A reserva de <b data-cliente></b> continua em <b data-hora></b>.
                    Escreva o motivo: o cliente vai ler esta mensagem na tela dele.
                </p>

                <textarea class="vc-just" rows="4" maxlength="300"
                    placeholder="Ex.: a vaga já está reservada por outra pessoa nesse horário."
                    aria-label="Justificativa da recusa"></textarea>

                <small class="vc-erro" role="alert" hidden></small>

                <div class="vc-botoes">
                    <button class="vc-nao" type="button">Voltar</button>
                    <button class="vc-sim" type="button">Recusar pedido</button>
                </div>

            </div>`;

        fundo.querySelector("[data-cliente]").textContent = pedido.cliente.nome;

        fundo.querySelector("[data-hora]").textContent = mostrarDataHora(pedido.horaOriginal);


        const campo  = fundo.querySelector(".vc-just");

        const erro   = fundo.querySelector(".vc-erro");

        const naoBtn = fundo.querySelector(".vc-nao");

        const simBtn = fundo.querySelector(".vc-sim");

        campo.value = sugestao || "";


        const focoAnterior = document.activeElement;

        document.body.appendChild(fundo);

        requestAnimationFrame(function(){ fundo.classList.add("on"); });

        campo.focus();


        function fechar(valor){

            fundo.classList.remove("on");

            setTimeout(function(){ fundo.remove(); }, 200);

            document.removeEventListener("keydown", tecla);

            if(focoAnterior && focoAnterior.focus) focoAnterior.focus();

            responder(valor);

        }


        function tecla(e){

            if(e.key === "Escape") fechar(null);

        }


        document.addEventListener("keydown", tecla);

        naoBtn.onclick = function(){ fechar(null); };

        fundo.onclick  = function(e){ if(e.target === fundo) fechar(null); };

        simBtn.onclick = function(){

            const texto = campo.value.trim();

            if(texto.length < 5){

                erro.hidden = false;

                erro.textContent = "Escreva o motivo da recusa (mínimo de 5 caracteres).";

                campo.focus();

                return;

            }

            fechar(texto);

        };

    });

}


/* =====================================================
   ANALISAR · pedido, conflito e histórico
===================================================== */

function mostrarDetalhes(pedido){

    const fundo = document.createElement("div");

    fundo.className = "vc-fundo";

    fundo.style.setProperty("--c", cores.azul);


    const conflito = pedido.conflito
        ? `<div class="det-conflito">
               <strong>Conflito com outra reserva</strong>
               <span>${esc(pedido.conflito.mensagem)}</span>
               <span>Reserva em conflito: ${esc(pedido.conflito.cliente || "--")} · vaga ${esc(pedido.conflito.vaga || "--")}
               · ocupa a vaga de ${mostrarDataHora(pedido.conflito.inicio)} até ${mostrarDataHora(pedido.conflito.fim)}.</span>
               <span>Nenhuma reserva de outra pessoa é alterada por aqui. Se não der, recuse o pedido e explique o motivo ao cliente.</span>
           </div>`
        : (pedido.bloqueio && pedido.status === "Pendente"
            ? `<div class="det-conflito"><strong>Não pode ser aprovado</strong><span>${esc(pedido.bloqueio)}</span></div>`
            : "");


    const historico = (pedido.historico || []).map(function(h){

        return `<li>
            <b>${esc(h.acao)}</b> · ${mostrarDataHora(h.em)} · ${esc(h.por ? h.por.nome : "")}
            ${h.por ? `(${esc(h.por.perfil)})` : ""}
            <span>${esc(h.detalhe)}</span>
        </li>`;

    }).join("");


    fundo.innerHTML = `
        <div class="vc-modal largo" role="dialog" aria-modal="true" aria-labelledby="vcTit">

            <h3 id="vcTit">Adiamento de chegada</h3>

            <dl class="det-grade">
                <div><dt>Cliente</dt><dd>${esc(pedido.cliente.nome)}</dd></div>
                <div><dt>Veículo</dt><dd>${pedido.veiculo ? esc(pedido.veiculo.placa) + " · " + esc(pedido.veiculo.modelo) : "--"}</dd></div>
                <div><dt>Estacionamento</dt><dd>${esc(pedido.estacionamento)}</dd></div>
                <div><dt>Vaga</dt><dd>${esc(pedido.vaga.numero)}${pedido.vaga.tipo ? " (" + esc(pedido.vaga.tipo) + ")" : ""}</dd></div>
                <div><dt>Chegada original</dt><dd>${mostrarDataHora(pedido.horaOriginal)}</dd></div>
                <div><dt>Nova chegada</dt><dd><b>${mostrarDataHora(pedido.novaHora)}</b> (+${textoDuracao(pedido.minutos)})</dd></div>
                <div><dt>Saída original</dt><dd>${mostrarDataHora(pedido.saidaOriginal)}</dd></div>
                <div><dt>Nova saída</dt><dd><b>${mostrarDataHora(pedido.novaSaida)}</b></dd></div>
                <div><dt>Duração (mantida)</dt><dd>${textoDuracao(pedido.duracaoMinutos)}</dd></div>
                <div><dt>Situação da reserva</dt><dd>${esc(pedido.situacaoReserva)}</dd></div>
            </dl>

            ${conflito}

            <p class="det-titulo">Histórico</p>
            <ul class="det-historico">${historico}</ul>

            <div class="vc-botoes um">
                <button class="vc-nao" type="button">Fechar</button>
            </div>

        </div>`;


    const fecharBtn = fundo.querySelector(".vc-nao");

    const focoAnterior = document.activeElement;

    document.body.appendChild(fundo);

    requestAnimationFrame(function(){ fundo.classList.add("on"); });

    fecharBtn.focus();


    function fechar(){

        fundo.classList.remove("on");

        setTimeout(function(){ fundo.remove(); }, 200);

        document.removeEventListener("keydown", tecla);

        if(focoAnterior && focoAnterior.focus) focoAnterior.focus();

    }


    function tecla(e){

        if(e.key === "Escape") fechar();

    }


    document.addEventListener("keydown", tecla);

    fecharBtn.onclick = fechar;

    fundo.onclick = function(e){ if(e.target === fundo) fechar(); };

}


/* estilos só destas telas (colunas novas e janelas) */

function estilosDoPainel(){

    const css = document.createElement("style");

    css.textContent = `
    td.hora .de, td.nova-saida .de{ display:block; color:#7f9bb8; font-size:11px; text-decoration:line-through; }
    td.hora .para, td.nova-saida .para{ display:block; color:#e9f2fc; font-weight:600; }
    td.hora .mais{ display:block; margin-top:2px; color:#3ddc97; font-size:10.5px; }
    td.vaga .est{ display:block; margin-top:2px; color:#7f9bb8; font-size:10.5px; font-weight:400; }
    td.duracao{ white-space:nowrap; }
    td.situacao .sit{ display:inline-block; padding:2px 8px; border:1px solid; font-size:10.5px; font-weight:600; }
    td.situacao .sit.livre{ color:#3ddc97; border-color:rgba(61,220,151,.4); }
    td.situacao .sit.conflito{ color:#ff7a7a; border-color:rgba(255,122,122,.45); }
    td.situacao .sit.bloqueado{ color:#f5b731; border-color:rgba(245,183,49,.45); }
    td.situacao .sit-reserva{ display:block; margin-top:4px; color:#7f9bb8; font-size:10.5px; }
    .decisao{ display:block; margin-top:4px; color:#7f9bb8; font-size:10.5px; }
    .decisao.just{ color:#cfe0f2; font-style:italic; max-width:220px; white-space:normal; }
    .status.cancelada{ color:#93aec9; }
    .row-actions button:disabled{ opacity:.4; cursor:not-allowed; }
    .row-actions .analisar{ border:1px solid rgba(120,170,220,.34); background:transparent; color:#cfe0f2; }
    .row-actions .analisar:hover{ background:rgba(120,170,220,.14); }

    .vc-modal.largo{ width:min(540px,100%); max-height:calc(100vh - 40px); overflow-y:auto; text-align:left; }
    .vc-modal.largo h3{ text-align:center; }
    .vc-modal.largo > p{ text-align:center; }
    .vc-just{
        width:100%; padding:10px 12px; margin-bottom:8px; resize:vertical;
        border:1px solid rgba(120,170,220,.3); background:#0a1d33; color:#e9f2fc;
        font-family:inherit; font-size:13px; line-height:1.5;
    }
    .vc-just:focus{ outline:2px solid #8cc2ff; outline-offset:1px; }
    .vc-erro{ display:block; margin-bottom:10px; color:#ff7a7a; font-size:12px; }
    .vc-erro[hidden]{ display:none; }
    .vc-botoes.um{ grid-template-columns:1fr; }
    .det-grade{ display:grid; grid-template-columns:1fr 1fr; gap:8px 14px; margin:0 0 14px; }
    .det-grade dt{ color:#7f9bb8; font-size:10.5px; letter-spacing:.06em; text-transform:uppercase; }
    .det-grade dd{ margin:2px 0 0; color:#e9f2fc; font-size:13px; }
    .det-conflito{
        margin-bottom:14px; padding:10px 12px;
        border:1px solid rgba(255,122,122,.45); background:rgba(255,122,122,.08);
        font-size:12.5px; line-height:1.5;
    }
    .det-conflito strong{ display:block; margin-bottom:3px; color:#ff7a7a; }
    .det-conflito span{ display:block; color:#f1d2d2; }
    .det-titulo{ margin:0 0 6px; color:#cfe0f2; font-size:12.5px; font-weight:600; text-align:left !important; }
    .det-historico{ list-style:none; margin:0 0 16px; padding:0; max-height:170px; overflow-y:auto; }
    .det-historico li{ padding:7px 0; border-top:1px solid rgba(120,170,220,.16); color:#cfe0f2; font-size:12px; line-height:1.45; }
    .det-historico li span{ display:block; color:#93aec9; }
    @media (max-width:520px){ .det-grade{ grid-template-columns:1fr; } }`;

    document.head.appendChild(css);

}


estilosDoPainel();
