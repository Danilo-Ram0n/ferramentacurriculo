"""Teste do pedido de correções sobre a versão já ajustada.

Roda a análise com vaga e perfil, pede o ajuste, e depois envia uma correção em
linguagem natural ("troque a experiência X pelo projeto Y"). Confere que só o bloco
pedido muda, que o resto do currículo continua igual, que o histórico de correções
aparece com o Match Rate antes/depois e os avisos, e que o PDF é remontado.
A IA, o banco e o download são simulados.

Uso (de dentro de tests/): python correcao_e2e.py caminho/do/curriculo.pdf
(mesmas dependências de ajuste_e2e.py)
"""
import asyncio, sys, os, base64, json
HERE=os.path.dirname(os.path.abspath(__file__))
from playwright.async_api import async_playwright
LIB=os.environ.get('LIB_DIR', os.path.join(HERE,'node_modules'))+'/'; PAGE=os.environ.get('PAGE_DIR', os.path.join(HERE,'..'))
JOB="""Java Developer Pleno. Requisitos: Java e Spring em produção, Microsserviços, APIs REST, Integração de sistemas, RabbitMQ / mensageria, MongoDB, Cosmos DB, Docker, Kubernetes, CI/CD, Azure/AKS, Observabilidade (New Relic, Datadog, Grafana), Troubleshooting. Plantão 24/7 (L3). Experiência com varejo/e-commerce. Inglês intermediário. Comunicação clara e objetiva, gosto por desafios e participação ativa na evolução de soluções."""
MOCK=r"""
window.__db={};window.__saved=null;window.__prompts=[];
const HARD=['Java','Spring','Microsserviços','APIs REST','Integração de sistemas','RabbitMQ','MongoDB','Cosmos DB','Docker','Kubernetes','CI/CD','Azure/AKS','New Relic','Datadog','Grafana','Troubleshooting'];
const SOFT=['Comunicação clara e objetiva','Gosto por desafios'];
const REQ=['Plantão 24/7 (L3)','Experiência com varejo/e-commerce','Inglês intermediário'];
const has=(t,k)=>t.toLowerCase().includes(k.toLowerCase());
window.claude={use:async(n)=>{
 if(n==='sample'){return async(input,o)=>{window.__prompts.push(input);
   if(input.startsWith('Este currículo JÁ FOI ajustado')){
     const bl=JSON.parse(input.split('<blocos>')[1].split('</blocos>')[0]);
     window.__fixBlocks=bl;
     const alvo=bl.find(b=>(b.secao||'').includes('Estágio')&&b.texto.length>120)||bl.find(b=>b.papel==='experiencia'&&b.texto.length>120);
     return {text:JSON.stringify({edicoes:[{id:alvo.id,texto:'Participei da migração de um sistema de cadastro PJ, levando o front de Angular 8 para 20 e o back de Java 11 para 17 junto com o time.\n• Reduzi o tempo de build em [X%] após a migração.'}],resumo:'Troquei a descrição do estágio pelo projeto de migração.',avisos:['A palavra-chave Mockito saiu do currículo.'],naoFeito:[]})}}
   if(input.startsWith('Você vai editar')){
     const bl=JSON.parse(input.split('<blocos>')[1].split('</blocos>')[0]);
     const by=re=>bl.find(b=>re.test(b.texto));
     const second=input.includes('PROBLEMAS DA RODADA ANTERIOR');
     const ed=[];
     const sum=bl.find(b=>b.papel==='resumo'&&!/^Summary$/.test(b.texto));
     const sec=x=>bl.find(b=>(b.secao||'').endsWith(x)&&!b.subtitulo); const js=sec('> Javascript'), dev=sec('> DevOps & Cloud'), exp=bl.find(b=>(b.secao||'').endsWith('Full-Stack Developer')&&b.texto.length>200), tit=bl.find(b=>b.id==='b1');
     if(!second){
       ed.push({id:tit.id,texto:'JAVA DEVELOPER PLENO'});
       ed.push({id:sum.id,texto:'**Java Developer Pleno** com foco em **Backend** desde 2022 (3 anos) e **Inglês intermediário**. Experiência com **Java** e **Spring** em produção, **Microsserviços**, **APIs REST**, **Integração de sistemas** e **RabbitMQ / mensageria**, usando **MongoDB** e **Cosmos DB**, **Docker**, **Kubernetes**, **CI/CD** e **Cloud** (**Azure/AKS**). Atuação em **Observabilidade** (**New Relic**, **Datadog**, **Grafana**) e **Troubleshooting**, com **Plantão 24/7 (L3)**. **Experiência com varejo/e-commerce**. Gosto por desafios, **Comunicação** clara e participação ativa na evolução de soluções.'});
       ed.push({id:js.id,texto:'Node.js - Express.js - Nest.js - TypeScript - Angular - Jest - Cypress - Inglês intermediário - Comunicação - Gosto por desafios'});
       ed.push({id:dev.id,texto:'Docker - Kubernetes - CI/CD - Cloud - Azure/AKS - AWS (SQS, SNS, S3, Lambda, ECS, EKS) - RabbitMQ / mensageria - Kafka - Linux - Observabilidade - Troubleshooting - New Relic - Datadog - Grafana - Plantão 24/7 (L3)'});
       ed.push({id:exp.id,texto:'Modernizei sistemas legados em **Java** e **Spring** (Java 7, 8 e 11 para 17 e 21), reduzindo vulnerabilidades críticas em [X%]. Desenvolvi **APIs REST** e **Microsserviços** com Spring Boot e Node.js, com **Integração de sistemas** via **RabbitMQ / mensageria** em contexto de **Experiência com varejo/e-commerce**. Otimizei consultas SQL e NoSQL (**MongoDB**, **Cosmos DB**), reduzindo o tempo de resposta em [X%]. Fiz **Troubleshooting** e **Observabilidade** com **New Relic**, **Datadog** e **Grafana**, em **Plantão 24/7 (L3)**, com **Comunicação** ativa e participação ativa na evolução de soluções.'});
     } else {
       ed.push({id:sum.id,texto:'Desenvolvedor **Java** com foco em backend desde 2022, construindo **microsserviços** e APIs REST com Spring Boot do desenho à sustentação em produção. Conduzi a modernização de sistemas legados (Java 7/8/11 para 17/21) e a integração entre serviços com RabbitMQ, com atenção a desempenho de banco e observabilidade. Para esta vaga, levo experiência prática em **Spring**, mensageria e containers, além do uso diário de IA generativa no desenvolvimento.'});
       ed.push({id:exp.id,texto:'Atuo na modernização de sistemas legados e no desenvolvimento de APIs REST e microsserviços com Spring Boot e Node.js, integrados via RabbitMQ e monitorados com New Relic, Datadog e Grafana.\n• Migrei sistemas de Java 7, 8 e 11 para 17 e 21, reduzindo vulnerabilidades críticas em [X%].\n• Otimizei consultas SQL e NoSQL (MongoDB, Cosmos DB), reduzindo o tempo de resposta em [X%].\n• Diminuí o tempo de resolução de incidentes em [X%] com troubleshooting guiado por métricas.'});
     }
     return {text:JSON.stringify({edicoes:ed,adicionados:['Cosmos DB','Azure/AKS','New Relic','Datadog','Grafana','Plantão 24/7 (L3)','Comunicação'],resumo:'Ajustei resumo e habilidades.'})}}
   const cv=input.split('<curriculo>')[1].split('</curriculo>')[0];
   const hit=HARD.filter(k=>has(cv,k)).length/HARD.length;
   const ai={resumo:'ok',notas:{leituraAts:80,conteudo:65+20*hit,escrita:75,senioridade:65,experienciaVaga:55+35*hit,tituloVaga:has(cv,'Java Developer')?90:45},checks:[],
     hardSkills:HARD.filter(k=>k!=='Kafka').map(k=>({termo:k,importancia:['Cosmos DB','Grafana'].includes(k)?'desejavel':'obrigatorio',alternativas:k==='RabbitMQ'?['Kafka']:[],naVaga:true,vezesNaVaga:1,vezesNoCV:0})),softSkills:SOFT.map(k=>({termo:k,naVaga:true,vezesNaVaga:1,vezesNoCV:0})),requisitos:REQ.map(t=>({termo:t,atende:null})),
     tituloSugerido:'Java Developer Pleno',perfil:input.includes('<perfil>')?{resumo:'O perfil traz um projeto e tecnologias que o currículo não mostra.',faltamNoCurriculo:[{item:'Projeto de migração na Consultoria B (Angular 8→20 e Java 11→17)',relevante:true,onde:'Experiência'},{item:'Azure (AKS) e Grafana',relevante:true,onde:'Habilidades > DevOps & Cloud'}],divergencias:[{item:'Data de início na Empresa A',curriculo:'2024/05',perfil:'mai 2024'}]}:undefined,senioridade:{nivelCV:'pleno',nivelVaga:'pleno',comentario:'x'},reescritas:[],prioridades:['a']};
   return {text:JSON.stringify(ai)}}}
 if(n==='downloads')return{save:async({filename,data})=>{const b=new Uint8Array(await data.arrayBuffer());window.__saved={filename,b64:btoa(Array.from(b,c=>String.fromCharCode(c)).join(''))}}};
 if(n==='db'){const mk=(id)=>({set:async(d)=>{window.__db[id]=d},update:async(d)=>{Object.assign(window.__db[id],d)},delete:async()=>{}});
   return{collection:()=>({orderBy:()=>({limit:()=>({get:async()=>({docs:[]})})}),doc:mk})}}
 return null}};
"""
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path=os.environ.get('CHROME') or None,args=['--no-sandbox'])
    pg=await b.new_page(viewport={'width':1280,'height':900}); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e)))
    async def route(r):
      u=r.request.url
      if 'pdfjs-dist' in u: await r.fulfill(path=LIB+'pdfjs-dist/build/'+u.split('/')[-1],content_type='application/javascript')
      elif 'mammoth' in u: await r.fulfill(path=LIB+'mammoth/mammoth.browser.min.js',content_type='application/javascript')
      elif 'pdf-lib' in u: await r.fulfill(path=LIB+'pdf-lib/dist/pdf-lib.min.js',content_type='application/javascript')
      elif 'jszip' in u: await r.fulfill(path=LIB+'jszip/dist/jszip.min.js',content_type='application/javascript')
      elif 'fonts.g' in u: await r.abort()
      else: await r.continue_()
    await pg.route('**/*',route); await pg.add_init_script(MOCK)
    await pg.goto('file://'+PAGE+'/index.html')
    await pg.set_input_files('#file',sys.argv[1])
    await pg.wait_for_function("document.getElementById('fileinfo').textContent.includes('palavras')",timeout=30000)
    await pg.fill('#jobTitle','Java Developer Pleno'); await pg.fill('#jobText',JOB)
    await pg.set_input_files('#perfilFile',os.path.join(HERE,'perfil_exemplo.txt')); await pg.wait_for_timeout(500)
    print('PERFILINFO', await pg.text_content('#perfilInfo'))
    await pg.click('#run'); await pg.wait_for_selector('#adjGo',timeout=20000)
    print('ANTES', await pg.text_content('.big .num'))
    await pg.screenshot(path=os.path.join(HERE,'laudo.png'),full_page=True)
    print('KWROWS', await pg.evaluate("[...document.querySelectorAll('table.kw tbody tr')].slice(0,8).map(t=>t.innerText.replace(/\\s+/g,' '))"))
    print('CHECKS', await pg.evaluate("[...document.querySelectorAll('.ck')].filter(c=>c.textContent.includes('automática')).map(c=>c.querySelector('b').textContent+': '+c.querySelector('p').textContent).slice(-8)"))
    idx=await pg.evaluate("[...document.querySelectorAll('table.kw tbody tr')].findIndex(t=>t.innerText.startsWith('Azure/AKS'))")
    await pg.evaluate(f"document.querySelectorAll('table.kw tbody tr')[{idx}].querySelector('input[data-kw]').click()")
    await pg.fill('#newKw','GraphQL'); await pg.click('#addKw button')
    await pg.wait_for_timeout(300)
    print('APOS ADD', await pg.text_content('.big .num'), await pg.text_content('#status'))
    print('AZURE OFF', await pg.evaluate("[...document.querySelectorAll('table.kw tbody tr.off')].map(t=>t.cells[0].innerText)"))
    print('PERFILSEC', await pg.evaluate("[...document.querySelectorAll('#report h3')].map(h=>h.textContent).filter(t=>t.includes('resumo profissional'))"), await pg.evaluate("[...document.querySelectorAll('.pfl li')].map(l=>l.textContent)"))
    print('SOPERFIL', await pg.evaluate("[...document.querySelectorAll('table.kw tr')].filter(t=>t.innerText.includes('Só no perfil')).map(t=>t.cells[0].innerText)"))
    print('ATSVIEW', await pg.evaluate("document.querySelector('.atsread p').textContent.slice(-80)"))
    await pg.click('#adjGo'); await pg.wait_for_selector('.adjres, #adjOut .err',timeout=180000)
    if await pg.query_selector('#adjOut .err'):
      print('ERRO', await pg.text_content('#adjOut .err')); ps=await pg.evaluate('window.__prompts'); print([json.loads(p.split('<blocos>')[1].split('</blocos>')[0]) for p in ps if p.startswith('Você vai')][0][12:24]); return
    print('RESULT', (await pg.text_content('.ba')).split())
    print('WARNS', await pg.evaluate("[...document.querySelectorAll('.warns li')].map(l=>l.textContent)"))
    print('ADDED', await pg.evaluate("[...document.querySelectorAll('.added li')].map(l=>l.textContent)"))
    ps=await pg.evaluate('window.__prompts.filter(p=>p.startsWith("Você vai editar"))'); print('PROMPT_OFF', [l for l in ps[0].splitlines() if 'NÃO quer' in l or 'ainda ausentes' in l])
    print('ROUNDS', len(ps)); 
    if len(ps)>1: open(os.path.join(HERE,'feedback2.txt'),'w').write(ps[1].split('PROBLEMAS DA RODADA ANTERIOR (corrija todos):')[1].split('ONDE CADA')[0].strip())
    await pg.screenshot(path=os.path.join(HERE,'correcao.png'),full_page=True)
    print('PERFIL_PROMPT', '<perfil>' in ps[0], [l for l in ps[0].splitlines() if 'ainda ausentes' in l])
    print('ADJ_SECTIONS', await pg.evaluate("[...document.querySelectorAll('.adjres h4')].map(h=>h.textContent)"))
    await pg.click('#adjCmp'); await pg.wait_for_selector('.cmp .pane img',timeout=30000); await pg.wait_for_timeout(500)
    await pg.screenshot(path=os.path.join(HERE,'cmp_pag.png'))
    await pg.click('.cmp .seg button[data-v=txt]'); await pg.wait_for_timeout(500)
    print('DIFF', await pg.evaluate("[document.querySelectorAll('#paneA del').length, document.querySelectorAll('#paneB ins').length]"))
    await pg.screenshot(path=os.path.join(HERE,'cmp_txt.png'))
    await pg.keyboard.press('Escape'); print('CLOSED', await pg.evaluate("!document.querySelector('.cmp')"))
    await pg.set_viewport_size({'width':390,'height':844}); await pg.click('#adjCmp'); await pg.wait_for_selector('.cmp .pane img',timeout=30000); await pg.wait_for_timeout(300); await pg.screenshot(path=os.path.join(HERE,'cmp_mob.png')); await pg.keyboard.press('Escape')
    print('ANTES_FIX', await pg.evaluate("document.querySelector('.ba').innerText.replace(/\\s+/g,' ')"))
    textos_antes=await pg.evaluate("[...document.querySelectorAll('.rw')].map(d=>d.innerText.slice(0,40))")
    await pg.fill('#fixText','troque a experiencia do estagio pelo projeto de migracao, que encaixa melhor nessa vaga')
    await pg.click('#fixGo'); await pg.wait_for_function("document.querySelector('.fixlog')!==null",timeout=120000)
    print('DEPOIS_FIX', await pg.evaluate("document.querySelector('.ba').innerText.replace(/\\s+/g,' ')"))
    print('LOG', await pg.evaluate("[...document.querySelectorAll('.fixlog li')].map(l=>l.innerText.replace(/\\n/g,' | '))"))
    print('BLOCOS_ENVIADOS_COM_ORIGINAL', await pg.evaluate("(window.__fixBlocks||[]).filter(b=>b.originalAntesDoAjuste).length"))
    await pg.click('#adjDl'); await pg.wait_for_function('window.__saved',timeout=10000)
    s=await pg.evaluate('window.__saved'); open(os.path.join(HERE,'correcao_'+s['filename']),'wb').write(base64.b64decode(s['b64'])); print('SAVED','correcao_'+s['filename'])
    print('ERRS',errs); await b.close()
asyncio.run(main())
