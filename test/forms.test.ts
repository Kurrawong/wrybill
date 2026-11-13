import {
  EDITS_GRAPH, XSD, checkTerm, fieldId, findSlots, formIsPristine, formReadArgs, formReadQuery, formWriteArgs, formWriteQuery, patternProblem,
  readFormDesign, readFormRecord, toTerm, type FormDesign, type FormSave, type Runner, type Term,
} from '@wrybill/core';
import { describe, expect, it } from 'vitest';
import { storeRunner } from './store.ts';

const S = 'https://schema.org/';
const EX = 'https://example.org/';
const lit = (value: string, datatype = XSD + 'string'): Term => ({ type: 'literal', value, datatype });
const iri = (value: string): Term => ({ type: 'uri', value });

const person: FormDesign = {
  title: 'Person', class: S + 'Person', base: EX + 'person/', graph: { kind: 'default' }, contributor: false,
  groups: [{ id: 'address', label: 'Address', property: S + 'address', class: S + 'PostalAddress' }],
  fields: [
    { id: 'name', label: 'Name', property: S + 'name', kind: 'text', required: true },
    { id: 'phone', label: 'Phone', property: S + 'telephone', kind: 'text', pattern: '(\\+61 ?)?0?[2-9] ?[0-9]{4} ?[0-9]{4}' },
    { id: 'born', label: 'Born', property: S + 'birthDate', kind: 'date', min: '1900-01-01' },
    { id: 'street', label: 'Street', property: S + 'streetAddress', kind: 'text', group: 'address' },
    {
      id: 'state', label: 'State', property: S + 'addressRegion', kind: 'choice', group: 'address',
      options: { query: { kind: 'list' }, when: 'fixed', rows: [{ value: iri(EX + 'WA'), label: 'Western Australia' }, { value: iri(EX + 'NSW'), label: 'New South Wales' }] },
    },
    { id: 'knows', label: 'Knows', property: S + 'knows', kind: 'iri', repeats: true },
  ],
};

const save = (values: FormSave['values'], over: Partial<FormSave> = {}): FormSave => ({
  record: EX + 'person/1', nodes: { address: EX + 'person/1/address' }, values, form: 'urn:wrybill:form:person', now: '2026-11-06T10:00:00Z', ...over,
});

async function read(r: Runner, d: FormDesign, record = EX + 'person/1') {
  return readFormRecord(d, await r.selectText(formReadQuery(d), formReadArgs(record)));
}

describe('form queries', () => {
  it('carry the design and are pristine', () => {
    const q = formWriteQuery(person);
    expect(readFormDesign(q)).toEqual(person);
    expect(formIsPristine(q)).toBe(true);
    expect(formIsPristine(q.replace('schema.org/name', 'schema.org/givenName'))).toBe(false);
  });

  it('declare every value as a sqlib parameter', () => {
    const vars = findSlots(formWriteQuery(person)).flatMap(s => s.vars);
    expect(vars).toEqual(expect.arrayContaining(['s', 'address_new', 'name', 'phone', 'born', 'street', 'state', 'now', 'form', 'knows']));
  });

  it('write a record, read it back, and replace its values on a second save', async () => {
    const r = await storeRunner('');
    await r.updateText(formWriteQuery(person), formWriteArgs(person, save({
      name: [lit('Ada Lovelace')], phone: [lit('08 9123 4567')], born: [lit('1915-12-10', XSD + 'date')],
      street: [lit('1 Hay St')], state: [iri(EX + 'WA')], knows: [iri(EX + 'p/2'), iri(EX + 'p/3')],
    })));
    let rec = await read(r, person);
    expect(rec.values.name).toEqual([lit('Ada Lovelace')]);
    expect(rec.values.state).toEqual([iri(EX + 'WA')]);
    expect(rec.values.knows?.map(t => t.value).sort()).toEqual([EX + 'p/2', EX + 'p/3']);
    expect(rec.nodes.address).toBe(EX + 'person/1/address');
    expect(rec.modified).toBe('2026-11-06T10:00:00Z');
    expect(rec.created).toBe('2026-11-06T10:00:00Z');

    // A second save keeps the address node, replaces values, empties the phone and keeps the creation time.
    await r.updateText(formWriteQuery(person), formWriteArgs(person, save({
      name: [lit('Ada King')], street: [lit('2 Hay St')], state: [iri(EX + 'NSW')], knows: [iri(EX + 'p/3')],
    }, { nodes: { address: EX + 'unused' }, now: '2026-11-07T10:00:00Z' })));
    rec = await read(r, person);
    expect(rec.values.name).toEqual([lit('Ada King')]);
    expect(rec.values.phone).toBeUndefined();
    expect(rec.values.street).toEqual([lit('2 Hay St')]);
    expect(rec.values.state).toEqual([iri(EX + 'NSW')]);
    expect(rec.values.knows).toEqual([iri(EX + 'p/3')]);
    expect(rec.nodes.address).toBe(EX + 'person/1/address');
    expect(rec.created).toBe('2026-11-06T10:00:00Z');
    expect(rec.modified).toBe('2026-11-07T10:00:00Z');
  });

  it('write nothing when a check fails', async () => {
    const r = await storeRunner('');
    const bad: FormSave['values'][] = [
      { name: [] },
      { name: [lit('A')], phone: [lit('12')] },
      { name: [lit('A')], born: [lit('1800-01-01', XSD + 'date')] },
      { name: [lit('A')], state: [iri(EX + 'VIC')] },
      { name: [lit('A')], born: [lit('1950-01-01')] },
    ];
    for (const values of bad) {
      await r.updateText(formWriteQuery(person), formWriteArgs(person, save(values)));
      expect((await read(r, person)).modified).toBeUndefined();
    }
  });

  it('refuse in the browser what the update refuses', () => {
    const f = (id: string) => person.fields.find(x => x.id === id)!;
    expect(checkTerm(f('phone'), lit('12'))).toBeDefined();
    expect(checkTerm(f('phone'), lit('+61 8 9123 4567'))).toBeUndefined();
    expect(checkTerm(f('born'), lit('1800-01-01', XSD + 'date'))).toBeDefined();
    expect(checkTerm(f('state'), iri(EX + 'VIC'))).toBeDefined();
    expect(toTerm(f('born'), '10/12/1915').error).toBeDefined();
    expect(toTerm(f('knows'), 'not an iri').error).toBeDefined();
  });

  it('write to a named graph and to the graph chosen when saving, moving the record', async () => {
    const r = await storeRunner('');
    const review = EX + 'graph/review', published = EX + 'graph/published';
    const d: FormDesign = { ...person, graph: { kind: 'choose', iris: [review, published] } };
    const values = { name: [lit('Grace')], knows: [iri(EX + 'p/9')] };
    await r.updateText(formWriteQuery(d), formWriteArgs(d, save(values, { graph: review })));
    expect((await read(r, d)).graph).toBe(review);
    await r.updateText(formWriteQuery(d), formWriteArgs(d, save(values, { graph: published })));
    const inGraph = async (g: string) => (await r.selectText(`SELECT (COUNT(*) AS ?n) WHERE { GRAPH <${g}> { ?s ?p ?o } }`)).at(0)?.n?.value;
    expect(await inGraph(review)).toBe('0');
    expect(Number(await inGraph(published))).toBeGreaterThan(5);
    // A graph not in the list writes nothing.
    await r.updateText(formWriteQuery(d), formWriteArgs(d, save({ name: [lit('Mallory')] }, { graph: EX + 'graph/other' })));
    expect(await inGraph(EX + 'graph/other')).toBe('0');
  });

  it('keep default-graph writes in the store in the edits graph', async () => {
    const r = await storeRunner('');
    await r.updateText(formWriteQuery(person), formWriteArgs(person, save({ name: [lit('Ada')] })));
    const rows = await r.selectText(`SELECT (COUNT(*) AS ?n) WHERE { GRAPH <${EDITS_GRAPH}> { ?s ?p ?o } }`);
    expect(Number(rows[0].n?.value)).toBeGreaterThan(3);
  });

  it('declare ?authUser on its own when the form records who saved', () => {
    const q = formWriteQuery({ ...person, contributor: true });
    expect(findSlots(q).find(s => s.vars.includes('authUser'))?.vars).toEqual(['authUser']);
  });
});

describe('patterns', () => {
  it('refuse what SPARQL REGEX reads differently', () => {
    expect(patternProblem('[0-9]{3}')).toBeUndefined();
    expect(patternProblem('\\d{3}')).toBeDefined();
    expect(patternProblem('(?=a)b')).toBeDefined();
    expect(patternProblem('(a)\\1')).toBeDefined();
    expect(patternProblem('\\bword')).toBeDefined();
    expect(patternProblem('(?<y>\\d)')).toBeDefined();
    expect(patternProblem('[')).toBeDefined();
  });
});

describe('fieldId', () => {
  it('makes a usable, unique name', () => {
    expect(fieldId(S + 'addressRegion', [])).toBe('addressRegion');
    expect(fieldId('Phone number', ['Phone_number'])).toBe('Phone_number2');
    expect(fieldId('1st', [])).toBe('st');
    expect(fieldId(S + 'name', ['name'])).toBe('name2');
  });
});

describe('designProblem', () => {
  it('refuses two fields that write one property on one node', async () => {
    const { designProblem } = await import('@wrybill/core');
    const d: FormDesign = { ...person, fields: [...person.fields, { id: 'alias', label: 'Alias', property: S + 'name', kind: 'text' }] };
    expect(designProblem(d)).toMatch(/same property/);
    expect(designProblem({ ...d, fields: [...person.fields, { id: 'alias', label: 'Alias', property: S + 'name', kind: 'text', group: 'address' }] })).toBeUndefined();
  });
});

describe('fixed values', () => {
  it('write the value in the text, with no parameter, on every save', async () => {
    const d: FormDesign = { ...person, fields: [...person.fields, { id: 'status', label: 'Status', property: EX + 'status', kind: 'iri', fixed: iri(EX + 'submitted') }] };
    const q = formWriteQuery(d);
    expect(findSlots(q).flatMap(x => x.vars)).not.toContain('status');
    expect(q).toContain(`BIND(<${EX}submitted> AS ?status)`);
    const r = await storeRunner('');
    await r.updateText(q, formWriteArgs(d, save({ name: [lit('Ada')] })));
    expect((await read(r, d)).values.status).toEqual([iri(EX + 'submitted')]);
  });
});

describe('one pattern, three places', () => {
  // The same samples through JavaScript (as the page and an HTML pattern attribute compile it, with
  // the v flag) and through SPARQL REGEX in Oxigraph: each lexical pattern must give the same answers.
  const samples: Record<string, string[]> = {
    integer: ['0', '-12', '+7', '1.5', '', '٣', '1e3', ' 4'],
    decimal: ['1.5', '.5', '5.', '-0.25', '1e3', 'abc', '1,5'],
    double: ['1e3', '-2.5E-4', '.5', 'e3', '1e'],
    boolean: ['true', 'false', '1', '0', 'True', 'yes'],
    date: ['2026-11-09', '2026-13-01', '2026-02-30', '26-11-09', '-0044-03-15', '2026-11-9'],
    dateTime: ['2026-11-09T10:00:00Z', '2026-11-09T10:00:00.5+08:00', '2026-11-09 10:00:00', '2026-11-09T24:00:00'],
    gYear: ['2026', '-0044', '26', '20266'],
  };

  it('agree between JavaScript and SPARQL REGEX', async () => {
    const { LEXICAL, anchored: a } = await import('@wrybill/core');
    const r = await storeRunner('');
    for (const [t, values] of Object.entries(samples)) {
      const lex = LEXICAL[XSD + t];
      for (const value of values) {
        const js = new RegExp(a(lex), 'v').test(value);
        const rows = await r.selectText(`SELECT (REGEX(?v, ?p) AS ?ok) WHERE { VALUES (?v ?p) { (${JSON.stringify(value)} ${JSON.stringify(a(lex))}) } }`);
        expect(rows[0].ok?.value === 'true', `${t} ${JSON.stringify(value)}`).toBe(js);
      }
    }
  });

  it('give the HTML input the pattern the update checks', async () => {
    const { inputAttrs, LEXICAL } = await import('@wrybill/core');
    const phone = person.fields.find(f => f.id === 'phone')!;
    expect(inputAttrs(phone).pattern).toBe(phone.pattern);
    expect(formWriteQuery(person)).toContain(JSON.stringify(`^(?:${phone.pattern})$`).replace(/\\\\/g, '\\\\'));
    const mass = { id: 'mass', label: 'Mass', property: EX + 'mass', kind: 'number' as const, datatype: XSD + 'decimal' };
    expect(inputAttrs(mass)).toMatchObject({ type: 'text', inputmode: 'decimal', pattern: LEXICAL[XSD + 'decimal'] });
    expect(inputAttrs(person.fields.find(f => f.id === 'born')!)).toMatchObject({ type: 'date', min: '1900-01-01' });
  });

  it('refuse a malformed typed value in the update, not only in the browser', async () => {
    const r = await storeRunner('');
    await r.updateText(formWriteQuery(person), formWriteArgs(person, save({ name: [lit('A')], born: [lit('1950-1-1', XSD + 'date')] })));
    expect((await read(r, person)).modified).toBeUndefined();
    expect(toTerm(person.fields.find(f => f.id === 'born')!, '2026-02-30').error).toBe('Not a date');
  });

  it('check live options from the source written to', async () => {
    const SK = 'http://www.w3.org/2004/02/skos/core#';
    const r = await storeRunner(`<${EX}granite> <${SK}inScheme> <${EX}rocks> .`);
    const d: FormDesign = { ...person, fields: [person.fields[0], { id: 'rock', label: 'Rock', property: EX + 'rock', kind: 'choice', options: { query: { kind: 'scheme', scheme: EX + 'rocks' }, when: 'live' } }] };
    await r.updateText(formWriteQuery(d), formWriteArgs(d, save({ name: [lit('A')], rock: [iri(EX + 'cheese')] })));
    expect((await read(r, d)).modified).toBeUndefined();
    await r.updateText(formWriteQuery(d), formWriteArgs(d, save({ name: [lit('A')], rock: [iri(EX + 'granite')] })));
    expect((await read(r, d)).values.rock).toEqual([iri(EX + 'granite')]);
  });
});
