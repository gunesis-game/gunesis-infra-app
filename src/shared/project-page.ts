import type { PageButton } from './page-button.ts';
import type { PageContent } from './page-content.ts';
import type { PagePart } from './page-part.ts';

/** Makes the page, which is the same for every app. */
export class ProjectPage {
  /** The whole page. It fetches the content again every two seconds, unless somebody is selecting text. */
  whole(content: PageContent): string {
    return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${this.#text(content.app)}</title>
<style>
:root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif; }
body { max-width: 60rem; margin: 2rem auto; padding: 0 1rem; }
h1 { font-size: 1.4rem; margin: 0; }
h2 { font-size: 1rem; margin: 1.8rem 0 .4rem; }
p { margin: .3rem 0; }
form { display: inline; }
button { font: inherit; padding: .2rem .8rem; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: .3rem 0; padding: .6rem .8rem; border: 1px solid #8886; border-radius: .3rem; font-size: .85rem; max-height: 24rem; overflow-y: auto; }
table { border-collapse: collapse; }
td { padding: .15rem 1.2rem .15rem 0; vertical-align: top; }
.status { font-size: 1.2rem; }
.bad { color: light-dark(#b00020, #ff8a80); }
.quiet { opacity: .7; }
</style>
<main>${this.content(content)}</main>
<script>
let last = '';
setInterval(async () => {
  if (document.hidden || String(getSelection())) return;
  try {
    const response = await fetch('content');
    const text = response.ok ? await response.text() : last;
    if (text !== last) document.querySelector('main').innerHTML = last = text;
  } catch {}
}, 2000);
</script>
</html>
`;
  }

  /** The part that changes. */
  content({ app, status, state, held, builds, release, chain, programs, warnings, files, parts, log }: PageContent): string {
    const bad = status.kind === 'refused' || status.kind === 'problem';
    const long = release === undefined ? undefined : state.long[release.number];
    const failed = long?.filter(({ ok }) => !ok) ?? [];
    return [
      `<h1>${this.#text(app)}</h1>`,
      `<p class="status${bad ? ' bad' : ''}">${this.#text(status.line)}</p>`,
      ...warnings.map((warning) => `<p class="bad">${this.#text(warning)}</p>`),
      ...status.kind === 'refused' && state.refused ? [`<pre>${this.#text(state.refused.why)}</pre>`, `<p>${this.#button('again', 'Try again')}</p>`] : [],
      ...builds ? [
        state.paused ? `<p class="bad">Automatic builds are paused.${held ? ' A change is waiting.' : ''} ${this.#button('resume', 'Go on')}</p>` : `<p>${this.#button('pause', 'Pause automatic builds')}</p>`,
        '<h2>Release in use</h2>',
        ...release === undefined ? ['<p>None yet</p>'] : [
          `<p>${this.#text(release.number)}, made ${this.#text(this.#time(release.madeAt))}</p>`,
          ...Object.entries(release.from).map(([name, number]) => `<p class="quiet">Made from ${this.#text(name)} ${this.#text(number)}</p>`),
          long === undefined ? '<p class="quiet">The longer tests have not run yet</p>' : failed.length === 0 ? '<p class="quiet">The longer tests passed</p>' : '<p class="bad">A longer test failed. This release is not for others.</p>',
          ...failed.map(({ name, why }) => `<pre>${this.#text(`${name}: ${why}`)}</pre>`),
        ],
      ] : [],
      ...programs.length === 0 ? [] : ['<h2>Running programs</h2>', '<p class="quiet">An update of this app waits until they have ended.</p>', ...programs.map(({ id, name, since }) => `<p>${this.#text(name)}, since ${this.#text(since.toTimeString().slice(0, 8))} ${this.#button(`end?id=${id}`, 'End')}</p>`)],
      ...parts.map((part) => this.#part(part)),
      '<h2>All apps</h2>',
      `<table>${chain.map(({ app: name, news }) => `<tr><td>${news?.address && name !== app ? `<a href="${this.#text(news.address)}">${this.#text(name)}</a>` : this.#text(name)}</td><td${news ? '' : ' class="quiet"'}>${this.#text(news?.status.line ?? 'Not heard since this app was opened')}</td></tr>`).join('')}</table>`,
      '<h2>Files</h2>',
      `<p>${this.#text(files)}</p>`,
      '<h2>Log</h2>',
      `<pre>${this.#text(log.join('\n'))}</pre>`,
    ].join('\n');
  }

  #part({ title, lines = [], buttons = [] }: PagePart): string {
    return [`<h2>${this.#text(title)}</h2>`, ...lines.map((line) => `<p>${this.#text(line)}</p>`), `<p>${buttons.map(({ label, command }: PageButton) => this.#button(`do?name=${encodeURIComponent(command)}`, label)).join(' ')}</p>`].join('\n');
  }

  #button(action: string, label: string): string {
    return `<form method="post" action="${this.#text(action)}"><button>${this.#text(label)}</button></form>`;
  }

  #time(text: string): string {
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? text : `${date.toDateString()}, ${date.toTimeString().slice(0, 5)}`;
  }

  #text(text: string): string {
    return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  }
}
