"""Teste ponta a ponta do modo local.

Sobe o `servidor.js` com um executável FALSO no lugar do `claude`, abre a página pelo
servidor (http://127.0.0.1:porta/, não file://) e confere o caminho inteiro sem nenhuma
capability do Claude:

  - a página detecta o modo local (classe `local` no body e a faixa no cabeçalho);
  - a análise com vaga vai para POST /api/sample e volta com o laudo na tela;
  - nada do currículo fica guardado: o localStorage segue limpo e recarregar zera a análise;
  - o ajuste roda e o arquivo ajustado baixa pelo `<a download>` (sem a capability
    `downloads`);
  - com o `claude` ausente, a página mostra o erro em vez de quebrar.

O que este teste NÃO cobre: o Claude Code de verdade. O executável é falso, e a
qualidade das respostas da IA não é testada aqui.

Uso (de dentro de tests/):
  npm i pdfjs-dist@3.11.174 mammoth@1.6.0 pdf-lib@1.17.1 jszip@3.10.1
  pip install playwright && playwright install chromium
  python modo_local_e2e.py caminho/do/curriculo.pdf
"""
import asyncio, json, os, socket, stat, subprocess, sys, tempfile, time
import urllib.error, urllib.request
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.environ.get('PAGE_DIR', os.path.join(HERE, '..'))
LIB = os.environ.get('LIB_DIR', os.path.join(HERE, 'node_modules')) + '/'
SERVIDOR = os.path.join(RAIZ, 'servidor.js')
CV = sys.argv[1] if len(sys.argv) > 1 else None

JOB = ("Desenvolvedor Backend Java Pleno. Requisitos: Java, Spring Boot, Kafka, AWS, "
       "Terraform, Microsserviços, PostgreSQL. Inglês avançado. Comunicação clara.")

# `claude` falso: lê o prompt pelo stdin e devolve o JSON que a página espera.
FAKE = r"""
let p='';process.stdin.setEncoding('utf8');
if(process.argv.includes('--version')){console.log('9.9.9 (falso)');process.exit(0)}
process.stdin.on('data',c=>p+=c);
process.stdin.on('end',()=>{
  const HARD=['Java','Spring Boot','Kafka','AWS','Terraform','Microsserviços','Inglês avançado','PostgreSQL'];
  const has=(t,k)=>t.toLowerCase().includes(k.toLowerCase());
  let out;
  if(p.startsWith('Este currículo JÁ FOI ajustado')){
    const bl=JSON.parse(p.split('<blocos>')[1].split('</blocos>')[0]);
    const alvo=bl.filter(b=>b.papel==='experiencia'&&b.texto.length>120).sort((a,b)=>b.texto.length-a.texto.length)[0]||bl[0];
    out={edicoes:[{id:alvo.id,texto:'Reescrevi esta experiência a pedido do candidato, com o foco que ele indicou.\n• Reduzi o tempo de resposta em [X%].'}],
         resumo:'Refiz só a experiência pedida.',avisos:[],naoFeito:[]};
  } else if(p.startsWith('Você vai editar')){
    const bl=JSON.parse(p.split('<blocos>')[1].split('</blocos>')[0]);
    const miss=JSON.parse(p.match(/Hard skills técnicas da vaga ainda ausentes: (\[.*\])/)[1]);
    const big=bl.filter(b=>!b.fixo&&!b.naoEditar).sort((a,b)=>b.texto.length-a.texto.length)[0];
    const ed=[{id:big.id,texto:big.texto.replace(/\s*$/,'')+' Experiência com '+miss.join(', ')+'.'}];
    out={edicoes:ed,adicionados:miss,resumo:'Incluí as competências pedidas pela vaga.'};
  } else {
    const cv=p.split('<curriculo>')[1].split('</curriculo>')[0];
    const hit=HARD.filter(k=>has(cv,k)).length/HARD.length;
    out={resumo:'ok',
      notas:{leituraAts:80,conteudo:60+25*hit,escrita:75,senioridade:65,experienciaVaga:50+40*hit,tituloVaga:60},
      checks:[],
      hardSkills:HARD.map(k=>({termo:k,importancia:'obrigatorio',alternativas:[],naVaga:true,vezesNaVaga:1,vezesNoCV:0})),
      softSkills:[{termo:'Comunicação',naVaga:true,vezesNaVaga:1,vezesNoCV:0}],
      requisitos:[],tituloSugerido:'Desenvolvedor Backend Java',
      senioridade:{nivelCV:'pleno',nivelVaga:'pleno',comentario:'x'},reescritas:[],prioridades:['a']};
  }
  // em dois pedaços, para exercitar o fluxo em NDJSON da página
  process.stdout.write('```json\n'+JSON.stringify(out));
  setTimeout(()=>{process.stdout.write('\n```\n');process.exit(0)},60);
});
"""

falhas = []


def checa(nome, cond, detalhe=''):
    print(('  ok   ' if cond else '  FALHA ') + nome + (('  — ' + str(detalhe)) if detalhe and not cond else ''))
    if not cond:
        falhas.append(nome)


def porta_livre():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def fake_bin(corpo):
    d = tempfile.mkdtemp(prefix='fakeclaude-')
    c = os.path.join(d, 'claude')
    open(c, 'w').write('#!/usr/bin/env node\n' + corpo)
    os.chmod(c, os.stat(c).st_mode | stat.S_IEXEC | stat.S_IXGRP | stat.S_IXOTH)
    return c


def sobe(claude_bin):
    porta = porta_livre()
    env = dict(os.environ, PORT=str(porta), CLAUDE_BIN=claude_bin)
    p = subprocess.Popen(['node', SERVIDOR], env=env, stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, text=True)
    for _ in range(120):
        try:
            urllib.request.urlopen('http://127.0.0.1:%d/' % porta, timeout=1).read()
            return p, porta
        except urllib.error.HTTPError:
            return p, porta
        except Exception:
            time.sleep(0.1)
    raise RuntimeError('o servidor não subiu')


async def rota(r):
    u = r.request.url
    if 'pdfjs-dist' in u:
        await r.fulfill(path=LIB + 'pdfjs-dist/build/' + u.split('/')[-1], content_type='application/javascript')
    elif 'mammoth' in u:
        await r.fulfill(path=LIB + 'mammoth/mammoth.browser.min.js', content_type='application/javascript')
    elif 'pdf-lib' in u:
        await r.fulfill(path=LIB + 'pdf-lib/dist/pdf-lib.min.js', content_type='application/javascript')
    elif 'jszip' in u:
        await r.fulfill(path=LIB + 'jszip/dist/jszip.min.js', content_type='application/javascript')
    elif 'fonts.g' in u:
        await r.abort()
    else:
        await r.continue_()


async def main():
    if not CV or not os.path.exists(CV):
        print('Passe o caminho de um currículo em PDF ou DOCX.'); sys.exit(2)

    async with async_playwright() as pw:
        b = await pw.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])

        # ---------------- com o `claude` (falso) funcionando ----------------
        proc, porta = sobe(fake_bin(FAKE))
        try:
            ctx = await b.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
            pg = await ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.route('**/*', rota)
            await pg.goto('http://127.0.0.1:%d/' % porta)
            await pg.wait_for_timeout(900)

            local = await pg.evaluate('document.body.classList.contains("local")')
            faixa = (await pg.text_content('#localtag') or '').strip()
            print('faixa:', faixa)
            checa('a página entra em modo local', local, local)
            checa('a faixa fala do Claude Code', 'Claude Code' in faixa, faixa)

            await pg.set_input_files('#file', CV)
            await pg.wait_for_function('document.getElementById("cvText").value.length>200', timeout=30000)
            await pg.fill('#jobTitle', 'Desenvolvedor Backend Java')
            await pg.fill('#company', 'Empresa X')
            await pg.fill('#jobText', JOB)
            await pg.click('#run')
            # a pílula precisa aparecer enquanto o Claude Code "pensa"
            try:
                await pg.wait_for_selector('#localpill.on', timeout=8000)
                pilula = True
            except Exception:
                pilula = False
            checa('a pílula "Claude Code pensando" aparece', pilula)
            await pg.wait_for_selector('.score', timeout=120000)
            nota = (await pg.text_content('.score') or '').strip()
            print('nota:', nota.replace('\n', ' ')[:40])
            checa('o laudo aparece', bool(nota), nota)

            guardado = await pg.evaluate('JSON.stringify(Object.entries(localStorage))')
            checa('nada do currículo vai para o localStorage',
                  'Desenvolvedor' not in guardado and 'curriculo' not in guardado.lower(), guardado[:120])

            # o ajuste precisa do arquivo carregado nesta sessão, então vem antes do reload
            await pg.wait_for_selector('#adjGo', timeout=30000)
            await pg.click('#adjGo')
            await pg.wait_for_selector('#adjDl', timeout=300000)
            depois = (await pg.text_content('.adjres .ba') or '').strip().replace('\n', ' ')
            print('ajuste:', depois[:80])
            # correção pedida pelo candidato, passando pelo servidor local
            await pg.fill('#fixText', 'troque o foco dessa experiencia para o que encaixa melhor na vaga')
            await pg.click('#fixGo')
            await pg.wait_for_function("document.querySelector('.fixlog')!==null", timeout=300000)
            log = await pg.eval_on_selector_all('.fixlog li', 'e=>e.map(x=>x.innerText.replace(/\\n/g," | "))')
            print('correção:', (log or [''])[0][:110])
            checa('a correção roda pelo servidor local', bool(log))
            checa('a correção mede o Match Rate de novo', 'Match Rate' in ((log or [''])[0]))

            async with pg.expect_download(timeout=60000) as dl_info:
                await pg.click('#adjDl')
            dl = await dl_info.value
            nome = dl.suggested_filename
            caminho = os.path.join(tempfile.mkdtemp(), nome)
            await dl.save_as(caminho)
            tam = os.path.getsize(caminho)
            print('baixado:', nome, tam, 'bytes')
            checa('o arquivo ajustado baixa pelo <a download>', nome.endswith(('.pdf', '.docx')) and tam > 1000,
                  (nome, tam))

            await pg.reload()
            await pg.wait_for_timeout(900)
            depois_reload = await pg.evaluate('JSON.stringify(Object.entries(localStorage))')
            vazio = await pg.evaluate("!document.querySelector('.score') && !document.querySelector('#history')")
            checa('recarregar não traz nada de volta', vazio, depois_reload[:120])
            checa('sem erro de JavaScript', not errs, errs)
            await ctx.close()
        finally:
            proc.terminate()

        # ---------------- sem o `claude` instalado ----------------
        proc, porta = sobe('/caminho/que/nao/existe/claude')
        try:
            pg = await b.new_page(viewport={'width': 1280, 'height': 900})
            await pg.route('**/*', rota)
            await pg.goto('http://127.0.0.1:%d/' % porta)
            await pg.wait_for_timeout(900)
            faixa = (await pg.text_content('#localtag') or '').strip()
            print('faixa sem CLI:', faixa)
            checa('a faixa avisa que falta o Claude Code', 'sem IA' in faixa or 'não encontr' in faixa.lower(), faixa)
            await pg.fill('#cvText', 'Fulano de Tal. Desenvolvedor. ' + ('palavra ' * 80))
            await pg.click('#run')
            await pg.wait_for_timeout(1200)
            st = (await pg.text_content('#status') or '').strip()
            print('status:', st)
            checa('a página explica por que a IA não respondeu', 'Claude Code' in st or 'claude' in st.lower(), st)
            await pg.close()
        finally:
            proc.terminate()

        await b.close()

    print('\nFALHAS:', falhas or 'nenhuma')
    sys.exit(1 if falhas else 0)

asyncio.run(main())
