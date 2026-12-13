#!/usr/bin/env node
/*
  Servidor local do Check-up do Currículo — modo "via Claude Code".

  Serve a página (index.html e ajuste.js) e expõe POST /api/sample, que executa o
  Claude Code em modo não interativo (`claude -p`) e devolve o texto da resposta.
  Assim a ferramenta roda inteira no seu computador, usando a assinatura do Claude
  que você já paga pelo CLI, sem API key e sem custo de API.

  Isto é um uso FORA do propósito original da ferramenta: ela foi feita para rodar
  como artifact dentro do claude.ai. Aqui é mais lento, tem menos garantias e pode
  parar de funcionar quando a interface do CLI mudar. Veja o README.

  Sem dependências: só os módulos nativos do Node.

  Uso:
    node servidor.js                 # http://127.0.0.1:7337
    PORT=8080 node servidor.js
    CLAUDE_BIN=/caminho/do/claude node servidor.js
    CLAUDE_TIMEOUT=900 node servidor.js        # segundos por chamada (padrão 600)
    CLAUDE_FLAGS='-p --output-format text' node servidor.js   # substitui as flags padrão
*/
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const RAIZ = __dirname;
const PORTA = Number(process.env.PORT) || 7337;
const HOST = '127.0.0.1'; // de propósito: o servidor não aceita conexão de fora da máquina
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const TIMEOUT_MS = (Number(process.env.CLAUDE_TIMEOUT) || 600) * 1000;
const LIMITE_CORPO = 4 * 1024 * 1024; // os prompts do ajuste passam de 100 KB; 4 MB é folga

/* Flags padrão do `claude -p`.
   - o prompt NÃO vai como argumento: vai pelo stdin, porque os prompts do ajuste
     passam fácil do limite de tamanho da linha de comando;
   - as ferramentas ficam desligadas porque esta é uma conversa de texto puro: a
     página manda um prompt e espera um JSON de volta, e não há motivo para o
     Claude Code ler arquivos ou rodar comandos na máquina por causa disso;
   - sem salvar sessão e sem MCP: cada chamada é independente.
   Se uma versão futura do CLI recusar alguma dessas flags, use CLAUDE_FLAGS. */
const FLAGS_PADRAO = [
  '-p',
  '--output-format', 'text',
  '--no-session-persistence',
  '--strict-mcp-config',
  '--disallowed-tools', 'Bash', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Task',
];
const FLAGS = process.env.CLAUDE_FLAGS ? process.env.CLAUDE_FLAGS.split(/\s+/).filter(Boolean) : FLAGS_PADRAO;

/* O Claude Code roda numa pasta vazia e temporária: sem CLAUDE.md, sem arquivos do
   projeto, sem contexto nenhum além do prompt que a página mandou. */
const PASTA_VAZIA = fs.mkdtempSync(path.join(os.tmpdir(), 'ferramentacurriculo-'));

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const ESTATICOS = new Set(['index.html', 'ajuste.js']);

function servirArquivo(res, nome) {
  const arq = path.join(RAIZ, nome);
  fs.readFile(arq, (e, dados) => {
    if (e) return texto(res, 404, 'Não encontrei ' + nome + ' em ' + RAIZ + '.');
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(nome)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(dados);
  });
}

const texto = (res, status, msg) => {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(msg);
};
const json = (res, status, obj) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const partes = [];
    req.on('data', (c) => {
      n += c.length;
      if (n > LIMITE_CORPO) { reject(new Error('corpo grande demais')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(partes).toString('utf8')));
    req.on('error', reject);
  });
}

/* POST /api/sample
   Entrada:  {"prompt": "..."}  (texto já montado pela página)
   Saída:    NDJSON, uma linha por evento, para a página não ficar sem sinal de vida:
               {"t":"delta","texto":"..."}   pedaço do que o Claude Code imprimiu
               {"t":"espera","segundos":15}  bate-coração enquanto não vem nada
               {"t":"fim"}                   terminou bem
               {"t":"erro","codigo":"...","mensagem":"..."}   deu errado no meio
   Se o erro acontece ANTES de qualquer saída, a resposta é um JSON normal com o
   status HTTP certo (503 CLI ausente, 502 CLI falhou, 504 tempo esgotado). */
async function apiSample(req, res) {
  let corpo;
  try { corpo = await lerCorpo(req); }
  catch { return json(res, 413, { codigo: 'corpo_grande', mensagem: 'O prompt passou de 4 MB.' }); }

  let prompt;
  try { prompt = String(JSON.parse(corpo).prompt || ''); }
  catch { return json(res, 400, { codigo: 'json_invalido', mensagem: 'O corpo do pedido não é um JSON válido.' }); }
  if (!prompt.trim()) return json(res, 400, { codigo: 'prompt_vazio', mensagem: 'O prompt veio vazio.' });

  const t0 = Date.now();
  let aberto = false, terminado = false, erroSpawn = null;
  let stderr = '', saiuAlgo = false;

  const abrir = () => {
    if (aberto) return;
    aberto = true;
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
  };
  const linha = (o) => { abrir(); res.write(JSON.stringify(o) + '\n'); };
  const falhar = (status, codigo, mensagem) => {
    if (terminado) return;
    terminado = true;
    clearInterval(bate);
    if (aberto) { linha({ t: 'erro', codigo, mensagem }); res.end(); }
    else json(res, status, { codigo, mensagem });
  };

  const filho = spawn(CLAUDE_BIN, FLAGS, { cwd: PASTA_VAZIA, stdio: ['pipe', 'pipe', 'pipe'] });

  const bate = setInterval(() => {
    if (terminado || saiuAlgo) return;
    linha({ t: 'espera', segundos: Math.round((Date.now() - t0) / 1000) });
  }, 5000);

  const relogio = setTimeout(() => {
    try { filho.kill('SIGTERM'); } catch {}
    setTimeout(() => { try { filho.kill('SIGKILL'); } catch {} }, 2000);
    falhar(504, 'tempo_esgotado',
      'O Claude Code passou de ' + Math.round(TIMEOUT_MS / 1000) + 's sem terminar. ' +
      'Prompts do ajuste são grandes; aumente com CLAUDE_TIMEOUT.');
  }, TIMEOUT_MS);

  filho.on('error', (e) => {
    erroSpawn = e;
    clearTimeout(relogio);
    if (e && e.code === 'ENOENT') {
      falhar(503, 'claude_nao_encontrado',
        'Não encontrei o comando "' + CLAUDE_BIN + '". Instale o Claude Code ou aponte o ' +
        'caminho com CLAUDE_BIN.');
    } else {
      falhar(500, 'falha_ao_executar', 'Não consegui executar o Claude Code: ' + (e && e.message || e));
    }
  });

  filho.stdout.setEncoding('utf8');
  filho.stdout.on('data', (c) => { saiuAlgo = true; linha({ t: 'delta', texto: c }); });
  filho.stderr.setEncoding('utf8');
  filho.stderr.on('data', (c) => { stderr += c; if (stderr.length > 8000) stderr = stderr.slice(-8000); });

  filho.on('close', (code) => {
    clearTimeout(relogio);
    clearInterval(bate);
    if (terminado || erroSpawn) return;
    if (code === 0 && saiuAlgo) { terminado = true; linha({ t: 'fim' }); res.end(); return; }
    const dica = /not logged in|unauthorized|authentication|login|credit balance|api key/i.test(stderr)
      ? 'Parece que o Claude Code não está logado. Rode "claude" no terminal uma vez e faça login.'
      : code === 0 ? 'O Claude Code terminou sem imprimir nada.'
      : 'O Claude Code saiu com código ' + code + '.';
    falhar(502, 'claude_falhou', dica + (stderr.trim() ? ' Saída de erro: ' + stderr.trim().slice(-600) : ''));
  });

  req.on('aborted', () => { try { filho.kill('SIGTERM'); } catch {} });

  filho.stdin.on('error', () => {}); // se o processo morreu antes de ler o stdin
  filho.stdin.end(prompt, 'utf8');
}

/* GET /api/status — a página chama isto ao abrir para saber se está no modo local. */
function apiStatus(res) {
  const filho = spawn(CLAUDE_BIN, ['--version'], { cwd: PASTA_VAZIA });
  let saida = '', respondeu = false;
  const responder = (o) => { if (respondeu) return; respondeu = true; json(res, 200, o); };
  filho.stdout.on('data', (c) => { saida += c; });
  filho.on('error', () => responder({ modo: 'claude-code', cli: false, mensagem: 'Não encontrei o comando "' + CLAUDE_BIN + '".' }));
  filho.on('close', (code) => responder({ modo: 'claude-code', cli: code === 0, versao: saida.trim().slice(0, 80) }));
  setTimeout(() => responder({ modo: 'claude-code', cli: false, mensagem: 'O "' + CLAUDE_BIN + ' --version" não respondeu.' }), 8000);
}

const servidor = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://' + HOST);
  const caminho = url.pathname;

  if (caminho === '/api/sample') {
    if (req.method !== 'POST') return texto(res, 405, 'Use POST.');
    return apiSample(req, res);
  }
  if (caminho === '/api/status') return apiStatus(res);
  if (caminho === '/' || caminho === '/index.html') return servirArquivo(res, 'index.html');

  const nome = caminho.replace(/^\//, '');
  if (ESTATICOS.has(nome)) return servirArquivo(res, nome);
  return texto(res, 404, 'Não existe por aqui.');
});

servidor.listen(PORTA, HOST, () => {
  console.log('Check-up do Currículo — modo via Claude Code');
  console.log('  página:  http://' + HOST + ':' + PORTA + '/');
  console.log('  motor:   ' + CLAUDE_BIN + ' ' + FLAGS.join(' '));
  console.log('  pasta de trabalho do Claude Code: ' + PASTA_VAZIA + ' (vazia, de propósito)');
  console.log('  tempo máximo por chamada: ' + Math.round(TIMEOUT_MS / 1000) + 's');
  console.log('');
  console.log('Abra o endereço acima no navegador. Ctrl+C encerra.');
});

servidor.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error('A porta ' + PORTA + ' já está em uso. Rode com outra: PORT=8080 node servidor.js');
    process.exit(1);
  }
  throw e;
});

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, () => {
    try { fs.rmSync(PASTA_VAZIA, { recursive: true, force: true }); } catch {}
    process.exit(0);
  });
}
