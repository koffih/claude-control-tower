/**
 * What kind of work is this prompt?
 *
 * The pilot's first question, before any quota arithmetic: does this request
 * need the big model at all? A reworded email does not; a race condition does.
 *
 * It is a local, rule-based reader on purpose. Asking a small model to rate each
 * prompt (as some routers do) spends quota to save quota, adds seconds to every
 * turn, and sends the prompt text to another call. Rules cost nothing, answer in
 * under a millisecond and can be read, tested and corrected in one place.
 *
 * Three levels, and the only thing each decides is whether to step DOWN:
 *
 *  - `hard`   debugging, architecture, security, maths, migrations, concurrency,
 *             performance, audits, long briefs: the model you chose stays.
 *  - `medium` ordinary coding and questions: Sonnet is plenty.
 *  - `simple` plain text work (rewrite, translate, summarise, a title, a commit
 *             message), short factual questions: Sonnet at low effort.
 *
 * When in doubt it says `medium`, never `simple`, and a hard signal always wins.
 * A wrong `hard` costs a little quota; a wrong `simple` costs a bad answer.
 */

export type TaskLevel = 'simple' | 'medium' | 'hard';

export interface TaskReading {
  readonly level: TaskLevel;
  /** A few words saying what decided it, shown by `/tower-pilot`. */
  readonly why: string;
}

/** Lowercase and strip accents, so `\b` works on French text (it is ASCII-only). */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const HARD_WORDS = [
  // finding what is wrong
  'debug',
  'debog',
  'bug',
  'erreur',
  'error',
  'exception',
  'stack ?trace',
  'traceback',
  'crash',
  'plante',
  'regression',
  'flaky',
  'intermittent',
  'ne marche (plus|pas)',
  'ne fonctionne (plus|pas)',
  'root cause',
  'cause (racine|profonde)',
  // shape of a system
  'architect',
  'conception',
  'concevoir',
  'design (de|du|d)',
  'system design',
  'refactor',
  'refonte',
  'migrat',
  'schema',
  // things that must be right
  'securite',
  'security',
  'vulnerab',
  'faille',
  'injection',
  'authentifi',
  'authentic',
  'chiffrement',
  'encrypt',
  'permission',
  'rls',
  // hard reasoning
  'algorithm',
  'complexite',
  'optimis',
  'performance',
  'latence',
  'memory leak',
  'fuite (de )?memoire',
  'race condition',
  'deadlock',
  'concurren',
  'transaction',
  'idempoten',
  'calcul',
  'math',
  'demonstr',
  'preuve',
  'prove',
  'theorem',
  'formule',
  'probabilit',
  'statisti',
  // running things for real
  'deploie',
  'deploy',
  'mise en production',
  'rollback',
  'incident',
  'audit',
  'post-?mortem',
  'strategie',
  'strategy',
  'plan (d|de|du) ',
  'investigu',
  'enquet',
];

const SIMPLE_WORDS = [
  'traduis',
  'traduire',
  'traduction',
  'translate',
  'reformule',
  'reecris',
  'rewrite',
  'rephrase',
  'paraphras',
  'resume',
  'resumer',
  'summar',
  'orthographe',
  'grammaire',
  'typo',
  'corrige (le|ce|cette|mon|ma|mes) (texte|phrase|paragraphe|message|mail|courriel)',
  'proofread',
  'courriel',
  'e-?mail',
  'message (de|pour)',
  'titre',
  'title',
  'slogan',
  'accroche',
  'legende',
  'caption',
  'description (de|du|d)',
  'message de commit',
  'commit message',
  'renomme',
  'rename',
  'formate',
  'reformate',
  'liste (les|des|moi)',
  "c'est quoi",
  "qu'est[- ]ce (que|qu)",
  'what is',
  "what's",
  'definition',
  'definis',
  'synonyme',
  'combien de',
];

const ACKNOWLEDGEMENT =
  /^\s*(ok|okay|oui|non|yes|no|go|vas-?y|continue|continues|merci|thanks|parfait|super|d'accord|fais-?le|do it|c'est bon|valide|ca marche)\b[\s.!]*$/;

const HARD_RE = new RegExp(`\\b(${HARD_WORDS.join('|')})`);
const SIMPLE_RE = new RegExp(`\\b(${SIMPLE_WORDS.join('|')})`);

/** A code fence, a stack frame, or a failing-test line: material to reason over. */
const CODE_FENCE = /```/;
const STACK_FRAME = /(^|\n)\s*(at \S+ \(|File ".+", line \d+|Traceback|.+Error: )/;
const FILE_PATH = /(?:\.{0,2}\/)?(?:[\w.-]+\/)+[\w.-]+\.\w{1,6}\b/g;

/** Over this many characters a prompt is a brief, not a question. */
const BRIEF_LENGTH = 2500;
/** Over this many characters it is no longer "a quick text job". */
const SIMPLE_MAX_LENGTH = 700;

/**
 * Reads one prompt.
 *
 * `previous` is the level in force: a bare "ok" or "continue" carries on the work
 * it answers, so it inherits that level instead of being read on its own.
 */
export function classifyTask(text: string, previous: TaskLevel | null = null): TaskReading {
  const raw = text.trim();
  if (raw === '') return { level: previous ?? 'medium', why: 'empty prompt' };

  // A slash command (a relauncher's `/autonomous-mode`, a skill) starts work the
  // line itself does not describe, so it is judged by what it can lead to.
  if (raw.startsWith('/')) return { level: 'hard', why: 'a command that starts open-ended work' };

  const plain = normalize(raw);

  if (ACKNOWLEDGEMENT.test(plain) && previous !== null) {
    return { level: previous, why: 'continues the previous task' };
  }

  const hard = HARD_RE.exec(plain);
  if (hard !== null)
    return { level: 'hard', why: `"${hard[1] ?? hard[0]}" asks for careful reasoning` };

  if (STACK_FRAME.test(raw)) return { level: 'hard', why: 'an error trace to read' };
  if (raw.length > BRIEF_LENGTH) return { level: 'hard', why: 'a long brief' };

  const paths = new Set(raw.match(FILE_PATH) ?? []);
  if (paths.size >= 4) return { level: 'hard', why: `${paths.size} files in play` };

  const simple = SIMPLE_RE.exec(plain);
  if (simple !== null && raw.length <= SIMPLE_MAX_LENGTH && !CODE_FENCE.test(raw)) {
    return { level: 'simple', why: `plain text work ("${simple[1] ?? simple[0]}")` };
  }

  return { level: 'medium', why: 'ordinary work' };
}
