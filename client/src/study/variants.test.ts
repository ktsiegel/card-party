import { expect, test } from 'vitest';
import { TREATMENTS, VARIANTS } from './variants';

test('every curated variant but the standard one has a treatment, and every treatment is used', () => {
  expect(VARIANTS).toHaveLength(62);
  expect(VARIANTS.filter(({ treatments }) => !treatments.length).map(({ name }) => name)).toEqual(['No Variant']);
  expect(new Set(VARIANTS.flatMap(({ treatments }) => treatments)).size).toBe(Object.keys(TREATMENTS).length);
});

test('the written table is up to date', async () => {
  const rows = VARIANTS.map(({ recipe, name, line, treatments }) => `| ${name} | \`${recipe}\` | ${line} | ${treatments.map((one) => TREATMENTS[one]).join(', ') || 'None'} |`);
  const table = `# Variant study (C8)\n\nWhich treatments each of the 62 curated variants needs. Written from \`client/src/study/variants.ts\`.\n\n| Variant | Recipe | In plain words | Treatments |\n| --- | --- | --- | --- |\n${rows.join('\n')}\n`;
  await expect(table).toMatchFileSnapshot('../../../docs/variant-study.md');
});
