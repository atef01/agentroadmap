import * as path from 'node:path';
import * as z from 'zod/v4';

export const TaskStatus = z.enum([
  'planned',
  'pending_approval',
  'in_progress',
  'in_review',
  'done',
  'changes_requested',
  'rejected',
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const Criterion = z.object({
  id: z.string().regex(/^C\d+$/).describe('Criterion id, e.g. "C1"'),
  text: z.string().min(1).describe('Acceptance criterion text'),
});
export type Criterion = z.infer<typeof Criterion>;

const CommandEvidence = z.object({
  type: z.literal('command'),
  command: z.string().min(1).describe('Command that was run'),
  output: z.string().describe('Command output (may be empty)'),
  exitCode: z.number().int().describe('Command exit code'),
});
const ExplanationEvidence = z.object({
  type: z.literal('explanation'),
  text: z.string().min(1).describe('Free-text explanation'),
});
export const Evidence = z.discriminatedUnion('type', [
  CommandEvidence,
  ExplanationEvidence,
]);
export type Evidence = z.infer<typeof Evidence>;

export const CriterionEvidence = z.object({
  criterionId: z.string().regex(/^C\d+$/).describe('Id of the criterion this evidence addresses'),
  evidence: Evidence,
});
export type CriterionEvidence = z.infer<typeof CriterionEvidence>;

export const StateSchema = z.object({
  spec: z
    .object({ id: z.string(), title: z.string(), link: z.string() })
    .optional(),
  tasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      status: TaskStatus,
      link: z.string(),
      criteria: z.array(Criterion).optional(),
    })
  ),
  questions: z.array(
    z.object({
      id: z.string(),
      link: z.string(),
    })
  ),
  decisions: z.array(
    z.object({
      id: z.string(),
      questionId: z.string(),
      link: z.string(),
    })
  ),
  reports: z.array(
    z.object({
      id: z.string(),
      taskId: z.string(),
      link: z.string(),
      evidence: z.array(CriterionEvidence).optional(),
      gitDiffSummary: z.string().optional(),
    })
  ),
});

export type State = z.infer<typeof StateSchema>;
export type Task = State['tasks'][number];
export type Question = State['questions'][number];
export type Decision = State['decisions'][number];
export type Report = State['reports'][number];

export const EMPTY_STATE: State = {
  tasks: [],
  questions: [],
  decisions: [],
  reports: [],
};

/**
 * Validate a user-supplied id used to build a file path under .agentroadmap/.
 * Rejects path separators, '..', '.', absolute paths, and anything that is
 * not a simple identifier so nothing can read or write outside .agentroadmap/.
 */
export function validateId(id: unknown, what: string): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new Error(`agentroadmap: invalid ${what} id`);
  }
  if (id === '.' || id === '..' || path.isAbsolute(id)) {
    throw new Error(`agentroadmap: invalid ${what} id`);
  }
  return id;
}

export interface Storage {
  init: () => Promise<void>;
  getState: () => Promise<State>;
  saveSpec: (title: string, body: string) => Promise<void>;
  sendTask: (
    title: string,
    body: string,
    criteria: Array<{ text: string }>
  ) => Promise<string>;
  getTask: (
    taskId: string,
    role: 'planner' | 'coder'
  ) => Promise<{
    task: Task & { criteria: Criterion[] };
    reviewNotes: string | undefined;
    evidenceByCriterion: Record<string, CriterionEvidence>;
  }>;
  sendReport: (
    taskId: string,
    summary: string,
    filesChanged: string[],
    testResults: string,
    openIssues: string,
    evidence: Array<{ criterionId: string; evidence: Evidence }>,
    gitDiffSummary: string
  ) => Promise<string>;
  reviewReport: (
    taskId: string,
    approve: boolean,
    notes?: string
  ) => Promise<string>;
  checkInbox: () => Promise<Array<{ id: string; text: string }>>;
  answerQuestion: (
    questionId: string,
    answer: string,
    reason: string
  ) => Promise<void>;
  askQuestion: (text: string) => Promise<string>;
  waitForAnswer: (questionId: string) => Promise<string>;
  getContext: () => Promise<string>;
}
