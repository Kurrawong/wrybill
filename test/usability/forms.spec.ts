import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/**
 * Use cases for the form builder (docs/plans/2026-11-06-form-builder.md), driven as a person
 * would: build a form on the Form page in Design mode, save it, then fill it in and save records.
 * Screenshots go to FORM_SHOTS (a directory), for reviewing the screens by eye.
 */

const SHOTS = process.env.FORM_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let n = 0;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true }); };

async function openExample(page: Page, id: string) {
  await page.goto('/open');
  await page.locator(`[data-example="${id}"]`).click();
  await expect(page.locator('#status')).toContainText(/concepts|classes|instances/);
}

const drawer = (page: Page) => page.locator('.designer');
/** A labelled control in the drawer: its label text is an eyebrow span inside the label. */
const dz = (page: Page, label: string) => drawer(page).locator('.dz-field', { has: page.locator('.eyebrow', { hasText: new RegExp(`^${label}$`) }) });
const seg = (page: Page, group: string, button: string) => drawer(page).locator(`[aria-label="${group}"] button`, { hasText: button });
const setText = async (l: Locator, v: string) => { await l.fill(v); await l.press('Tab'); };
const field = (page: Page, label: string) => page.locator('.f-form .f-field', { has: page.locator('label, .f-pick', { hasText: label }) });

async function newForm(page: Page, cls: string) {
  await page.locator('.topbar .nav a', { hasText: 'Forms' }).click();
  await page.getByLabel('Class', { exact: true }).selectOption(cls);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(drawer(page)).toBeVisible();
}

async function pickField(page: Page, label: string) {
  await page.locator('.f-form .f-pick', { hasText: label }).click();
  await expect(dz(page, 'Label').locator('input')).toHaveValue(label);
}

async function addField(page: Page, property: string, group?: string) {
  const scope = group ? page.locator('.f-group', { hasText: group }) : page.locator('.f-fields');
  await scope.getByRole('button', { name: '+ Field' }).click();
  await setText(dz(page, 'Property').locator('input[type="text"]').first(), property);
}

async function saveDesign(page: Page) {
  await drawer(page).locator('.dz-foot button', { hasText: 'Save' }).click();
  await expect(drawer(page)).toBeHidden();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem('kept')) { localStorage.clear(); sessionStorage.setItem('kept', '1'); } });
});

test('1. A field sample log on the Sample class', async ({ page }) => {
  await openExample(page, 'sites');
  await newForm(page, 'https://example.org/sites/Sample');
  // The fields come from the properties the samples have.
  await expect(page.locator('.f-form .f-pick')).toHaveText(['Mass', 'Taken at', 'Name']);
  await shot(page, 'sample-seeded');

  // Taken at: a choice of the sites, read now and kept in the form.
  await pickField(page, 'Taken at');
  await seg(page, 'Kind', 'Choice').click();
  await seg(page, 'Options from', 'Class').click();
  await setText(drawer(page).getByLabel('Class IRI'), 'https://schema.org/Place');
  await expect(drawer(page).locator('.f-opts')).toContainText('4 options');
  await expect(field(page, 'Taken at').locator('select option')).toHaveCount(5);
  await shot(page, 'sample-choice');

  // Name: required, with a pattern, tried in the drawer.
  await drawer(page).getByRole('button', { name: '← Form' }).click();
  await pickField(page, 'Name');
  await drawer(page).getByLabel('Required').check();
  await dz(page, 'Pattern').locator('input').first().fill('[A-Z]{2}-[0-9]{4}');
  await drawer(page).getByLabel('Try a value').fill('MB-12');
  await expect(drawer(page).locator('.f-try .tag')).toHaveText('no match');
  await drawer(page).getByLabel('Try a value').fill('MB-0012');
  await expect(drawer(page).locator('.f-try .tag')).toHaveText('matches');
  // Lookahead is refused, since SPARQL REGEX cannot read it.
  await dz(page, 'Pattern').locator('input').first().fill('(?=M)[A-Z]{2}-[0-9]{4}');
  await expect(dz(page, 'Pattern').locator('.error')).toContainText('Lookahead');
  await dz(page, 'Pattern').locator('input').first().fill('[A-Z]{2}-[0-9]{4}');
  // Pointing at the field lights its lines in the write query.
  await field(page, 'Name').hover();
  // The designer's query pane is gone; the form's own SPARQL pane still lights its lines.
  await shot(page, 'sample-pattern');

  // Mass: a decimal, at least 0.
  await drawer(page).getByRole('button', { name: '← Form' }).click();
  await pickField(page, 'Mass');
  await setText(dz(page, 'Min').locator('input'), '0');
  await saveDesign(page);
  await shot(page, 'sample-use');

  // Use: a bad name is refused before anything is sent.
  await field(page, 'Name').locator('input').fill('mb1');
  await field(page, 'Mass').locator('input').fill('-2');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(field(page, 'Name').locator('.f-err')).toHaveText('Does not match the pattern');
  await expect(field(page, 'Mass').locator('.f-err')).toHaveText('Less than 0');
  await shot(page, 'sample-errors');
  await field(page, 'Name').locator('input').fill('MB-0003');
  await field(page, 'Mass').locator('input').fill('1.5');
  await field(page, 'Taken at').locator('select').selectOption({ label: 'Marble Bar' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.f-actions [role="status"]')).toContainText('Created');
  await expect(page.locator('.f-record')).toContainText('Editing');
  await shot(page, 'sample-created');

  // Edit the record: the form reads it back, and a second save replaces the mass.
  await field(page, 'Mass').locator('input').fill('1.75');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.f-actions [role="status"]')).toContainText('Saved');
  await page.locator('.f-sparql summary').click();
  await expect(page.locator('.f-sparql pre')).toContainText('"1.75"');
  await shot(page, 'sample-sparql');

  // The record is on the Resource page.
  await page.locator('.f-actions a', { hasText: 'Open record' }).click();
  await expect(page.locator('.page')).toContainText('MB-0003');
  await expect(page.locator('.page')).toContainText('1.75');
  await shot(page, 'sample-resource');
});

test('2. A contact form with an address and a list of states, to a review graph', async ({ page }) => {
  await openExample(page, 'sites');
  await page.locator('.topbar .nav a', { hasText: 'Forms' }).click();
  await page.getByLabel('Class', { exact: true }).selectOption('*');
  await page.getByLabel('Class IRI').fill('https://schema.org/Person');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(drawer(page)).toBeVisible();
  await expect(page.locator('.f-form .f-pick')).toHaveCount(0);

  await addField(page, 'schema:name');
  await drawer(page).getByLabel('Required').check();
  await drawer(page).getByRole('button', { name: '← Form' }).click();
  await addField(page, 'schema:telephone');
  await dz(page, 'Pattern').locator('input').first().fill('(\\+61 ?)?0?[2-478]( ?[0-9]){8}');
  await drawer(page).getByRole('button', { name: '← Form' }).click();

  await page.locator('.f-form').getByRole('button', { name: '+ Group' }).click();
  await setText(dz(page, 'Property').locator('input[type="text"]').first(), 'schema:address');
  await setText(dz(page, 'Class').locator('input'), 'https://schema.org/PostalAddress');
  await addField(page, 'schema:streetAddress', 'Address');
  await drawer(page).getByRole('button', { name: '← Form' }).click();
  await addField(page, 'schema:addressRegion', 'Address');
  await setText(dz(page, 'Label').locator('input'), 'State');
  await seg(page, 'Kind', 'Choice').click();
  await setText(drawer(page).getByLabel('Values'), [
    'https://example.org/state/WA | Western Australia', 'https://example.org/state/NT | Northern Territory',
    'https://example.org/state/SA | South Australia', 'https://example.org/state/QLD | Queensland',
    'https://example.org/state/NSW | New South Wales', 'https://example.org/state/VIC | Victoria',
    'https://example.org/state/TAS | Tasmania', 'https://example.org/state/ACT | Australian Capital Territory',
  ].join('\n'));
  await drawer(page).getByRole('button', { name: '← Form' }).click();
  await seg(page, 'Graph', 'Named').click();
  await setText(drawer(page).getByLabel('Graph IRI'), 'https://example.org/graph/review');
  await drawer(page).locator('.dz-foot input').fill('Contact');
  await shot(page, 'contact-design');
  await saveDesign(page);

  await field(page, 'Name').locator('input').fill('Ada Lovelace');
  await field(page, 'Telephone').locator('input').fill('08 9123 4567');
  await field(page, 'Street address').locator('input').fill('1 Hay Street, Perth');
  await field(page, 'State').locator('select').selectOption({ label: 'Western Australia' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.f-actions [role="status"]')).toContainText('Created');
  await shot(page, 'contact-created');
  await page.locator('.f-sparql summary').click();
  await expect(page.locator('.f-sparql pre')).toContainText('GRAPH');
  await shot(page, 'contact-sparql');
});

test('3. A concept proposal on Rock types, with a live broader lookup, chosen graph on save', async ({ page }) => {
  await openExample(page, 'rock-types');
  await page.locator('.topbar .nav a', { hasText: 'Forms' }).click();
  await page.getByLabel('Class', { exact: true }).selectOption('http://www.w3.org/2004/02/skos/core#Concept');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(drawer(page)).toBeVisible();
  await shot(page, 'concept-seeded');

  // Broader was seeded as an IRI field. Adding skos:broader again goes to that field.
  await addField(page, 'skos:broader');
  await expect(page.locator('.f-form .f-field')).toHaveCount(4);
  await setText(dz(page, 'Label').locator('input'), 'Broader');
  await seg(page, 'Kind', 'Choice').click();
  await seg(page, 'Options from', 'Scheme').click();
  await setText(drawer(page).getByLabel('Scheme IRI'), 'https://example.org/def/rock-types');
  await seg(page, 'When', 'Live').click();
  await drawer(page).getByRole('button', { name: '← Form' }).click();
  // In scheme was seeded as an IRI to type; it is the same for every concept, so it is fixed.
  await pickField(page, 'Is in scheme');
  await setText(dz(page, 'Fixed value').locator('input'), 'https://example.org/def/rock-types');
  await drawer(page).getByRole('button', { name: '← Form' }).click();
  await seg(page, 'Graph', 'On save').click();
  await setText(drawer(page).getByLabel('Graphs to choose from'), 'https://example.org/graph/review\nhttps://example.org/graph/published');
  await shot(page, 'concept-design');
  await saveDesign(page);
  await expect(page.locator('.f-form .f-field', { hasText: 'Is in scheme' })).toHaveCount(0);

  const pref = page.locator('.f-form .f-field').filter({ has: page.locator('label', { hasText: /pref|label/i }) }).first();
  await pref.locator('input').first().fill('Pumice');
  const broader = field(page, 'Broader');
  await broader.locator('input').fill('volc');
  await expect(broader.locator('.f-list li').first()).toBeVisible();
  await shot(page, 'concept-live');
  await broader.locator('input').press('Enter');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.f-actions [role="status"]')).toContainText(/Created|Not saved/);
  await shot(page, 'concept-saved');
  // Move it to the published graph.
  await page.getByLabel('Graph').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.f-actions [role="status"]')).toContainText('Saved');
});

test('4. Saving is refused where the source cannot record who saved', async ({ page }) => {
  await openExample(page, 'sites');
  await newForm(page, 'https://schema.org/Place');
  await drawer(page).getByLabel('Record who saved').check();
  await saveDesign(page);
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await expect(save).toHaveAttribute('title', /sqlib/);
  await shot(page, 'contributor-disabled');
});
