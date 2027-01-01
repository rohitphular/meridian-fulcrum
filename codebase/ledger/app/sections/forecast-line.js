import { esc } from '../core/utils.js';
import { cardHead } from '../core/ui.js';

// The line of Forecast (1.0): what all the accounts together hold at the end
// of each day, with the lowest day marked. Every place on it is the server's,
// as a share of the width and the height (forecast-line.gs); this draws it.
// The words are HTML over the drawing, so they keep their size at any width.

const _share = value => Number(value).toFixed(2);

const _readable = line => line !== null && typeof line === 'object' && Array.isArray(line.points) && line.points.length > 1
  && [line.low, line.from, line.to].every(one => one !== null && typeof one === 'object');

export function lineCard(line) {
  if (!_readable(line)) return '';
  const path = line.points.map(point => `${_share(point.x)},${_share(point.y)}`).join(' ');
  const low = line.low, at = `left:${_share(low.x)}%;top:${_share(low.y)}%`;
  return `<div class="card fcl" id="fcLine">${cardHead(line.title)}<div class="fcl-plot" role="img" aria-label="${esc(line.label)}">`
    + '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'
    + (typeof line.zero === 'number' ? `<line class="fcl-zero" x1="0" x2="100" y1="${_share(line.zero)}" y2="${_share(line.zero)}"/>` : '')
    + (line.filled === true ? `<polygon class="fcl-area" points="0,100 ${path} 100,100"/>` : '') + `<polyline class="fcl-line" points="${path}"/></svg>`
    + `<i class="fcl-dot${low.tone === 'neg' ? ' neg' : ''}" style="${at}"></i><b class="fcl-low fcl-${esc(low.side)}${low.tone === 'neg' ? ' neg' : ''}" style="${at}">${esc(low.text)}</b></div>`
    + `<div class="fcl-ends"><span>${esc(line.from.label)} <b>${esc(line.from.text)}</b></span><span>${esc(line.to.label)} <b>${esc(line.to.text)}</b></span></div></div>`;
}
