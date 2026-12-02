import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { renderEvolutionLines } from '../../model/evolutionDoc';
import { BRANCHES, LINES, STAGES, allSpecies, displayName, speciesFor, spritePath } from '../../model/species';

const EXTENSION_ROOT = path.resolve(__dirname, '..', '..', '..');

suite('species', () => {
    test('line ids are unique', () => {
        const ids = LINES.map(line => line.id);
        assert.strictEqual(new Set(ids).size, ids.length);
    });

    test('every species in every line has a sprite at its stage', () => {
        const missing: string[] = [];
        for (const line of LINES) {
            for (const branch of BRANCHES) {
                for (const stage of STAGES) {
                    const name = speciesFor(line, stage, branch);
                    const file = path.join(EXTENSION_ROOT, ...spritePath(stage, name));
                    if (!fs.existsSync(file)) {
                        missing.push(`${line.id}/${stage}/${name}`);
                    }
                }
            }
        }
        assert.deepStrictEqual(missing, []);
    });

    test('docs/evolution-lines.md matches the code (run `npm run docs:evolutions`)', () => {
        const doc = fs.readFileSync(path.join(EXTENSION_ROOT, 'docs', 'evolution-lines.md'), 'utf8');
        assert.strictEqual(doc, renderEvolutionLines());
    });

    test('displayName formats variants and eggs', () => {
        assert.strictEqual(displayName('Gabumon_X'), 'Gabumon X');
        assert.strictEqual(displayName('Agu_Digitama'), 'Agu Digitama');
        assert.strictEqual(displayName('Agumon'), 'Agumon');
    });

    test('the guide lists each species once, eggs included', () => {
        const all = allSpecies();
        assert.strictEqual(new Set(all).size, all.length);
        assert.strictEqual(all.length, 125);
        assert.deepStrictEqual(all.slice(0, 10), ['Agu_Digitama', 'Zurumon', 'Koromon', 'Agumon', 'Greymon', 'MetalGreymon', 'WarGreymon', 'Tyrannomon', 'SkullGreymon', 'BlackWarGreymon']);
        for (const shared of ['Woodmon', 'BlackTailmon', 'YukimiBotamon', 'LadyDevimon', 'Lilithmon']) {
            assert.strictEqual(all.filter(name => name === shared).length, 1, shared);
        }
    });
});
