/* =====================================================
   VagaConnect · formulário reutilizável de cartão

   Só UI e validação local. NÃO envia nem guarda número,
   CVV, validade ou CPF do cartão na API.

   Depende de Base/JS/mascaras.js para o CPF do titular.

   COMO USAR
        <link rel="stylesheet" href="../../Base/CSS/cartao.css">
        <script src="../../Base/JS/mascaras.js"></script>
        <script src="../../Base/JS/cartao.js"></script>

        var form = CartaoForm.montar(container, { cpf: true });
        CartaoForm.mostrar(form);
        if (!CartaoForm.validar(form).ok) return;
        // pagamento segue só com a forma "cartao" — sem dados do cartão
===================================================== */

(function (root) {
    "use strict";

    function soDigitos(valor, max) {
        if (root.Mascaras && root.Mascaras.soDigitos) {
            return root.Mascaras.soDigitos(valor, max);
        }
        return String(valor == null ? "" : valor).replace(/\D/g, "").slice(0, max || 99);
    }

    function formatarNumero(valor) {
        var n = soDigitos(valor, 19);
        return n.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
    }

    function formatarValidade(valor) {
        var n = soDigitos(valor, 4);
        if (n.length <= 2) return n;
        return n.slice(0, 2) + "/" + n.slice(2);
    }

    function luhnOk(numero) {
        var n = soDigitos(numero);
        if (n.length < 13 || n.length > 19) return false;

        var soma = 0;
        var alt = false;

        for (var i = n.length - 1; i >= 0; i--) {
            var d = Number(n.charAt(i));
            if (alt) {
                d *= 2;
                if (d > 9) d -= 9;
            }
            soma += d;
            alt = !alt;
        }

        return soma % 10 === 0;
    }

    function validadeOk(valor) {
        var n = soDigitos(valor, 4);
        if (n.length !== 4) return false;

        var mes = Number(n.slice(0, 2));
        var ano = Number(n.slice(2));
        if (mes < 1 || mes > 12) return false;

        var agora = new Date();
        var anoAtual = agora.getFullYear() % 100;
        var mesAtual = agora.getMonth() + 1;

        if (ano < anoAtual) return false;
        if (ano === anoAtual && mes < mesAtual) return false;
        return true;
    }

    function marcar(campo, mensagem) {
        if (!campo) return;
        var wrap = campo.closest(".vc-cartao-campo");
        if (!wrap) return;
        wrap.classList.toggle("erro", Boolean(mensagem));
        var msg = wrap.querySelector(".vc-cartao-msg");
        if (msg) msg.textContent = mensagem || "";
    }

    function limparErros(raiz) {
        raiz.querySelectorAll(".vc-cartao-campo").forEach(function (campo) {
            campo.classList.remove("erro");
            var msg = campo.querySelector(".vc-cartao-msg");
            if (msg) msg.textContent = "";
        });
        var geral = raiz.querySelector("[data-cartao-erro]");
        if (geral) geral.textContent = "";
    }

    function montar(container, opcoes) {
        opcoes = opcoes || {};
        if (!container) return null;

        var raiz = document.createElement("div");
        raiz.className = "vc-cartao";
        raiz.setAttribute("data-vc-cartao", "1");
        if (opcoes.hidden !== false) raiz.hidden = true;

        var comCpf = opcoes.cpf !== false;

        raiz.innerHTML =
            '<p class="vc-cartao-titulo">Dados do cartão</p>' +
            '<p class="vc-cartao-aviso">Preencha para continuar. Os dados do cartão não são enviados nem armazenados pelo VagaConnect.</p>' +
            '<div class="vc-cartao-grid">' +
                '<label class="vc-cartao-campo largo">Nome do titular' +
                    '<input data-cartao="titular" type="text" autocomplete="cc-name" placeholder="Como está no cartão" maxlength="80">' +
                    '<span class="vc-cartao-msg"></span>' +
                "</label>" +
                '<label class="vc-cartao-campo largo">Número do cartão' +
                    '<input data-cartao="numero" type="text" inputmode="numeric" autocomplete="cc-number" placeholder="0000 0000 0000 0000" maxlength="23">' +
                    '<span class="vc-cartao-msg"></span>' +
                "</label>" +
                '<label class="vc-cartao-campo">Validade' +
                    '<input data-cartao="validade" type="text" inputmode="numeric" autocomplete="cc-exp" placeholder="MM/AA" maxlength="5">' +
                    '<span class="vc-cartao-msg"></span>' +
                "</label>" +
                '<label class="vc-cartao-campo">CVV' +
                    '<input data-cartao="cvv" type="password" inputmode="numeric" autocomplete="cc-csc" placeholder="000" maxlength="4">' +
                    '<span class="vc-cartao-msg"></span>' +
                "</label>" +
                (comCpf
                    ? '<label class="vc-cartao-campo largo">CPF do titular' +
                        '<input data-cartao="cpf" type="text" inputmode="numeric" placeholder="000.000.000-00" maxlength="14">' +
                        '<span class="vc-cartao-msg"></span>' +
                      "</label>"
                    : "") +
            "</div>" +
            '<p class="vc-cartao-erro-geral" data-cartao-erro></p>';

        container.appendChild(raiz);

        var numero = raiz.querySelector('[data-cartao="numero"]');
        var validade = raiz.querySelector('[data-cartao="validade"]');
        var cvv = raiz.querySelector('[data-cartao="cvv"]');
        var cpf = raiz.querySelector('[data-cartao="cpf"]');

        if (numero) {
            numero.addEventListener("input", function () {
                numero.value = formatarNumero(numero.value);
            });
        }

        if (validade) {
            validade.addEventListener("input", function () {
                validade.value = formatarValidade(validade.value);
            });
        }

        if (cvv) {
            cvv.addEventListener("input", function () {
                cvv.value = soDigitos(cvv.value, 4);
            });
        }

        if (cpf && root.Mascaras) {
            root.Mascaras.cpf(cpf);
        }

        return raiz;
    }

    function campo(raiz, nome) {
        return raiz ? raiz.querySelector('[data-cartao="' + nome + '"]') : null;
    }

    function validar(raiz) {
        if (!raiz) return { ok: false, erros: ["Formulário de cartão não encontrado."] };

        limparErros(raiz);

        var erros = [];
        var titular = campo(raiz, "titular");
        var numero = campo(raiz, "numero");
        var validade = campo(raiz, "validade");
        var cvv = campo(raiz, "cvv");
        var cpf = campo(raiz, "cpf");

        var nomeTitular = (titular && titular.value || "").trim();
        if (nomeTitular.length < 3) {
            marcar(titular, "Informe o nome do titular.");
            erros.push("titular");
        }

        var digitosCartao = soDigitos(numero && numero.value);
        if (!luhnOk(digitosCartao)) {
            marcar(numero, "Número do cartão inválido.");
            erros.push("numero");
        }

        if (!validadeOk(validade && validade.value)) {
            marcar(validade, "Validade inválida ou vencida.");
            erros.push("validade");
        }

        var digitosCvv = soDigitos(cvv && cvv.value, 4);
        if (digitosCvv.length < 3) {
            marcar(cvv, "Informe o CVV.");
            erros.push("cvv");
        }

        if (cpf) {
            var okCpf = root.Mascaras
                ? root.Mascaras.validarCPF(cpf.value)
                : soDigitos(cpf.value, 11).length === 11;

            if (!okCpf) {
                marcar(cpf, "CPF do titular inválido.");
                erros.push("cpf");
            }
        }

        if (erros.length) {
            var geral = raiz.querySelector("[data-cartao-erro]");
            if (geral) geral.textContent = "Confira os dados do cartão para continuar.";
        }

        return {
            ok: erros.length === 0,
            erros: erros
            // propositalmente sem os dados do cartão no retorno
        };
    }

    function limpar(raiz) {
        if (!raiz) return;
        limparErros(raiz);
        raiz.querySelectorAll("input").forEach(function (input) {
            input.value = "";
        });
    }

    function mostrar(raiz) {
        if (!raiz) return;
        raiz.hidden = false;
    }

    function esconder(raiz) {
        if (!raiz) return;
        raiz.hidden = true;
        limparErros(raiz);
    }

    function estaVisivel(raiz) {
        return Boolean(raiz) && !raiz.hidden;
    }

    root.CartaoForm = {
        montar: montar,
        validar: validar,
        limpar: limpar,
        mostrar: mostrar,
        esconder: esconder,
        estaVisivel: estaVisivel,
        formatarNumero: formatarNumero,
        formatarValidade: formatarValidade
    };
})(typeof window !== "undefined" ? window : globalThis);
