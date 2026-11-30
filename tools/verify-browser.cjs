// Browser checks for the static pages. Uses Playwright and the runner's Chrome.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const base = process.env.SITE_URL || 'http://127.0.0.1:8175';
const dirs = fs.readdirSync('projects',{withFileTypes:true}).filter(d => d.isDirectory()).map(d => d.name);

async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || undefined,headless:true});
  const failures = [];
  try {
    for (const width of [400,1280]) {
      const page = await browser.newPage({viewport:{width,height:850},locale:'pt-BR'});
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      page.on('response', response => {
        if (response.url().startsWith(base) && response.status() >= 400)
          errors.push(response.status() + ' ' + response.url());
      });
      await page.goto(base);
      const search = page.getByRole('searchbox');
      await search.fill('energia');
      if ((await page.locator('#archive-status').textContent()) !== '1 publicação') throw Error('Busca no arquivo');
      for (const slug of dirs) {
        if (!fs.existsSync(path.join('projects',slug,'index.html'))) continue;
        try {
          await page.goto(base + '/projects/' + slug + '/');
          const figure = page.locator('[data-figure]');
          if (await figure.count()) {
            await page.waitForFunction(() => {
              const x=document.querySelector('[data-figure]');
              return x.dataset.state === 'ready' || x.dataset.state === 'error';
            },{},{timeout:30000});
            if (await figure.getAttribute('data-state') !== 'ready') throw Error('Falha ao carregar a figura');
            if ((await figure.innerText()).trim().length < 10) throw Error('Figura vazia');
            // Exercise visible native menus. Each project supplies its own data and labels.
            for(const select of (await figure.locator('select').all()).slice(0,2)) {
              if (!await select.isVisible() || await select.isDisabled()) continue;
              const choices = select.locator('option:not([disabled])');
              if (await choices.count()>1) await select.selectOption({index:1});
            }
          }
          if (slug==='sao-paulo-distritos') {
            const chart = page.locator('#od-chart');
            await chart.getByRole('button').first().waitFor();
            if (await chart.getByRole('button').count() !== 96) throw Error('Gráfico OD incompleto');
            const plot = await chart.locator(':scope > svg').boundingBox();
            const picker = await chart.locator('.od-picker').boundingBox();
            if (!plot || !picker || plot.height < 380 || picker.y < plot.y + plot.height - 1)
              throw Error('Controles sobre o gráfico OD');
            const maps = chart.locator('.od-maps svg');
            if (await maps.count() !== 2) throw Error('Mapas OD ausentes');
            const leftMap = await maps.nth(0).boundingBox();
            const rightMap = await maps.nth(1).boundingBox();
            if (!leftMap || !rightMap || Math.abs(leftMap.y - rightMap.y) > 1 || rightMap.x < leftMap.x + leftMap.width)
              throw Error('Mapas OD fora de duas colunas');
            for (const map of await maps.all()) {
              if (await map.locator('.od-map-districts path').count() !== 96) throw Error('Mapa OD incompleto');
              const path = map.locator('[data-district="Cambuci"]');
              await path.dispatchEvent('pointermove', { clientX: 120, clientY: 350 });
              if (await chart.locator('.od-map-hover[d]:not([d=""])').count() !== 2 ||
                  !await chart.locator('.od-tip').isVisible()) throw Error('Destaque OD desvinculado');
              await path.dispatchEvent('click');
              if (!(await chart.locator('figcaption').innerText()).includes('−37%') ||
                  await chart.locator('.od-map-selection[d]:not([d=""])').count() !== 2)
                throw Error('Seleção de Cambuci no mapa OD');
              await chart.getByRole('combobox', {name:'Distrito no gráfico e nos mapas'}).selectOption('Bela Vista');
            }
            const tabStop = chart.locator('circle[tabindex="0"]');
            if (await tabStop.count() !== 1) throw Error('Navegação por teclado no gráfico OD');
            await tabStop.press('ArrowRight');
            await tabStop.press('Enter');
            if (await tabStop.getAttribute('aria-pressed') !== 'true' || await tabStop.count() !== 1)
              throw Error('Seleção pelo teclado no gráfico OD');
            console.log('OD verified at ' + width + ' px');
            await page.getByRole('combobox',{name:'Distrito',exact:true}).selectOption('Barra Funda');
            await page.getByRole('combobox',{name:'Medida',exact:true}).selectOption('percent');
            if ((await page.locator('#chosen-delta').innerText())!=='+132,5%') throw Error('Variação inesperada para Barra Funda');
            await page.locator('details summary').click();
            if (await page.locator('tbody tr').count()!==96) throw Error('Tabela incompleta');
          }
          const overflow = await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+2);
          if (overflow) throw Error('Rolagem horizontal da página');
        } catch(e) { failures.push(width + ' px ' + slug + ': ' + e.message); }
        failures.push(...errors.splice(0).map(e=>width+' px '+slug+': '+e));
      }
      await page.close();
    }
  } finally { await browser.close(); }
  if (failures.length) throw Error(failures.join('\n'));
  console.log(dirs.length + ' páginas de subprojetos verificadas em dois tamanhos.');
}
run().catch(err=>{console.error(err);process.exitCode=1;});
