import { expect, test } from 'claude-code/testing';
import { classifyTask, type TaskLevel } from './classify.js';

/**
 * Prompts of the kind the owner actually sends, in French and English, with the
 * level a person would give them. Each row is one decision the reader must get
 * right; the rows that matter most are the hard ones, because a hard prompt read
 * as easy is a bad answer.
 */
const CASES: readonly (readonly [string, TaskLevel])[] = [
  // plain text work: a small model is plenty
  ['Reformule ce paragraphe pour qu il soit plus court', 'simple'],
  ['Traduis ce message en anglais : Bonjour, merci pour votre retour', 'simple'],
  ['Résume ce texte en trois phrases', 'simple'],
  ['Donne-moi un titre accrocheur pour cet article', 'simple'],
  ['Rédige un courriel pour relancer le client', 'simple'],
  ['Écris le message de commit', 'simple'],
  ["c'est quoi un webhook ?", 'simple'],
  ['rewrite this sentence to sound more natural', 'simple'],
  ['What is a foreign key?', 'simple'],
  // ordinary work: Sonnet is plenty
  ['Ajoute un bouton Exporter sur la page des factures', 'medium'],
  ['Change la couleur du bandeau en bleu', 'medium'],
  ['Add a loading spinner to the submit button', 'medium'],
  ['Lis le fichier package.json et dis-moi la version', 'medium'],
  // careful work: the big model stays
  ['Débogue pourquoi le paiement échoue une fois sur dix', 'hard'],
  ['Il y a une race condition dans la file des jobs', 'hard'],
  ['Conçois l architecture de la synchronisation hors ligne', 'hard'],
  ['Fais un audit de sécurité de cette API', 'hard'],
  ['Calcule la complexité de cet algorithme et optimise-le', 'hard'],
  ['Prépare la migration de la base vers le nouveau schéma', 'hard'],
  ['Prove that this recurrence is O(n log n)', 'hard'],
  ['Why does this crash? Error: Cannot read properties of undefined', 'hard'],
  ['Traceback (most recent call last):\n  File "app.py", line 12, in <module>', 'hard'],
  ['Regarde src/a/x.ts src/b/y.ts src/c/z.ts src/d/w.ts et harmonise-les', 'hard'],
  ['/autonomous-mode', 'hard'],
];

for (const [prompt, expected] of CASES) {
  test(`${expected}: ${prompt.split('\n')[0]?.slice(0, 60)}`, () => {
    expect(classifyTask(prompt).level).toBe(expected);
  });
}

test('a hard signal beats a simple one in the same prompt', () => {
  // "résume" is a text verb, "sécurité" is not negotiable.
  expect(classifyTask('Résume les failles de sécurité trouvées').level).toBe('hard');
});

test('a long brief is never read as simple', () => {
  const brief = `Reformule ceci. ${'Contexte détaillé. '.repeat(200)}`;
  expect(classifyTask(brief).level).toBe('hard');
});

test('a text job with code pasted in is not simple', () => {
  expect(classifyTask('Reformule ce commentaire :\n```ts\nconst a = 1\n```').level).toBe('medium');
});

test('an acknowledgement carries on the previous level', () => {
  expect(classifyTask('ok', 'hard').level).toBe('hard');
  expect(classifyTask('Continue.', 'simple').level).toBe('simple');
  expect(classifyTask('oui, vas-y !', 'medium').level).toBe('medium');
});

test('an acknowledgement with nothing before it is just ordinary work', () => {
  expect(classifyTask('ok').level).toBe('medium');
});

test('an empty prompt keeps the previous level', () => {
  expect(classifyTask('   ', 'hard').level).toBe('hard');
});

test('accented words are read like plain ones', () => {
  expect(classifyTask('Quelle est la sécurité de ce flux ?').level).toBe('hard');
  expect(classifyTask('Réécris ce message').level).toBe('simple');
});
