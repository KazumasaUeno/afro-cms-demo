import { REQUIREMENT_QUESTIONS } from '@/data/requirements';
import { isAnswered, validateAnswer } from '@/features/requirements/validation';
import type { AnswerValue } from '@/types';

export type Plan = { kind: 'hold' } | { kind: 'delete' } | { kind: 'write'; value: AnswerValue };

/** 保存してよい値か（Rules の validAnswers と同じ条件を画面の検査で先に見る）。途中の値は保存しない */
export function planAnswer(questionId: string, value: AnswerValue): Plan {
  if (!isAnswered(value)) return { kind: 'delete' };
  const q = REQUIREMENT_QUESTIONS.find((x) => x.id === questionId);
  if (!q) return { kind: 'hold' };
  if (questionId === 'q-competitor') {
    const list = (Array.isArray(value) ? value : [value]).map((v) => v.trim()).filter(Boolean);
    if (!list.length) return { kind: 'delete' };
    return list.length <= 3 && list.every((v) => v.length <= 200) ? { kind: 'write', value: list } : { kind: 'hold' };
  }
  return validateAnswer(q, value, false) ? { kind: 'hold' } : { kind: 'write', value };
}
