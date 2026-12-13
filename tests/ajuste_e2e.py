"""Teste ponta a ponta do ajuste: analisa o currículo com uma vaga, pede o ajuste
para 80% e confere a prévia e o arquivo gerado. A IA, o banco e o download são simulados.

Uso (de dentro de tests/):
  npm i pdfjs-dist@3.11.174 mammoth@1.6.0 pdf-lib@1.17.1 jszip@3.10.1
  pip install playwright && playwright install chromium
  python ajuste_e2e.py caminho/do/curriculo.pdf|.docx [pasta_de_saida]
"""
import asyncio, sys, os, base64
from playwright.async_api import async_playwright
HERE=os.path.dirname(os.path.abspath(__file__))
PAGE=os.environ.get('PAGE_DIR', os.path.join(HERE,'..'))
LIB=os.environ.get('LIB_DIR', os.path.join(HERE,'node_modules'))+'/'
OUT=sys.argv[2] if len(sys.argv)>2 else HERE
MOCK=r"""
window.__db={};window.__saved=null;window.__calls=[];
const HARD=['Java','Spring Boot','Kafka','AWS','Terraform','Microsserviços','Inglês avançado','PostgreSQL'];
const SOFT=['Comunicação','Trabalho em equipe'];
const has=(t,k)=>t.toLowerCase().includes(k.toLowerCase());
window.claude={use:async(n)=>{
 if(n==='sample'){return async(input,o)=>{window.__calls.push(input.slice(0,40));
   if(input.startsWith('Você vai editar')){
     const bl=JSON.parse(input.split('<blocos>')[1].split('</blocos>')[0]);
     const miss=JSON.parse(input.match(/Hard skills técnicas da vaga ainda ausentes: (\[.*\])/)[1]);
     const big=bl.filter(b=>!b.fixo&&!b.naoEditar).sort((a,b)=>b.texto.length-a.texto.length)[0];
     const ed=[{id:big.id,texto:big.texto.replace(/\s*$/,'')+' Experiência com '+miss.join(', ')+'.'}];
     const t=bl.find(b=>/Software Developer|Desenvolvedor|Engenheiro de Dados \|/.test(b.texto)&&b.texto.length<60); if(t)ed.push({id:t.id,texto:'Desenvolvedor Java Sênior'});
     return {text:JSON.stringify({edicoes:ed,adicionados:miss,resumo:'Incluí as competências pedidas pela vaga no resumo.'})}}
   const cv=input.split('<curriculo>')[1].split('</curriculo>')[0];
   const hit=HARD.filter(k=>has(cv,k)).length/HARD.length;
   const ai={resumo:'ok',notas:{leituraAts:80,conteudo:60+30*hit,escrita:70,senioridade:60,experienciaVaga:50+40*hit,tituloVaga:has(cv,'Java Sênior')?90:40},checks:[],
     hardSkills:HARD.map(k=>({termo:k,naVaga:true,vezesNaVaga:1,vezesNoCV:0})),softSkills:SOFT.map(k=>({termo:k,naVaga:true,vezesNaVaga:1,vezesNoCV:0})),
     tituloSugerido:'Desenvolvedor Java Sênior',senioridade:{nivelCV:'pleno',nivelVaga:'sênior',comentario:'x'},reescritas:[],prioridades:['a']};
   o&&o.onText&&o.onText({text:'..'});return {text:JSON.stringify(ai)}}}
 if(n==='downloads')return{save:async({filename,data})=>{const b=new Uint8Array(await data.arrayBuffer());window.__saved={filename,b64:btoa(Array.from(b,c=>String.fromCharCode(c)).join(''))}}};
 if(n==='db'){const mk=(id)=>({set:async(d)=>{window.__db[id]=d},update:async(d)=>{Object.assign(window.__db[id],d)},delete:async()=>{delete window.__db[id]}});
   return{collection:()=>({orderBy:()=>({limit:()=>({get:async()=>({docs:Object.entries(window.__db).map(([id,d])=>({id,data:()=>d}))})})}),doc:mk})}}
 return null}};
"""
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path=os.environ.get('CHROME') or None,args=['--no-sandbox'])
    pg=await b.new_page(viewport={'width':1280,'height':900})
    errs=[];pg.on('pageerror',lambda e:errs.append(str(e)));pg.on('console',lambda m:errs.append(m.text) if m.type=='error' else None)
    async def route(r):
      u=r.request.url
      if 'pdfjs-dist' in u: await r.fulfill(path=LIB+'pdfjs-dist/build/'+u.split('/')[-1],content_type='application/javascript')
      elif 'mammoth' in u: await r.fulfill(path=LIB+'mammoth/mammoth.browser.min.js',content_type='application/javascript')
      elif 'pdf-lib' in u: await r.fulfill(path=LIB+'pdf-lib/dist/pdf-lib.min.js',content_type='application/javascript')
      elif 'jszip' in u: await r.fulfill(path=LIB+'jszip/dist/jszip.min.js',content_type='application/javascript')
      elif 'fonts.g' in u: await r.abort()
      else: await r.continue_()
    await pg.route('**/*',route); await pg.add_init_script(MOCK)
    await pg.goto('file://'+os.path.join(PAGE,'index.html'))
    await pg.set_input_files('#file',sys.argv[1])
    await pg.wait_for_function("document.getElementById('fileinfo').textContent.includes('palavras')",timeout=30000)
    await pg.fill('#jobTitle','Desenvolvedor Java Sênior');await pg.fill('#company','Empresa X')
    await pg.fill('#jobText','Desenvolvedor Java Sênior: Java, Spring Boot, microsserviços, Kafka, AWS, Terraform, PostgreSQL, inglês avançado, comunicação e trabalho em equipe.')
    await pg.click('#run'); await pg.wait_for_selector('#adjGo',timeout=20000)
    print('ANTES', await pg.text_content('.big .num'))
    await pg.click('#adjGo'); await pg.wait_for_selector('.adjres, #adjOut .err',timeout=120000)
    print('STEPS', await pg.evaluate("[...document.querySelectorAll('.steps li')].map(l=>l.textContent)"))
    if await pg.query_selector('#adjOut .err'): print('ERRO', await pg.text_content('#adjOut .err'))
    else:
      print('RESULT', (await pg.text_content('.ba')).split())
      print('ADDED', await pg.evaluate("[...document.querySelectorAll('.added li')].map(l=>l.textContent)"))
      await pg.screenshot(path=os.path.join(OUT,'ajuste.png'),full_page=True)
      if await pg.query_selector('#adjDl'):
        await pg.click('#adjDl'); await pg.wait_for_function('window.__saved',timeout=10000)
        s=await pg.evaluate('window.__saved'); open(os.path.join(OUT,s['filename']),'wb').write(base64.b64decode(s['b64'])); print('SAVED',s['filename'])
      await pg.click('#adjView'); await pg.wait_for_timeout(500); print('LAUDO NOVO', await pg.text_content('.big .num'), await pg.text_content('#report p'))
    print('ERRS',errs[:8]); await b.close()
asyncio.run(main())
