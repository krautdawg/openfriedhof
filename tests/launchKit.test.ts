import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from '../src/shared/brand.ts';

/** Files a product rewrites before it goes public (docs/BUILDING-A-PRODUCT.md, "Launch kit"). */
const ROOT = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const KIT = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/anleitung.md', 'docs/guide.md', 'docs/agents.md', 'docs/releases/v0.1.0.md', 'llms.txt', 'server.json', 'glama.json', '.claude-plugin/marketplace.json', '.github/ISSUE_TEMPLATE/config.yml', '.github/ISSUE_TEMPLATE/fehler.yml'];
// OWNER only in capitals: every marketplace.json has a key "owner".
const PLACEHOLDER = /\bOWNER\b|\b[Oo]pen[Aa]pp\b|\bTODO\b/;
// Both names must still be the chassis's: an app that renamed only one of them is already an app.
const isChassis = (JSON.parse(read('package.json')) as { name: string }).name === 'openapps-chassis' && (BRAND.name as string) === 'OpenApp';

describe('launch kit', () => {
  it.each(KIT)('%s: placeholders in the chassis, none left in an app', (file) => {
    const left = read(file).split('\n').filter((l) => PLACEHOLDER.test(l));
    if (isChassis) expect(left).not.toEqual([]);
    else expect(left).toEqual([]);
  });

  it.each(['docs/anleitung.md', 'docs/guide.md'])('%s: every word in bold is a label and every quoted message a text of the app', (file) => {
    const text = (glob: string) => globSync(glob, { cwd: ROOT }).map(read).join('\n').replaceAll("\\'", "'");
    const labels = [...read(file).matchAll(/\*\*(.+?)\*\*/g)].flatMap((m) => m[1]!.split(' → '));
    const catalog = text('src/web/lang/catalog/**/*.ts');
    expect(labels.length).toBeGreaterThan(50);
    expect(labels.filter((l) => !catalog.includes(`'${l}'`))).toEqual([]);
    const messages = [...read(file).matchAll(/^\| [„"](.+?)[“"] \|/gm)].map((m) => m[1]!);
    const texts = catalog + text('src/server/**/*.ts');
    expect(messages.length).toBeGreaterThan(10);
    expect(messages.filter((m) => !texts.includes(`'${m}'`))).toEqual([]);
  });

  it('describes the MCP server for the registry', () => {
    const s = JSON.parse(read('server.json')) as { name: string; description: string; version: string; repository: { url: string }; remotes: { url: string }[] };
    expect(s.repository.url).toBe(`https://github.com/${s.name.replace('io.github.', '')}`);
    expect(s.description.length).toBeLessThanOrEqual(100);
    expect(s.version).toBe((JSON.parse(read('package.json')) as { version: string }).version);
    expect(s.remotes[0]!.url).toBe('https://{host}/mcp');
  });
});
