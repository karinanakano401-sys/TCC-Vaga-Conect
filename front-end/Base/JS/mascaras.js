/* =====================================================
   VagaConnect · máscaras de CPF e telefone

   Fonte única das máscaras usadas nos formulários.
   Na tela: com pontuação. Na API: só dígitos (soDigitos).

   COMO USAR
        <script src="../../Base/JS/mascaras.js"></script>
        Mascaras.cpf(campoCpf);
        Mascaras.telefone(campoTelefone);
        Mascaras.soDigitos(campo.value);
        Mascaras.validarCPF(campo.value);
===================================================== */

(function (root) {
    "use strict";

    function soDigitos(valor, max) {
        var n = String(valor == null ? "" : valor).replace(/\D/g, "");
        return max ? n.slice(0, max) : n;
    }

    function formatarCPF(valor) {
        var n = soDigitos(valor, 11);

        if (n.length <= 3) return n;
        if (n.length <= 6) return n.slice(0, 3) + "." + n.slice(3);
        if (n.length <= 9) {
            return n.slice(0, 3) + "." + n.slice(3, 6) + "." + n.slice(6);
        }

        return n.slice(0, 3) + "." + n.slice(3, 6) + "." + n.slice(6, 9) + "-" + n.slice(9);
    }

    // Celular (11) e fixo (10): (00) 00000-0000 ou (00) 0000-0000
    function formatarTelefone(valor) {
        var n = soDigitos(valor, 11);

        if (n.length === 0) return "";
        if (n.length <= 2) return "(" + n;

        var ddd = "(" + n.slice(0, 2) + ") ";

        if (n.length <= 6) return ddd + n.slice(2);

        if (n.length <= 10) {
            return ddd + n.slice(2, 6) + "-" + n.slice(6);
        }

        return ddd + n.slice(2, 7) + "-" + n.slice(7);
    }

    function digitoVerificador(base, pesoInicial) {
        var soma = 0;
        var peso = pesoInicial;

        for (var i = 0; i < base.length; i++) {
            soma += Number(base.charAt(i)) * peso;
            peso -= 1;
        }

        var resto = (soma * 10) % 11;
        return resto === 10 ? 0 : resto;
    }

    // CPF com dígitos verificadores (rejeita sequência igual e tamanho errado)
    function validarCPF(cpf) {
        var n = soDigitos(cpf, 11);

        if (n.length !== 11) return false;
        if (/^(\d)\1+$/.test(n)) return false;

        var d1 = digitoVerificador(n.slice(0, 9), 10);
        if (d1 !== Number(n.charAt(9))) return false;

        var d2 = digitoVerificador(n.slice(0, 10), 11);
        return d2 === Number(n.charAt(10));
    }

    function validarTelefone(valor) {
        var n = soDigitos(valor, 11);
        return n.length === 10 || n.length === 11;
    }

    function aplicar(input, formatar, maxVisivel, inputmode) {
        if (!input || input.dataset.mascaraOk === "1") return input;

        input.dataset.mascaraOk = "1";
        if (maxVisivel) input.setAttribute("maxlength", String(maxVisivel));
        if (inputmode) input.setAttribute("inputmode", inputmode);

        input.addEventListener("input", function () {
            var inicio = input.selectionStart;
            var antes = input.value.length;
            input.value = formatar(input.value);
            var depois = input.value.length;
            var pos = Math.max(0, (inicio || 0) + (depois - antes));
            try {
                input.setSelectionRange(pos, pos);
            } catch (erro) {}
        });

        // valor já preenchido (edição) ganha a máscara na hora
        if (input.value) input.value = formatar(input.value);

        return input;
    }

    function cpf(input) {
        if (input && !input.placeholder) input.placeholder = "000.000.000-00";
        return aplicar(input, formatarCPF, 14, "numeric");
    }

    function telefone(input) {
        if (input && !input.placeholder) input.placeholder = "(00) 00000-0000";
        return aplicar(input, formatarTelefone, 15, "tel");
    }

    // Compatível com os nomes usados no cadastro antigo
    function aplicarMascaraCPF(input) {
        return cpf(input);
    }

    function aplicarMascaraTelefone(input) {
        return telefone(input);
    }

    root.Mascaras = {
        soDigitos: soDigitos,
        formatarCPF: formatarCPF,
        formatarTelefone: formatarTelefone,
        validarCPF: validarCPF,
        validarTelefone: validarTelefone,
        cpf: cpf,
        telefone: telefone,
        aplicarMascaraCPF: aplicarMascaraCPF,
        aplicarMascaraTelefone: aplicarMascaraTelefone
    };

    // Alias global para telas que já chamam as funções soltas
    root.aplicarMascaraCPF = aplicarMascaraCPF;
    root.aplicarMascaraTelefone = aplicarMascaraTelefone;
    root.validarCPF = validarCPF;
})(typeof window !== "undefined" ? window : globalThis);
