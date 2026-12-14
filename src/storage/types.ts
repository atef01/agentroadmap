import * as path from 'node:path';
import * as z from 'zod/v4';

export const TaskStatus = z.enum([
  'planned',
  'in_progress',
  'in_review',
  'done',
  'changes_requested',
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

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
  sendTask: (title: string, body: string) => Promise<string>;
  getTask: (
    taskId: string,
    role: 'planner' | 'coder'
  ) => Promise<{ task: Task; reviewNotes: string | undefined }>;
  sendReport: (
    taskId: string,
    summary: string,
    filesChanged: string[],
    testResults: string,
    openIssues: string
  ) => Promise<string>;
  reviewReport: (
    taskId: string,
    approve: boolean,
    notes?: string
  ) => Promise<string>;
  checkInbox: () => Promise<Question[]>;
  answerQuestion: (
    questionId: string,
    answer: string,
    reason: string
  ) => Promise<void>;
  askQuestion: (text: string) => Promise<string>;
  waitForAnswer: (questionId: string) => Promise<string>;
  getContext: () => Promise<string>;
}
