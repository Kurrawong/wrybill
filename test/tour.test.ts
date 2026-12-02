import { describe, expect, it } from 'vitest';
import { parseDeployment } from '../packages/app/src/deployment.ts';
import { bubblePlacement, tourFor, tourKey } from '../packages/app/src/tour.ts';

/** Page tours: the steps a site ships per page, where a step's bubble goes, and when a tour counts as seen. */

const file = 'https://x.test/app/wrybill.json';

describe('tours in wrybill.json', () => {
  it('reads the steps of each page', () => {
    const d = parseDeployment({
      tours: {
        '/index-builder': [
          { title: 'Index configuration', text: 'An example index.' },
          { target: '.ib-checks', title: 'Checks', text: 'Run as you edit.', side: 'bottom', doc: '../docs/x.md#y' },
        ],
      },
    }, file);
    expect(d.tours).toEqual({
      '/index-builder': [
        { title: 'Index configuration', text: 'An example index.' },
        { target: '.ib-checks', title: 'Checks', text: 'Run as you edit.', side: 'bottom', doc: 'https://x.test/docs/x.md#y' },
      ],
    });
  });

  it('refuses a step without a title or text, a bad side, and a path without a slash', () => {
    expect(() => parseDeployment({ tours: { '/a': [{ title: 'T' }] } }, file)).toThrow(/tours\/a\[0\]/);
    expect(() => parseDeployment({ tours: { '/a': [{ title: 'T', text: 'x', side: 'up' }] } }, file)).toThrow(/side/);
    expect(() => parseDeployment({ tours: { a: [] } }, file)).toThrow(/tours key a/);
    expect(() => parseDeployment({ tours: [] }, file)).toThrow(/tours is not an object/);
  });

  it('finds the tour of a page, ignoring a trailing slash', () => {
    const tours = { '/search': [{ title: 'S', text: 's' }] };
    expect(tourFor(tours, '/search')).toBe(tours['/search']);
    expect(tourFor(tours, '/search/')).toBe(tours['/search']);
    expect(tourFor(tours, '/browse')).toBeUndefined();
    expect(tourFor(undefined, '/search')).toBeUndefined();
  });
});

describe('steps that edit the page, and tutorials', () => {
  it('reads a step\'s edit and the selector that shows it is made', () => {
    const d = parseDeployment({ tours: { '/a': [{ title: 'T', text: 't', do: { action: 'index', class: 'http://x/C' }, done: '.done' }] } }, file);
    expect(d.tours!['/a'][0]).toEqual({ title: 'T', text: 't', do: { action: 'index', class: 'http://x/C' }, done: '.done' });
    expect(() => parseDeployment({ tours: { '/a': [{ title: 'T', text: 't', do: { class: 'x' } }] } }, file)).toThrow(/do is not an object with an action/);
    expect(() => parseDeployment({ tours: { '/a': [{ title: 'T', text: 't', done: 3 }] } }, file)).toThrow(/done is not a selector/);
  });

  it('reads the edit a step makes on arrival', () => {
    const d = parseDeployment({ tours: { '/a': [{ title: 'T', text: 't', before: { action: 'filter', text: 'Country' } }] } }, file);
    expect(d.tours!['/a'][0].before).toEqual({ action: 'filter', text: 'Country' });
    expect(() => parseDeployment({ tours: { '/a': [{ title: 'T', text: 't', before: 'x' }] } }, file)).toThrow(/before is not an object with an action/);
  });

  it('reads tutorials per page, each with a title and steps', () => {
    const d = parseDeployment({ tutorials: { '/index-builder': [{ title: 'Two labels', steps: [{ title: 'S', text: 's', do: { action: 'clear' } }] }] } }, file);
    expect(d.tutorials).toEqual({ '/index-builder': [{ title: 'Two labels', steps: [{ title: 'S', text: 's', do: { action: 'clear' } }] }] });
    expect(() => parseDeployment({ tutorials: { '/a': [{ steps: [] }] } }, file)).toThrow(/tutorials\/a\[0\] needs a title/);
    expect(() => parseDeployment({ tutorials: { '/a': [{ title: 'T', steps: [{ title: 'S' }] }] } }, file)).toThrow(/tutorials\/a\[0\]\.steps\[0\] needs title and text/);
  });

  it('reads a step\'s text as a sentence or a list of points, and a tutorial\'s start edits', () => {
    const d = parseDeployment({ tutorials: { '/a': [{ title: 'T', start: [{ action: 'clear' }, { action: 'filter', text: 'Site' }], steps: [{ title: 'S', text: ['one', 'two'] }] }] } }, file);
    expect(d.tutorials!['/a'][0]).toEqual({ title: 'T', start: [{ action: 'clear' }, { action: 'filter', text: 'Site' }], steps: [{ title: 'S', text: ['one', 'two'] }] });
    expect(() => parseDeployment({ tours: { '/a': [{ title: 'T', text: [] }] } }, file)).toThrow(/needs title and text/);
    expect(() => parseDeployment({ tours: { '/a': [{ title: 'T', text: ['ok', ''] }] } }, file)).toThrow(/needs title and text/);
    expect(() => parseDeployment({ tutorials: { '/a': [{ title: 'T', steps: [], start: [{ text: 'x' }] }] } }, file)).toThrow(/start is not a list of actions/);
  });

  it('reads indexBuilder.start', () => {
    expect(parseDeployment({ indexBuilder: { bundle: 'b.json', start: 'empty' } }, file).indexBuilder?.start).toBe('empty');
    expect(parseDeployment({ indexBuilder: { bundle: 'b.json' } }, file).indexBuilder?.start).toBeUndefined();
    expect(() => parseDeployment({ indexBuilder: { bundle: 'b.json', start: 'blank' } }, file)).toThrow(/indexBuilder.start/);
  });
});

describe('when a tour counts as seen', () => {
  it('keys a tour by its page and its content, so changed steps show again', () => {
    const a = [{ title: 'A', text: 'a' }];
    const b = [{ title: 'A', text: 'a, changed' }];
    expect(tourKey('/search', a)).toBe(tourKey('/search', [{ title: 'A', text: 'a' }]));
    expect(tourKey('/search', a)).not.toBe(tourKey('/search', b));
    expect(tourKey('/search', a)).not.toBe(tourKey('/index-builder', a));
    expect(tourKey('/search', a)).toMatch(/^wrybill:tour:\/search:/);
  });
});

describe('bubble placement', () => {
  const vw = 1200, vh = 800, bw = 300, bh = 160;

  it('centres a step with no target', () => {
    const p = bubblePlacement(null, vw, vh, bw, bh);
    expect(p.side).toBe('center');
    expect(p.x).toBe(450);
    expect(p.y).toBe(320);
  });

  it('opens to the right of something on the left, and to the left of something on the right', () => {
    expect(bubblePlacement({ x: 20, y: 200, w: 200, h: 40 }, vw, vh, bw, bh).side).toBe('right');
    expect(bubblePlacement({ x: 900, y: 200, w: 200, h: 40 }, vw, vh, bw, bh).side).toBe('left');
  });

  it('goes below a full-width target, or above it near the bottom', () => {
    expect(bubblePlacement({ x: 0, y: 100, w: 1200, h: 60 }, vw, vh, bw, bh).side).toBe('bottom');
    expect(bubblePlacement({ x: 0, y: 700, w: 1200, h: 60 }, vw, vh, bw, bh).side).toBe('top');
  });

  it('keeps a step\'s side when it fits, and stays inside the window', () => {
    const p = bubblePlacement({ x: 20, y: 760, w: 200, h: 30 }, vw, vh, bw, bh, 'right');
    expect(p.side).toBe('right');
    expect(p.y + bh).toBeLessThanOrEqual(vh - 10);
    expect(p.y).toBeGreaterThanOrEqual(10);
  });

  it('centres when no side has room, as on a phone with a full-screen target', () => {
    expect(bubblePlacement({ x: 0, y: 0, w: 375, h: 812 }, 375, 812, 340, 200).side).toBe('center');
  });
});
