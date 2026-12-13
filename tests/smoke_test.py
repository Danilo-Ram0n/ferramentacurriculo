"""Teste de fumaça: abre a página no Chromium com a IA simulada,
envia um currículo e confere o laudo.

Uso (de dentro de tests/):
  npm i pdfjs-dist@3.11.174 mammoth@1.6.0
  pip install playwright && playwright install chromium
  python smoke_test.py caminho/do/curriculo.pdf
"""
import asyncio, json, sys, os
HERE=os.path.dirname(os.path.abspath(__file__))
from playwright.async_api import async_playwright
LIB=os.path.join(HERE,'node_modules')+'/'
canned={"resumo":"Teste.","notas":{"leituraAts":80,"conteudo":45,"escrita":60,"senioridade":55,"experienciaVaga":60,"tituloVaga":40},
"checks":[{"categoria":"conteudo","nome":"Resultados quantificados","status":"falha","detalhe":"Nenhum número.","sugestao":"Adicione métricas."},{"categoria":"vaga","nome":"Título","status":"atencao","detalhe":"x","sugestao":"y"},{"categoria":"escrita","nome":"Grafia","status":"ok","detalhe":"ok","sugestao":""}],
"hardSkills":[{"termo":"Java","naVaga":True,"vezesNaVaga":3,"vezesNoCV":0},{"termo":"Spring Boot","naVaga":True,"vezesNaVaga":2,"vezesNoCV":0},{"termo":"Terraform","naVaga":True,"vezesNaVaga":1,"vezesNoCV":0},{"termo":"Inglês avançado","naVaga":True,"vezesNaVaga":1,"vezesNoCV":0}],
"softSkills":[{"termo":"Comunicação","naVaga":True,"vezesNaVaga":1,"vezesNoCV":0}],"tituloSugerido":"Desenvolvedor Backend Java","senioridade":{"nivelCV":"pleno","nivelVaga":"sênior","comentario":"c"},
"reescritas":[{"antes":"Atuei na modernização","depois":"Migrei X <b>","porque":"p"}],"prioridades":["um","dois"]}
MOCK="""
window.__db={};
window.claude={use:async(n)=>{ if(n==='sample'){const f=async(i,o)=>{window.__prompt=i;o&&o.onText&&o.onText({text:'abc'});return{text:'```json\\n'+%s+'\\n```'}};return f}
 if(n==='db'){const db={collection:(c)=>({orderBy:()=>({limit:()=>({get:async()=>({docs:Object.entries(window.__db).map(([id,d])=>({id,data:()=>d}))})})}),doc:(id)=>({set:async(d)=>{window.__db[id]=d},delete:async()=>{delete window.__db[id]}})})};return db}
 return null}};
""" % json.dumps(json.dumps(canned))
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch()
    for w,h,name in [(1280,900,'desk'),(390,844,'mob')]:
      pg=await b.new_page(viewport={'width':w,'height':h})
      errs=[];pg.on('console',lambda m:errs.append(m.text) if m.type in('error','warning') else None);pg.on('pageerror',lambda e:errs.append('PAGEERR '+str(e)))
      async def route(r):
        u=r.request.url
        if 'pdfjs-dist' in u: await r.fulfill(path=LIB+'pdfjs-dist/build/'+u.split('/')[-1],content_type='application/javascript')
        elif 'mammoth' in u: await r.fulfill(path=LIB+'mammoth/mammoth.browser.min.js',content_type='application/javascript')
        elif 'fonts.g' in u: await r.abort()
        else: await r.continue_()
      await pg.route('**/*',route)
      await pg.add_init_script(MOCK)
      await pg.goto('file://'+os.path.join(HERE,'..','index.html'))
      await pg.screenshot(path=f'{HERE}/{name}0.png')
      await pg.set_input_files('#file',sys.argv[1])
      await pg.wait_for_function("document.getElementById('fileinfo').textContent.includes('palavras')",timeout=20000)
      print(await pg.text_content('#fileinfo'))
      if name=='desk': print((await pg.input_value('#cvText'))[:1500])
      await pg.fill('#jobTitle','Desenvolvedor Java Sênior');await pg.fill('#company','Empresa X')
      await pg.fill('#jobText','Buscamos desenvolvedor Java sênior com Spring Boot, microsserviços, Kafka, AWS, Terraform e inglês avançado. '*2)
      await pg.click('#run')
      await pg.wait_for_selector('.score',timeout=10000)
      await pg.wait_for_timeout(1200)
      await pg.screenshot(path=f'{HERE}/{name}1.png',full_page=True)
      if name=='desk':
        print([ (await e.text_content()) for e in await pg.query_selector_all('.ck')][:20])
      print(name,'ERRS',errs)
    await b.close()
asyncio.run(main())
