import { describe, expect, it } from 'vitest';
import { appPath, baseOf, siteHref, siteKey } from '../packages/app/src/base.ts';
import { fixedLucene, fixedLuceneEndpoint, parseDeployment, shippedDesigner, shippedLink, shippedPageSize, shippedForm, shippedRoles } from '../packages/app/src/deployment.ts';

/** Serving the app under a path, and the settings a deployment ships beside the build. */

describe('base path', () => {
  it('reads the base from Vite\'s BASE_URL', () => {
    expect(baseOf('/')).toBe('');
    expect(baseOf('/wrybill/')).toBe('/wrybill');
    expect(baseOf('./')).toBe('');
    expect(baseOf(undefined)).toBe('');
  });

  it('maps address-bar paths to app paths', () => {
    expect(appPath('/wrybill/search', '/wrybill')).toBe('/search');
    expect(appPath('/wrybill/', '/wrybill')).toBe('/');
    expect(appPath('/wrybill', '/wrybill')).toBe('/');
    // A path outside the base, such as one another site on the host serves, is left alone.
    expect(appPath('/wrybillx/search', '/wrybill')).toBe('/wrybillx/search');
    expect(appPath('/search', '')).toBe('/search');
  });

  it('maps app paths to address-bar paths once', () => {
    expect(siteHref('/search?q=x', '/wrybill')).toBe('/wrybill/search?q=x');
    expect(siteHref('/', '/wrybill')).toBe('/wrybill/');
    expect(siteHref('/wrybill/search', '/wrybill')).toBe('/wrybill/search');
    expect(siteHref('/wrybill?x=1', '/wrybill')).toBe('/wrybill?x=1');
    expect(siteHref('https://example.org/a', '/wrybill')).toBe('https://example.org/a');
    expect(siteHref('//example.org/a', '/wrybill')).toBe('//example.org/a');
    expect(siteHref('#top', '/wrybill')).toBe('#top');
    expect(siteHref('/search', '')).toBe('/search');
  });

  it('round-trips every page path', () => {
    for (const p of ['/', '/open', '/search?scope=lucene&q=gold', '/resource?iri=https%3A%2F%2Fexample.org%2Fx'])
      expect(appPath(new URL(siteHref(p, '/wrybill'), 'http://h').pathname, '/wrybill') + new URL(p, 'http://h').search).toBe(p);
  });
});

describe('wrybill.json', () => {
  const file = 'http://localhost:8080/wrybill/wrybill.json';
  const form = { '@context': {}, index: 'instance', property: [] };

  it('reads lucene.endpoint, and ships the Lucene settings for it in place of endpoint', () => {
    const d = parseDeployment({ data: 'birds.ttl', lucene: { endpoint: '../birds/sparql', instance: 'birds', pageSize: 10, fixed: true } }, 'https://x.test/app/wrybill.json');
    expect(d.lucene?.endpoint).toBe('https://x.test/birds/sparql');
    expect(shippedRoles('https://x.test/birds/sparql', d)).toEqual({ instance: 'birds' });
    expect(shippedPageSize('https://x.test/birds/sparql', d)).toBe(10);
    expect(fixedLucene('https://x.test/birds/sparql', d)).toBe(true);
    expect(() => parseDeployment({ lucene: { instance: 'birds' } }, 'https://x.test/wrybill.json')).toThrow(/lucene needs endpoint/);
  });

  it('reads data files\' URLs against the file, and refuses one that is not http(s)', () => {
    expect(parseDeployment({ data: 'birds.ttl' }, 'https://x.test/app/wrybill.json').data).toEqual(['https://x.test/app/birds.ttl']);
    expect(parseDeployment({ data: ['a.ttl', 'b/c.ttl'] }, 'https://x.test/app/wrybill.json').data).toEqual(['https://x.test/app/a.ttl', 'https://x.test/app/b/c.ttl']);
    expect(() => parseDeployment({ data: 'ftp://x.test/a.ttl' }, 'https://x.test/wrybill.json')).toThrow(/data/);
  });

  it('reads a demo label for the data, and refuses one without data or a label', () => {
    expect(parseDeployment({ data: 'birds.ttl', demo: { label: ' Birds ' } }, 'https://x.test/wrybill.json').demo).toEqual({ label: 'Birds' });
    expect(() => parseDeployment({ demo: { label: 'Birds' } }, 'https://x.test/wrybill.json')).toThrow(/demo needs data/);
    expect(() => parseDeployment({ data: 'birds.ttl', demo: {} }, 'https://x.test/wrybill.json')).toThrow(/demo is not/);
  });

  it('reads the index builder\'s bundle URL, and refuses a setting that is not an object', () => {
    expect(parseDeployment({ indexBuilder: { bundle: 'index-config.bundle.json' } }, 'https://x.test/app/wrybill.json').indexBuilder)
      .toEqual({ bundle: 'https://x.test/app/index-config.bundle.json' });
    expect(parseDeployment({ indexBuilder: { bundle: 'b.json', config: 'birds/config.ttl' } }, 'https://x.test/app/wrybill.json').indexBuilder)
      .toEqual({ bundle: 'https://x.test/app/b.json', config: 'https://x.test/app/birds/config.ttl' });
    expect(parseDeployment({ indexBuilder: { bundle: 'b.json', data: ['data/a.ttl', 'data/b.nt'] } }, 'https://x.test/app/wrybill.json').indexBuilder)
      .toEqual({ bundle: 'https://x.test/app/b.json', data: ['https://x.test/app/data/a.ttl', 'https://x.test/app/data/b.nt'] });
    expect(() => parseDeployment({ indexBuilder: { bundle: 'b.json', data: 'a.ttl' } }, 'https://x.test/wrybill.json')).toThrow(/indexBuilder.data/);
    expect(() => parseDeployment({ indexBuilder: 'x' }, 'https://x.test/wrybill.json')).toThrow(/indexBuilder/);
    expect(parseDeployment({ nav: ['index-builder'] }, 'https://x.test/wrybill.json').nav).toEqual(['index-builder']);
  });

  it('reads the brand logo: a URL against the file, or false for none', () => {
    expect(parseDeployment({ brand: { logo: false } }, 'https://x.test/wrybill.json').brand).toEqual({ logo: false });
    expect(parseDeployment({ brand: { logo: 'logo.svg' } }, 'https://x.test/app/wrybill.json').brand).toEqual({ logo: 'https://x.test/app/logo.svg' });
    expect(() => parseDeployment({ brand: 'none' }, 'https://x.test/wrybill.json')).toThrow(/brand/);
  });

  it('resolves URLs against the file', () => {
    const d = parseDeployment({
      endpoint: '../mining/query', start: '/search?scope=lucene',
      lucene: { instance: 'instance', reference: 'reference', form: 'mining.jsonld' },
    }, file);
    expect(d).toEqual({
      endpoint: 'http://localhost:8080/mining/query', start: '/search?scope=lucene',
      lucene: { instance: 'instance', reference: 'reference', form: 'http://localhost:8080/wrybill/mining.jsonld' },
    });
  });

  it('takes a form written into the file', () => {
    const d = parseDeployment({ endpoint: 'https://example.org/sparql', lucene: { instance: 'default', form } }, file);
    expect(d.lucene).toEqual({ instance: 'default', form });
  });

  it('takes a label cache, or none', () => {
    expect(parseDeployment({ labelCache: '' }, file)).toEqual({ labelCache: '' });
    expect(parseDeployment({ labelCache: 'https://labels.example.org/' }, file)).toEqual({ labelCache: 'https://labels.example.org/' });
    expect(() => parseDeployment({ labelCache: 3 }, file)).toThrow('labelCache is not a URL');
  });

  it('takes the pages the top bar links to', () => {
    expect(parseDeployment({ nav: ['search', 'canvas'] }, file)).toEqual({ nav: ['search', 'canvas'] });
    expect(() => parseDeployment({ nav: ['search', 'nowhere'] }, file)).toThrow('nav is not a list of');
    expect(() => parseDeployment({ nav: 'search' }, file)).toThrow('nav is not a list of');
  });

  it('fixes the Jena-Lucene scope and indexes for its own endpoint only', () => {
    const d = parseDeployment({ endpoint: '../mining/query', lucene: { instance: 'instance', fixed: true } }, file);
    expect(fixedLucene('http://localhost:8080/mining/query', d)).toBe(true);
    expect(fixedLucene('https://other.example/sparql', d)).toBe(false);
    expect(fixedLucene(undefined, d)).toBe(false);
    expect(fixedLucene('http://localhost:8080/mining/query', parseDeployment({ endpoint: '../mining/query', lucene: { instance: 'i' } }, file))).toBe(false);
    expect(() => parseDeployment({ endpoint: '/q', lucene: { instance: 'i', fixed: 'yes' } }, file)).toThrow('lucene.fixed is not true or false');
    // A fixed site searches its own endpoint whatever source is stored: lucene.endpoint, else endpoint.
    expect(fixedLuceneEndpoint(d)).toBe('http://localhost:8080/mining/query');
    expect(fixedLucene(fixedLuceneEndpoint(d), d)).toBe(true);
    expect(fixedLuceneEndpoint(parseDeployment({ endpoint: '../mining/query', lucene: { endpoint: '../other/sparql', instance: 'i', fixed: true } }, file))).toBe('http://localhost:8080/other/sparql');
    expect(fixedLuceneEndpoint(parseDeployment({ endpoint: '../mining/query', lucene: { instance: 'i' } }, file))).toBeUndefined();
  });

  it('puts a link beside the index names: an app path as it is, any other href resolved', () => {
    const d = parseDeployment({ endpoint: '../mining/query', lucene: { instance: 'instance', link: { label: 'Reference data', href: '/canvas' } } }, file);
    expect(shippedLink(d.endpoint, d)).toEqual({ label: 'Reference data', href: '/canvas' });
    expect(shippedLink('https://other.test/sparql', d)).toBeUndefined();
    const e = parseDeployment({ endpoint: '../mining/query', lucene: { instance: 'instance', link: { label: 'Vocab', href: 'vocab.html' } } }, file);
    expect(shippedLink(e.endpoint, e)?.href).toBe(new URL('vocab.html', file).href);
    expect(() => parseDeployment({ endpoint: '/q', lucene: { instance: 'i', link: { href: '/canvas' } } }, file)).toThrow('lucene.link is not { label, href }');
  });

  it('opens the search form designer for its own endpoint when told to', () => {
    const d = parseDeployment({ endpoint: '../mining/query', lucene: { instance: 'instance', designer: true } }, file);
    expect(shippedDesigner('http://localhost:8080/mining/query', d)).toBe(true);
    expect(shippedDesigner('https://other.example/sparql', d)).toBe(false);
    expect(shippedDesigner('http://localhost:8080/mining/query', parseDeployment({ endpoint: '../mining/query', lucene: { instance: 'i' } }, file))).toBe(false);
    expect(() => parseDeployment({ endpoint: '/q', lucene: { instance: 'i', designer: 'open' } }, file)).toThrow('lucene.designer is not true or false');
  });

  it('takes a page size for its own endpoint, one the page offers', () => {
    const d = parseDeployment({ endpoint: '../mining/query', lucene: { instance: 'instance', pageSize: 10 } }, file);
    expect(shippedPageSize('http://localhost:8080/mining/query', d)).toBe(10);
    expect(shippedPageSize('https://other.example/sparql', d)).toBeUndefined();
    expect(() => parseDeployment({ endpoint: '/q', lucene: { instance: 'i', pageSize: 12 } }, file)).toThrow('lucene.pageSize is not one of 5, 10, 15, 20');
  });

  it('reads sqlib\'s web app relative to the file, with its backend', () => {
    expect(parseDeployment({ sqlibUi: { url: 'sqlib/', backend: 'urn:sqlib:backend:b' } }, file).sqlibUi)
      .toEqual({ url: new URL('sqlib', file).href, backend: 'urn:sqlib:backend:b' });
    expect(() => parseDeployment({ sqlibUi: 'sqlib/' }, file)).toThrow('sqlibUi is not an object');
    expect(() => parseDeployment({ sqlibUi: { backend: 'urn:b' } }, file)).toThrow('sqlibUi.url is not a URL');
  });

  it('accepts an empty file', () => {
    expect(parseDeployment({}, file)).toEqual({});
  });

  it('refuses a file with mistakes, naming each', () => {
    expect(() => parseDeployment([], file)).toThrow('not a JSON object');
    expect(() => parseDeployment({ endpoint: 'ftp://x/sparql', start: 'search', extra: 1 }, file))
      .toThrow('endpoint is not an http(s) URL; start is not a path starting with /; unknown setting extra');
    expect(() => parseDeployment({ lucene: { instance: 'instance' } }, file)).toThrow('lucene needs endpoint');
    expect(() => parseDeployment({ endpoint: '/sparql', lucene: { instance: '' } }, file)).toThrow('lucene.instance is not an index name');
    expect(() => parseDeployment({ endpoint: '/sparql', lucene: { instance: 'i', form: 3 } }, file)).toThrow('lucene.form is neither a URL nor a form');
    expect(() => parseDeployment({ start: '//evil.example/x' }, file)).toThrow('start is not a path');
  });

  it('ships index names and a form for its own endpoint only', () => {
    const d = { endpoint: 'http://localhost:8080/mining/query', lucene: { instance: 'instance', reference: 'reference', form } };
    expect(shippedRoles('http://localhost:8080/mining/query', d)).toEqual({ instance: 'instance', reference: 'reference' });
    expect(shippedRoles('https://other.example/sparql', d)).toBeUndefined();
    expect(shippedForm('http://localhost:8080/mining/query', 'instance', d)).toBe(form);
    // The form names the index it was designed for; another index starts from its own fields.
    expect(shippedForm('http://localhost:8080/mining/query', 'default', d)).toBeUndefined();
    expect(shippedForm('https://other.example/sparql', 'instance', d)).toBeUndefined();
    expect(shippedRoles('http://localhost:8080/mining/query', undefined)).toBeUndefined();
  });
});

describe('siteKey', () => {
  it('keeps a key unchanged at the site root and scopes it by base path elsewhere', () => {
    expect(siteKey('wrybill:state', '')).toBe('wrybill:state');
    expect(siteKey('wrybill:state', '/jena-lucene-demo')).toBe('/jena-lucene-demo:wrybill:state');
    expect(siteKey('wrybill:state', '/wrybill')).not.toBe(siteKey('wrybill:state', '/jena-lucene-demo'));
  });
});
