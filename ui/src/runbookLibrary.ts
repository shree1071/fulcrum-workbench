import { accounts, readRecord, saveRecord } from './workspace';
import type { RunbookEntry, IncidentRecord } from './types';

export type RunReference = Pick<IncidentRecord, 'id' | 'workload' | 'title' | 'status'>;
export type Progress = { done: number[]; notes: string; incident?: RunReference; bookId?: string };
type Library = {
  entries: RunbookEntry[];
  hidden: string[];
  runs: Record<string, Progress>;
  selected?: string;
  scope?: Record<string, string>;
};
const key = 'fulcrum:operator-checklists';
export function readLibrary(): Library {
  const saved = accounts ? readRecord('runbooks') : JSON.parse(sessionStorage.getItem(key) || 'null');
  return { entries: [], hidden: [], runs: {}, ...(saved as Partial<Library>) };
}
export function writeLibrary(patch: Partial<Library>) {
  const next = { ...readLibrary(), ...patch };
  if (accounts) saveRecord('runbooks', next);
  else sessionStorage.setItem(key, JSON.stringify(next));
}
export function procedureSteps(content: string) {
  let inCode = false;
  const steps: string[] = [];
  for (const line of content.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    const match = line.match(/^\s*(?:\d+[.)]|[-*+])\s+(?:\[[ xX]\]\s*)?(.+)$/);
    if (!inCode && match) steps.push(match[1].trim());
  }
  return steps;
}
