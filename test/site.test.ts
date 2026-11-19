import { describe, expect, it } from 'vitest';
import { parseDeployment, type Site } from '../packages/app/src/deployment.ts';
import { appRoute, currentLink, inApp, keepsAppPath, siteRoute, withLibraryId, withoutLibraryRef } from '../packages/app/src/site.ts';
import { argsFromArgumentSet, argsFromSearch, missingArgs, queryKind, toolBody, toolQuery, writeArgs, type ToolParam } from '../packages/app/src/sqlib-api.ts';
import { firstSentence, paragraphs, queryHref, queryPath, queryTitle, sqlibQueryHref } from '../packages/app/src/query-pages.ts';
import { irisIn } from '../packages/app/src/tool-page.ts';
import { parseDev, safeBack, slugsForPart } from '../packages/app/src/dev.ts';
import { docLink, docUrl } from '../packages/app/src/docs-links.ts';
import { designerShown, withDesigner } from '../packages/app/src/lucene.ts';

/** The app as one site: settings, routes, sqlib tool arguments, dev marks and doc links. */

const file = 'http://localhost:8180/wrybill.json';

const site: Site = {
  title: 'Demo',
  nav: [
    { label: 'Home', href: '/' },
    { label: 'Search', href: '/search?scope=lucene' },
    { label: 'Index', href: '/index-config', library: 'index-config' },
    { label: 'Queries', href: '/queries' },
    { label: 'sqlib', href: '/sqlib-ui/' },
  ],
  pages: { '/': 'http://localhost:8180/home.html', '/docs': 'http://localhost:8180/docs.html' },
  libraries: [{ slug: 'luc-raw', label: 'Raw' }, { slug: 'luc' }],
  tools: [{ path: '/index-config', title: 'Index', library: 'index-config', groups: [{ label: 'Index', tools: ['put-index'] }], key: 'index' }],
};

describe('site settings in wrybill.json', () => {
  it('reads a site, resolving page files against the file', () => {
    const d = parseDeployment({
      sqlib: '/sqlib/',
      site: {
        title: 'Demo', nav: [{ label: 'Home', href: '/' }, { label: 'Index', href: '/index-config', library: 'index-config' }],
        pages: { '/': 'home.html' }, libraries: ['luc'],
        tools: [{ path: '/index-config', title: 'Index', library: 'index-config', groups: [{ label: 'Index', tools: ['put-index'] }], check: 'check-definition', export: 'export-definition', file: 'index.ttl', key: 'index' }],
      },
      docs: { 'lucene.match': 'https://example.org/docs#lucmatch' },
    }, file);
    expect(d.sqlib).toBe('http://localhost:8180/sqlib');
    expect(d.site?.pages).toEqual({ '/': 'http://localhost:8180/home.html' });
    expect(d.site?.libraries).toEqual([{ slug: 'luc' }]);
    expect(parseDeployment({ sqlib: '/sqlib', site: { title: 'x', nav: [], libraries: [{ slug: 'luc-raw', label: 'Raw' }] } }, file).site?.libraries).toEqual([{ slug: 'luc-raw', label: 'Raw' }]);
    expect(d.site?.nav[1]).toEqual({ label: 'Index', href: '/index-config', library: 'index-config' });
    expect(d.site?.tools[0]).toMatchObject({ check: 'check-definition', export: 'export-definition', file: 'index.ttl', key: 'index' });
    expect(d.docs).toEqual({ 'lucene.match': 'https://example.org/docs#lucmatch' });
  });

  it('reports every problem at once', () => {
    expect(() => parseDeployment({ site: { nav: [{ label: 'x' }], pages: { docs: 'docs.html' }, libraries: ['luc'] }, docs: { a: 'javascript:alert(1)' } }, file))
      .toThrow(/site\.title is not text.*site\.nav\[0\] needs label and href.*site\.pages key docs is not a path.*docs\.a is not an http\(s\) URL.*site libraries and tools need sqlib/);
  });

  it('refuses a tool page without groups of tools', () => {
    expect(() => parseDeployment({ sqlib: '/sqlib', site: { title: 'x', nav: [], tools: [{ path: '/t', title: 'T', library: 'l', groups: [] }] } }, file))
      .toThrow(/site\.tools\[0\] needs path, title, library and groups of tools, or a form/);
  });
});

describe('query pages', () => {
  it('link a query to sqlib\'s web UI by its IRI', () => {
    expect(sqlibQueryHref('/sqlib-ui/', 'urn:sqlib:query:abc')).toBe('/sqlib-ui/queries/urn%3Asqlib%3Aquery%3Aabc');
    expect(parseDeployment({ sqlib: '/sqlib', site: { title: 'x', nav: [], sqlibUi: '/sqlib-ui/' } }, file).site?.sqlibUi).toBe('/sqlib-ui');
  });

  it('show a description as paragraphs', () => {
    expect(paragraphs('One.\n\nTwo\nlines.\n')).toEqual(['One.', 'Two\nlines.']);
    expect(paragraphs(undefined)).toEqual([]);
  });
});

describe('site routes', () => {
  it('draws its own pages, query pages and tool pages, and leaves the app its pages', () => {
    expect(siteRoute(site, '/')).toEqual({ kind: 'page', file: 'http://localhost:8180/home.html' });
    expect(siteRoute(site, '/queries')).toEqual({ kind: 'queries' });
    expect(siteRoute(site, '/queries/luc-raw/01-text-search')).toEqual({ kind: 'query', slug: 'luc-raw', name: '01-text-search' });
    expect(siteRoute(site, '/index-config')).toEqual({ kind: 'tools', index: 0 });
    expect(siteRoute(site, '/dev/requirements')).toEqual({ kind: 'dev' });
    expect(siteRoute(site, '/search')).toBeUndefined();
    expect(siteRoute(site, '/search/design')).toEqual({ kind: 'not-found' });
    expect(siteRoute(site, '/browse')).toBeUndefined();
  });

  it('answers Not found for any other path, the old search app and other libraries included', () => {
    expect(siteRoute(site, '/demo')).toEqual({ kind: 'not-found' });
    expect(siteRoute(site, '/queries/index-config/put-index')).toEqual({ kind: 'not-found' });
    expect(siteRoute(site, '/queries/luc/a/b')).toEqual({ kind: 'not-found' });
  });

  it('navigates in place only to paths it draws', () => {
    expect(inApp(site, '/queries/luc/search?text=x')).toBe(true);
    expect(inApp(site, '/search?scope=lucene')).toBe(true);
    expect(inApp(site, '/sqlib-ui/')).toBe(false);
    expect(inApp(site, '/mining/query')).toBe(false);
    expect(inApp(site, 'https://example.org/')).toBe(false);
  });

  it('marks the link whose path is the longest prefix of the current path', () => {
    expect(currentLink(site, '/')).toBe(0);
    expect(currentLink(site, '/search')).toBe(1);
    expect(currentLink(site, '/queries/luc/search')).toBe(3);
    expect(currentLink(site, '/browse')).toBe(-1);
  });

  it('keeps only the app pages a limited nav names, and every page without one', () => {
    const nav = ['search', 'browse', 'resource'];
    expect(appRoute('/search/')).toBe('search');
    expect(appRoute('/styles')).toBe('styles');
    expect(appRoute('/queries')).toBeUndefined();
    for (const p of ['/search', '/browse', '/resource', '/queries', '/']) expect(keepsAppPath(nav, p)).toBe(true);
    for (const p of ['/list', '/model', '/views', '/ontology', '/form', '/open', '/styles', '/canvas']) expect(keepsAppPath(nav, p)).toBe(false);
    expect(keepsAppPath(undefined, '/list')).toBe(true);
  });

  it('fills in a library named by slug in a link, and leaves it out until then', () => {
    expect(withoutLibraryRef('/sqlib-ui/queries?library={library:luc-raw}')).toBe('/sqlib-ui/queries');
    expect(withoutLibraryRef('/x?a=1&library={library:luc-raw}&b=2')).toBe('/x?a=1&b=2');
    expect(withLibraryId('/sqlib-ui/queries?library={library:luc-raw}', 'urn:sqlib:library:1')).toBe('/sqlib-ui/queries?library=urn%3Asqlib%3Alibrary%3A1');
    expect(withoutLibraryRef('/x?library={library:a}&b=2#top')).toBe('/x?b=2#top');
    expect(withoutLibraryRef('/sqlib-ui/')).toBe('/sqlib-ui/');
  });

    it('round-trips query page paths', () => {
    expect(queryPath(queryHref('luc', 'a b'))).toEqual({ slug: 'luc', name: 'a b' });
    expect(firstSentence('Full-text search. More text.')).toBe('Full-text search.');
    expect(queryTitle('26-facet-flat')).toBe('Facet flat');
    expect(queryTitle('search-with-filter')).toBe('Search with filter');
  });
});

describe('sqlib tool arguments', () => {
  const params: Record<string, ToolParam> = {
    index: { kind: 'string', required: true },
    field: { kind: 'iri', list: true },
    pageSize: { kind: 'integer', required: true },
    stored: { kind: 'boolean' },
  };

  it('reads a browser-default argument set, LIMIT and OFFSET parameters by number', () => {
    expect(argsFromArgumentSet({
      tupleBindings: [
        { variables: ['index'], rows: [{ values: { index: { type: 'literal', value: 'instance' } } }] },
        { variables: ['field'], rows: [{ values: { field: { type: 'uri', value: 'urn:f#a' } } }, { values: { field: { type: 'uri', value: 'urn:f#b' } } }] },
      ],
      scalarBindings: [{ parameterKind: 'limit', parameterName: '1', numericValue: 10 }],
    })).toEqual({ index: ['instance'], field: ['urn:f#a', 'urn:f#b'], 1: ['10'] });
  });

  it('writes a GET query string with a list parameter repeated, blanks left out', () => {
    expect(toolQuery(params, { index: ['instance'], field: ['urn:f#a', ' ', 'urn:f#b'], pageSize: ['10'], stored: [''] }))
      .toBe('index=instance&field=urn%3Af%23a&field=urn%3Af%23b&pageSize=10');
  });

  it('writes a typed POST body', () => {
    expect(toolBody(params, { index: ['instance'], field: ['urn:f#a'], pageSize: ['10'], stored: ['false'] }))
      .toEqual({ index: 'instance', field: ['urn:f#a'], pageSize: 10, stored: false });
  });

  it('names the required parameters with no value', () => {
    expect(missingArgs(params, { index: [' '], field: [] })).toEqual(['index', 'pageSize']);
  });

  it('keeps arguments in the page address, a blank included', () => {
    const search = new URLSearchParams('run=1');
    writeArgs(params, { index: ['instance'], field: ['urn:f#a', 'urn:f#b'], pageSize: [''] }, search);
    expect(search.toString()).toBe('run=1&index=instance&field=urn%3Af%23a&field=urn%3Af%23b&pageSize=&stored=');
    expect(argsFromSearch(params, search)).toEqual({ index: ['instance'], field: ['urn:f#a', 'urn:f#b'], pageSize: [''], stored: [''] });
    expect(argsFromSearch(params, new URLSearchParams('run=1'))).toBeUndefined();
  });

  it('reads the kind of a query from its type IRI', () => {
    expect(queryKind('https://sparql-query-lib/query-type/construct')).toBe('construct');
    expect(queryKind(undefined)).toBe('select');
  });

  it('finds the IRIs in Turtle', () => {
    expect(irisIn('<urn:a> a <urn:b> ; <urn:p> "x <y>" . <urn:a> <urn:p> <urn:c> .')).toEqual(['urn:a', 'urn:b', 'urn:p', 'urn:c']);
  });
});

describe('dev mode', () => {
  const dev = parseDev({
    written: '2026-11-19T02:00:00Z',
    requirements: [{ slug: 'a', title: 'A' }, { slug: 'b' }],
    marks: [{ part: 'query-page', req: ['a'], path: '/queries/luc/x' }, { part: 'query-page', req: ['a', 'c'], path: '/queries/luc/y' }, { req: ['a'] }],
  });

  it('keeps well-formed requirements and marks', () => {
    expect(dev.requirements).toEqual([{ slug: 'a', title: 'A' }]);
    expect(dev.marks).toHaveLength(2);
  });

  it('gives a part every slug its marks name, once', () => {
    expect(slugsForPart(dev, 'query-page')).toEqual(['a', 'c']);
    expect(slugsForPart(dev, 'other')).toEqual([]);
  });

  it('goes back only to a path of this site', () => {
    expect(safeBack('/queries?x=1')).toBe('/queries?x=1');
    expect(safeBack('//evil.example/')).toBeUndefined();
    expect(safeBack('https://evil.example/')).toBeUndefined();
    expect(safeBack('/dev/requirements')).toBeUndefined();
    expect(safeBack(null)).toBeUndefined();
  });
});

describe('doc links', () => {
  it('draws an icon link for a mapped control and nothing for another', () => {
    const docs = { 'lucene.match': 'https://example.org/api#lucmatch' };
    const a = String(docLink('lucene.match', 'luc:match', docs));
    expect(a).toContain('href="https://example.org/api#lucmatch"');
    expect(a).toContain('aria-label="luc:match docs"');
    expect(a).toContain('target="_blank"');
    expect(docLink('lucene.sort', 'Sort', docs)).toBe('');
  });

  it('uses a mapped URL before the app\'s own, and no link for ""', () => {
    const docs = { 'lucene.source.query': '', 'lucene.source.ref': 'https://example.org/ref' };
    expect(docUrl('lucene.source.ref', 'https://default', docs)).toBe('https://example.org/ref');
    expect(docUrl('lucene.source.distinct', 'https://default', docs)).toBe('https://default');
    expect(docUrl('lucene.source.query', 'https://default', docs)).toBeUndefined();
    expect(parseDeployment({ docs: { 'lucene.source.query': '' } }, file).docs).toEqual({ 'lucene.source.query': '' });
  });
});

describe('the search form designer in the address', () => {
  it('reads design=0 or design=1, else the default', () => {
    expect(designerShown('?scope=lucene', true)).toBe(true);
    expect(designerShown('?scope=lucene', false)).toBe(false);
    expect(designerShown('?scope=lucene&design=0', true)).toBe(false);
    expect(designerShown('?design=1', false)).toBe(true);
  });

  it('writes design only where it differs from the default', () => {
    const u = new URL('http://x/search?scope=lucene&q=dune');
    expect(withDesigner(u, false, true).search).toBe('?scope=lucene&q=dune&design=0');
    expect(withDesigner(new URL('http://x/search?scope=lucene&design=0'), true, true).search).toBe('?scope=lucene');
    expect(withDesigner(u, true, false).search).toBe('?scope=lucene&q=dune&design=1');
  });
});
