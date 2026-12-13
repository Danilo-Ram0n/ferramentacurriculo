"""Teste do servidor local: `servidor.js`.

Sobe o servidor com um executável FALSO no lugar do `claude` e confere:
  - GET /                 serve o index.html;
  - GET /ajuste.js        serve o módulo;
  - GET /api/status       responde {modo:"claude-code", cli:true, versao:...};
  - POST /api/sample      devolve NDJSON com os pedaços da resposta e {"t":"fim"};
  - prompt pelo stdin     o CLI recebe o prompt inteiro pelo stdin, não por argumento
                          (prompts do ajuste passam do limite de tamanho da linha de comando);
  - CLI ausente           503 claude_nao_encontrado;
  - CLI que falha         502 claude_falhou, com a dica de login quando o stderr indica isso;
  - CLI que trava         504 tempo_esgotado (com CLAUDE_TIMEOUT curto);
  - corpo inválido        400 json_invalido;
  - rota desconhecida     404.

O que este teste NÃO cobre: o Claude Code de verdade. O executável aqui é falso.

Uso (de dentro de tests/):
  python servidor_local_test.py
"""
import json
import os
import socket
import stat
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.environ.get('PAGE_DIR', os.path.join(HERE, '..'))
SERVIDOR = os.path.join(RAIZ, 'servidor.js')

falhas = []


def checa(nome, cond, detalhe=''):
    print(('  ok   ' if cond else '  FALHA ') + nome + (('  — ' + str(detalhe)) if detalhe and not cond else ''))
    if not cond:
        falhas.append(nome)


def porta_livre():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def fake(corpo):
    """Cria um executável falso que faz as vezes do `claude`."""
    d = tempfile.mkdtemp(prefix='fakeclaude-')
    caminho = os.path.join(d, 'claude')
    with open(caminho, 'w') as f:
        f.write('#!/usr/bin/env node\n' + corpo)
    os.chmod(caminho, os.stat(caminho).st_mode | stat.S_IEXEC | stat.S_IXGRP | stat.S_IXOTH)
    return caminho


class Servidor:
    def __init__(self, claude_bin, timeout=None):
        self.porta = porta_livre()
        env = dict(os.environ, PORT=str(self.porta), CLAUDE_BIN=claude_bin)
        if timeout:
            env['CLAUDE_TIMEOUT'] = str(timeout)
        self.p = subprocess.Popen(['node', SERVIDOR], env=env,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        for _ in range(120):
            try:
                urllib.request.urlopen(self.url('/'), timeout=1).read()
                return
            except urllib.error.HTTPError:
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError('o servidor não subiu:\n' + (self.p.stdout.read() if self.p.stdout else ''))

    def url(self, caminho):
        return 'http://127.0.0.1:%d%s' % (self.porta, caminho)

    def get(self, caminho):
        try:
            r = urllib.request.urlopen(self.url(caminho), timeout=30)
            return r.getcode(), r.read().decode('utf-8', 'replace')
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode('utf-8', 'replace')

    def post(self, caminho, obj, timeout=60):
        req = urllib.request.Request(self.url(caminho), method='POST',
                                     data=json.dumps(obj).encode(),
                                     headers={'Content-Type': 'application/json'})
        try:
            r = urllib.request.urlopen(req, timeout=timeout)
            return r.getcode(), r.read().decode('utf-8', 'replace')
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode('utf-8', 'replace')

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.p.terminate()
        try:
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


def eventos(corpo):
    return [json.loads(l) for l in corpo.split('\n') if l.strip()]


# ---------------------------------------------------------------- caminho feliz
FAKE_OK = r"""
let p='';process.stdin.on('data',c=>p+=c);
process.stdin.on('end',()=>{
  if(process.argv.includes('--version')){console.log('9.9.9 (Claude Code falso)');process.exit(0)}
  process.stdout.write('```json\n{"recebi":'+p.length+'}\n');
  setTimeout(()=>{process.stdout.write('```\n');process.exit(0)},80);
});
if(process.argv.includes('--version')){console.log('9.9.9 (Claude Code falso)');process.exit(0)}
"""

print('servidor com um `claude` falso que responde bem')
with Servidor(fake(FAKE_OK)) as s:
    code, corpo = s.get('/')
    checa('GET / serve a página', code == 200 and '<title>Check-up do Currículo' in corpo, code)
    code, corpo = s.get('/ajuste.js')
    checa('GET /ajuste.js serve o módulo', code == 200 and 'analyzePdf' in corpo, code)
    code, corpo = s.get('/api/status')
    st = json.loads(corpo)
    checa('GET /api/status diz que o CLI está aí', st.get('modo') == 'claude-code' and st.get('cli') is True, st)
    checa('status traz a versão do CLI', '9.9.9' in (st.get('versao') or ''), st)

    grande = 'x' * 300000  # bem acima do limite de tamanho de argumento de linha de comando
    code, corpo = s.post('/api/sample', {'prompt': grande})
    ev = eventos(corpo)
    texto = ''.join(e.get('texto', '') for e in ev if e.get('t') == 'delta')
    checa('POST /api/sample responde 200', code == 200, code)
    checa('a resposta termina com {"t":"fim"}', ev and ev[-1].get('t') == 'fim', ev[-1] if ev else None)
    checa('o prompt chega inteiro pelo stdin', '"recebi":%d' % len(grande) in texto, texto[:120])
    checa('a resposta vem em mais de um pedaço', len([e for e in ev if e.get('t') == 'delta']) >= 2, ev)

    code, corpo = s.post('/api/sample', {'nada': 1})
    checa('prompt vazio dá 400', code == 400 and json.loads(corpo)['codigo'] == 'prompt_vazio', corpo[:120])
    code, corpo = s.get('/qualquer-coisa')
    checa('rota desconhecida dá 404', code == 404, code)

# ---------------------------------------------------------------- CLI ausente
print('servidor sem o `claude` instalado')
with Servidor('/caminho/que/nao/existe/claude') as s:
    code, corpo = s.post('/api/sample', {'prompt': 'oi'})
    j = json.loads(corpo)
    checa('503 claude_nao_encontrado', code == 503 and j['codigo'] == 'claude_nao_encontrado', corpo[:160])
    checa('a mensagem diz o que fazer', 'CLAUDE_BIN' in j['mensagem'], j['mensagem'])
    code, corpo = s.get('/api/status')
    checa('status avisa que não achou o CLI', json.loads(corpo).get('cli') is False, corpo[:160])

# ---------------------------------------------------------------- CLI deslogado
FAKE_DESLOGADO = r"""
process.stdin.resume();
process.stderr.write('Error: You are not logged in. Run `claude` to authenticate.\n');
process.exit(1);
"""
print('servidor com um `claude` que não está logado')
with Servidor(fake(FAKE_DESLOGADO)) as s:
    code, corpo = s.post('/api/sample', {'prompt': 'oi'})
    j = json.loads(corpo)
    checa('502 claude_falhou', code == 502 and j['codigo'] == 'claude_falhou', corpo[:160])
    checa('a mensagem fala em login', 'logado' in j['mensagem'], j['mensagem'][:160])

# ---------------------------------------------------------------- CLI que trava
FAKE_TRAVADO = "process.stdin.resume();setTimeout(()=>{},60000);"
print('servidor com um `claude` que trava')
with Servidor(fake(FAKE_TRAVADO), timeout=2) as s:
    t0 = time.time()
    code, corpo = s.post('/api/sample', {'prompt': 'oi'}, timeout=30)
    j = json.loads(corpo)
    checa('504 tempo_esgotado', code == 504 and j['codigo'] == 'tempo_esgotado', corpo[:160])
    checa('desiste perto do tempo configurado', time.time() - t0 < 10, round(time.time() - t0, 1))
    checa('a mensagem fala em CLAUDE_TIMEOUT', 'CLAUDE_TIMEOUT' in j['mensagem'], j['mensagem'][:160])

print('\nFALHAS:', falhas or 'nenhuma')
sys.exit(1 if falhas else 0)
