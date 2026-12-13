# Check-up do Currículo

Verificador de currículo no estilo Jobscan + Enhancv, em uma página HTML só. Analisa o
currículo, mede a compatibilidade com uma vaga e reescreve o texto para subir a nota —
mantendo o layout do arquivo original.

> **Dois modos de rodar.** Como artifact no Claude (claude.ai) ou no seu computador, com um
> servidor pequeno em Node que usa o Claude Code já instalado como motor de IA. Veja
> [Modo local](#modo-local).

**Nada é guardado.** O currículo, a vaga e o laudo vivem só na aba aberta e somem quando você
fecha ou recarrega.

## O que ele faz

**Entrada:** o currículo (PDF, DOCX ou texto colado), a vaga (opcional) e um resumo
profissional (opcional — aceita o PDF do LinkedIn, DOCX, TXT ou texto).

**Laudo.** Sem vaga, uma nota geral. Com vaga, o Match Rate de 0 a 100, com:

- hard skills marcadas como obrigatórias (peso 2) ou desejáveis (peso 1); requisitos
  alternativos ("RabbitMQ ou Kafka") contam como um só;
- controle da lista: desmarque o que você não tem e não quer no currículo, acrescente o que a
  análise deixou passar, e a nota é recalculada;
- "Como o ATS lê o seu currículo": o texto extraído na ordem em que o ATS recebe, com
  caracteres ilegíveis e palavras quebradas destacados;
- checagens automáticas no arquivo (formato, tamanho, texto legível, contato, seções, datas,
  mistura de idiomas) e no conteúdo (resultados com número, clichês, primeira pessoa, verbos
  fracos ou repetidos);
- com resumo profissional: o que está no perfil e falta no currículo, e o que não bate entre os
  dois (datas, cargos, empresas).

**Ajuste para a vaga.** Você define o Match Rate mínimo (padrão 80%) e a IA reescreve o texto
até chegar lá, em até 3 rodadas de reescrita → montagem do arquivo → nova medição. O layout é
preservado: no PDF, só o texto dos blocos alterados é substituído, no mesmo lugar, e o resto da
coluna desce ou sobe — ícones, linhas, cores e links continuam os do arquivo; no DOCX, o texto
dos parágrafos é trocado no `document.xml`, mantendo estilos e numeração.

**Depois do ajuste:** comparação do original e do ajustado em tela cheia, download do arquivo e
a caixa "Pedir correções", que aceita um pedido em linguagem natural sobre a versão ajustada
("troque a experiência X pela Y"). Só os blocos necessários são refeitos, o arquivo é remontado
e a nota é medida de novo.

## Regras da reescrita

- **O cargo não muda.** O título que vem depois do nome continua o do currículo: o ajuste nunca
  o troca pelo nome da vaga nem acrescenta nível (Júnior, Pleno, Sênior). O laudo sugere à parte
  qual título combinaria com a vaga.
- **Nada implícito entra.** Soft skills, disponibilidade (plantão, sobreaviso), setor que o
  currículo não tem e frases copiadas da vaga ficam de fora — isso é avaliado na entrevista.
- **Experiências em formato híbrido.** 1 ou 2 frases de contexto em texto corrido e de 2 a 4
  bullets só com resultados quantitativos; o que não tem número fica no texto.
- **Resumo:** 3 ou 4 frases sobre quem a pessoa é e o que oferece para a vaga, no máximo 5
  tecnologias. Lista de ferramentas vai para Habilidades.
- **Cada bloco vai para a IA com a seção e o papel dele**, para cada tecnologia cair na
  categoria certa.
- **Verificações automáticas depois de cada rodada** tiram soft skills, requisitos implícitos e
  termos vagos das listas de habilidades, limitam o negrito ao que o bloco original tinha,
  desfazem caixa alta e devolvem para a IA o que só ela pode reescrever.
- **O pedido de correção vem acima das regras padrão:** se você pedir algo que a ferramenta
  normalmente evita, ela faz e registra o custo em "avisos". O que não dá para fazer aparece em
  "não feito", com o motivo, em vez de ser inventado.

## Como a nota é calculada

| Modo | Pesos |
|---|---|
| Sem vaga | Leitura ATS 25% · Seções e contato 15% · Conteúdo 30% · Escrita 15% · Senioridade 15% |
| Com vaga | Hard skills 40% · Experiência alinhada à vaga 18% · Leitura ATS 12% · Seções 6% · Conteúdo 14% · Escrita 5% · Senioridade 5% |

Só hard skills técnicas contam como palavra-chave. Soft skills e outros requisitos (idioma,
setor, disponibilidade) aparecem no laudo à parte e não entram na conta. É uma estimativa, não a
nota que o ATS da empresa atribui.

## Como roda

Como artifact no Claude, a análise usa a capability `sample`. É a única que a página precisa:
sem banco, sem armazenamento. Fora do Claude, a página abre, lê o arquivo e mostra um aviso no
lugar da análise — a não ser que esteja sendo servida pelo `servidor.js`.

Bibliotecas, carregadas do jsDelivr só quando são usadas:
[pdf.js](https://www.npmjs.com/package/pdfjs-dist) (ler e pré-visualizar PDF),
[mammoth](https://www.npmjs.com/package/mammoth) (ler DOCX),
[pdf-lib](https://www.npmjs.com/package/pdf-lib) e
[JSZip](https://www.npmjs.com/package/jszip) (montar o arquivo ajustado).

## Modo local

Um servidor em Node serve a página no seu computador e expõe `POST /api/sample`. Quando a
página precisa de IA, o servidor executa o Claude Code em modo não interativo (`claude -p`) e
devolve a resposta. Sem API key e sem custo de API: usa a assinatura do Claude que você já tem.

> Este é um uso fora do propósito original da ferramenta, que foi desenhada para ser um
> artifact. Aqui é mais lento e **pode parar de funcionar quando a interface do CLI mudar** — o
> servidor depende do comportamento de `claude -p`, das flags que ele aceita e do formato da
> saída, e nada disso é um contrato estável.

**Precisa de:** Node 18 ou mais novo (testado no 22) e o [Claude Code](https://claude.com/claude-code)
instalado e logado. Confira com `node -v` e `claude --version`, e teste o motor antes de
qualquer coisa:

```bash
echo 'Responda apenas: ok' | claude -p
```

Se isso não imprimir `ok`, resolva primeiro: o servidor não faz nada além de chamar esse comando.

```bash
git clone https://github.com/danilo-ram0n/ferramentacurriculo.git
cd ferramentacurriculo
node servidor.js
```

Abra <http://127.0.0.1:7337/>. Para parar, `Ctrl+C`. A porta muda com `PORT=8080 node servidor.js`,
e o tempo máximo por chamada com `CLAUDE_TIMEOUT=900`.

**Privacidade.** O currículo é lido no navegador e não sai da sua máquina como arquivo: o que
vai para a IA é o texto, pelo stdin do `claude`, na mesma conta que você já usa para programar.
O servidor escuta só em `127.0.0.1` — abrir para a rede exporia o `/api/sample`, ou seja, a sua
conta, a qualquer um no Wi-Fi. O Claude Code roda numa pasta temporária vazia, sem acesso ao
repositório, e ela é apagada no `Ctrl+C`.

**Limitações:** é mais lento que o artifact (um ajuste completo leva minutos), um pedido por vez,
não funciona no celular, não dá para instalar como aplicativo, e os limites de uso da sua conta
continuam valendo. Se der erro, a página mostra o motivo que veio do servidor — CLI ausente,
deslogado ou tempo esgotado.

**Desinstalar:** apague a pasta. Não há nada instalado fora dela: o servidor não tem
dependências, nenhum serviço, nenhum arquivo de configuração.

## Testes

De dentro de `tests/`, `npm i` basta (as bibliotecas que os testes interceptam por rota estão
fixadas no `package.json` nas mesmas versões que a página carrega). As instruções estão no topo
de cada arquivo.

| Arquivo | O que cobre |
|---|---|
| `smoke_test.py` | abre a página no Chromium com a IA simulada, envia um currículo e tira screenshots |
| `ajuste_e2e.py` | análise com vaga, ajuste para 80%, nota final, prévia e arquivo baixado |
| `ajuste_regras_e2e.py` | uma IA que entope o resumo e põe soft skills no currículo; confere que as verificações corrigem |
| `correcao_e2e.py` | pedido de correção sobre a versão ajustada |
| `laudo_perfil_e2e.py` | resumo profissional e comparação em tela cheia |
| `servidor_local_test.py` | o `servidor.js` sozinho, com um `claude` falso: rotas, prompt pelo stdin e erros |
| `modo_local_e2e.py` | o servidor e a página inteira no Chromium, também com um `claude` falso |

## Licença

[MIT](LICENSE).
