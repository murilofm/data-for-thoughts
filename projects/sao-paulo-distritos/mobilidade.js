const chart = document.querySelector('#od-chart');
const scatter = chart.querySelector('svg');
const picker = chart.querySelector('select');
const tip = chart.querySelector('.od-tip');
const readout = chart.querySelector('.od-readout');
const fmt = new Intl.NumberFormat('pt-BR');
const percent = n => (n < 0 ? '−' : n > 0 ? '+' : '') + Math.abs(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const normalize = name => name.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
const colors = ['#b84626', '#e48e77', '#f7d1c7', '#e4e7e5', '#c1e2e2', '#6bb7b7', '#1e7f80'];

async function load(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(url);
  return response;
}
async function rows(url) {
  return (await (await load(url)).text()).trim().split(/\r?\n/).slice(1).map(line => line.split(','));
}
function svgElement(parent, tag, attrs, label = '') {
  const element = document.createElementNS(scatter.namespaceURI, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.textContent = label;
  parent.append(element);
  return element;
}

async function render() {
  const [population, trips, geometry] = await Promise.all([
    rows('./distritos.csv'), rows('./mobilidade.csv'),
    load('../../data/geografia/distritos.json').then(response => response.json())
  ]);
  const census = new Map(population.map(row => [row[2], row.slice(-2).map(Number)]));
  const paths = new Map(geometry.districts.map(d => [normalize(d.name), d.path]));
  const districts = trips.map(([name, first, last]) => {
    const [before, after] = census.get(name);
    const path = paths.get(normalize(name));
    if (!path) throw Error('Distrito sem geometria: ' + name);
    return { name, before, after, first: +first, last: +last, dx: 100 * (after / before - 1), dy: 100 * (last / first - 1), path };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  let selected = districts.find(d => d.name === 'Bela Vista');
  let focused = selected;
  let bounds;
  const maps = [...chart.querySelectorAll('.od-maps svg')].map((svg, index) => {
    const districtLayer = svgElement(svg, 'g', { class: 'od-map-districts' });
    const byPath = new Map();
    for (const d of districts) {
      const value = index === 0 ? d.dx : d.dy;
      const bin = [-30, -15, -5].filter(b => value >= b).length
        + [5, 15, 30].filter(b => value > b).length;
      const path = svgElement(districtLayer, 'path', { d: d.path, fill: colors[bin], 'data-district': d.name });
      byPath.set(path, d);
    }
    const outline = svgElement(svg, 'g', { class: 'od-map-outline', 'aria-hidden': 'true' });
    const selection = svgElement(outline, 'path', { class: 'od-map-selection' });
    const hover = svgElement(outline, 'path', { class: 'od-map-hover' });
    svg.addEventListener('pointermove', event => preview(byPath.get(event.target), event.clientX, event.clientY));
    svg.addEventListener('pointerleave', () => preview());
    svg.addEventListener('click', event => {
      const district = byPath.get(event.target);
      if (district) choose(district);
    });
    return { selection, hover };
  });
  const ranges = ['< −30%', '−30 a −15%', '−15 a −5%', '−5 a +5%', '+5 a +15%', '+15 a +30%', '> +30%'];
  for (const [i, range] of ranges.entries()) {
    const item = document.createElement('li');
    const swatch = document.createElement('span');
    swatch.style.backgroundColor = colors[i];
    item.append(swatch, range);
    chart.querySelector('.od-legend ul').append(item);
  }

  const axes = svgElement(scatter, 'g', { 'aria-hidden': 'true' });
  const dots = svgElement(scatter, 'g', {});
  for (const d of districts) {
    picker.add(new Option(d.name, d.name));
    d.dot = svgElement(dots, 'circle', {
      r: 4.5, class: d.dx < 0 && d.dy > 0 ? 'od-dot od-drop-rise' : 'od-dot',
      role: 'button', 'aria-label': d.name + ', moradores ' + percent(d.dx) + ', viagens ' + percent(d.dy)
    });
    d.dot.addEventListener('focus', () => {
      setTabStop(d);
      const box = scatter.getBoundingClientRect();
      preview(d, box.left + d.px, box.top + d.py);
    });
  }
  const overlay = svgElement(scatter, 'g', { class: 'od-overlay', 'aria-hidden': 'true' });
  const ring = svgElement(overlay, 'circle', { r: 7, class: 'od-ring' });
  const hoverRing = svgElement(overlay, 'circle', { r: 7, class: 'od-ring od-hover-ring' });
  const outlierLabel = svgElement(overlay, 'text', { class: 'od-point-label', 'text-anchor': 'end' });
  const selectionLabel = svgElement(overlay, 'text', { class: 'od-point-label' });
  const outlier = districts.find(d => d.dx > 45);

  function position(element, d) {
    element.setAttribute('cx', d.px);
    element.setAttribute('cy', d.py);
  }
  function setTabStop(d) {
    focused.dot.setAttribute('tabindex', '-1');
    focused = d;
    focused.dot.setAttribute('tabindex', '0');
  }
  function preview(d, clientX, clientY) {
    for (const map of maps) map.hover.setAttribute('d', d && d !== selected ? d.path : '');
    hoverRing.style.display = d && d !== selected ? '' : 'none';
    if (d) position(hoverRing, d);
    tip.hidden = !d;
    if (!d) return;
    tip.textContent = d.name + ' · Moradores ' + percent(d.dx) + ' · Viagens ' + percent(d.dy);
    const box = chart.getBoundingClientRect();
    tip.style.left = Math.max(0, Math.min(clientX - box.left + 10, box.width - tip.offsetWidth)) + 'px';
    const above = clientY - tip.offsetHeight - 10 >= 0;
    tip.style.top = (clientY - box.top + (above ? -tip.offsetHeight - 10 : 12)) + 'px';
  }
  function placeSelectionLabel() {
    selectionLabel.textContent = selected === outlier ? '' : selected.name;
    if (selected === outlier) return;
    const width = selectionLabel.getComputedTextLength();
    const { px, py } = selected;
    const candidates = [[px + 10, py + 4], [px - width - 10, py + 4], [px - width / 2, py - 10], [px - width / 2, py + 20]];
    const { left, right, top, bottom } = bounds;
    let best;
    let min = Infinity;
    for (const [x, y] of candidates) {
      const overlaps = districts.filter(d => d !== selected && d.px >= x - 6 && d.px <= x + width + 6 && d.py >= y - 16 && d.py <= y + 6).length;
      const outside = x < left || x + width > right || y - 12 < top || y > bottom;
      const score = overlaps + (outside ? districts.length : 0);
      if (score < min) {
        best = [x, y];
        min = score;
      }
    }
    selectionLabel.setAttribute('x', Math.max(left, Math.min(best[0], right - width)));
    selectionLabel.setAttribute('y', Math.max(top + 12, Math.min(best[1], bottom)));
  }
  function choose(d) {
    selected.dot.setAttribute('aria-pressed', 'false');
    selected = d;
    selected.dot.setAttribute('aria-pressed', 'true');
    setTabStop(d);
    picker.value = d.name;
    position(ring, d);
    for (const map of maps) map.selection.setAttribute('d', d.path);
    placeSelectionLabel();
    readout.replaceChildren();
    const heading = document.createElement('strong');
    heading.textContent = d.name;
    readout.append(heading);
    for (const [label, delta, first, last] of [['Moradores', d.dx, d.before, d.after], ['Viagens ao volante', d.dy, d.first, d.last]]) {
      const row = document.createElement('div');
      const change = document.createElement('b');
      change.textContent = percent(delta);
      row.append(label + ' ', change, ' (' + fmt.format(first) + ' → ' + fmt.format(last) + ')');
      readout.append(row);
    }
  }
  function draw() {
    axes.replaceChildren();
    const width = scatter.clientWidth;
    const left = 43, right = width - 16, top = 49, bottom = 327;
    bounds = { left, right, top, bottom };
    scatter.setAttribute('viewBox', '0 0 ' + width + ' 391');
    const x = n => left + (Math.min(45, n) + 22) / 67 * (right - left);
    const y = n => bottom - (n + 65) / 160 * (bottom - top);
    const label = (px, py, str, anchor = 'start', className = '') =>
      svgElement(axes, 'text', { x: px, y: py, 'text-anchor': anchor, class: className }, str);
    for (const n of [-20, 0, 20, 40]) {
      svgElement(axes, 'line', { x1: x(n), x2: x(n), y1: top, y2: bottom, class: n ? '' : 'od-zero' });
      label(x(n), bottom + 19, percent(n), 'middle');
    }
    for (const n of [-50, -25, 0, 25, 50, 75]) {
      svgElement(axes, 'line', { x1: left, x2: right, y1: y(n), y2: y(n), class: n ? '' : 'od-zero' });
      label(left - 5, y(n) + 4, percent(n), 'end');
    }
    label(left, 22, 'Variação de viagens ao volante, 2017–2023');
    label(right, 376, 'Variação de moradores, 2010–2022', 'end');
    for (const [px, py, residents, trips, anchor, important] of [
      [left + 2, top, 'Menos moradores', 'mais viagens', 'start', true],
      [right, top, 'Mais moradores', 'mais viagens', 'end', false],
      [left + 2, bottom - 16, 'Menos moradores', 'menos viagens', 'start', false],
      [right, bottom - 16, 'Mais moradores', 'menos viagens', 'end', false]
    ]) {
      const className = important ? 'od-quadrant od-quadrant-main' : 'od-quadrant';
      label(px, py, residents, anchor, className);
      label(px, py + 11, trips, anchor, className);
    }
    for (const d of districts) {
      d.px = x(d.dx);
      d.py = y(d.dy);
      position(d.dot, d);
    }
    outlierLabel.textContent = outlier.name + ' ' + percent(outlier.dx) + ' →';
    outlierLabel.setAttribute('x', outlier.px - 8);
    outlierLabel.setAttribute('y', outlier.py - 9);
    position(ring, selected);
    placeSelectionLabel();
    preview();
  }
  function nearest(event) {
    const box = scatter.getBoundingClientRect();
    let closest;
    let limit = 14 ** 2;
    for (const d of districts) {
      const distance = (event.clientX - box.left - d.px) ** 2 + (event.clientY - box.top - d.py) ** 2;
      if (distance > limit) continue;
      closest = d;
      limit = distance;
    }
    return closest;
  }
  scatter.addEventListener('pointermove', event => preview(nearest(event), event.clientX, event.clientY));
  scatter.addEventListener('pointerleave', () => preview());
  scatter.addEventListener('focusout', () => preview());
  scatter.addEventListener('click', event => {
    const d = nearest(event);
    if (d) choose(d);
  });
  scatter.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(focused);
    }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      const index = (districts.indexOf(focused) + step + districts.length) % districts.length;
      districts[index].dot.focus();
    }
  });
  picker.addEventListener('change', () => {
    preview();
    choose(districts.find(d => d.name === picker.value));
  });
  for (const d of districts) {
    d.dot.setAttribute('tabindex', '-1');
    d.dot.setAttribute('aria-pressed', 'false');
  }
  chart.hidden = false;
  draw();
  choose(selected);
  new ResizeObserver(draw).observe(scatter);
}
render().catch(console.error);
