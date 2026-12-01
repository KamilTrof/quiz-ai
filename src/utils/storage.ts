import { createStore, del, get, set, values } from 'idb-keyval';
import type { Quiz, QuizQuestion } from '../types/quiz';

export type SavedQuiz = Quiz;

const API_KEY_STORAGE_KEY = 'quiz_ai_gemini_api_key';
const MODEL_STORAGE_KEY = 'quiz_ai_selected_model';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const quizStore = createStore('quiz-ai-db', 'quizzes');

export function getSelectedModel(): string {
  try {
    const value = localStorage.getItem(MODEL_STORAGE_KEY);
    return value && value.trim().length > 0 ? value.trim() : DEFAULT_GEMINI_MODEL;
  } catch {
    return DEFAULT_GEMINI_MODEL;
  }
}

export function saveSelectedModel(modelId: string): void {
  localStorage.setItem(MODEL_STORAGE_KEY, modelId.trim() || DEFAULT_GEMINI_MODEL);
}

export function getApiKey(): string | null {
  try {
    const value = localStorage.getItem(API_KEY_STORAGE_KEY);
    return value && value.trim().length > 0 ? value.trim() : null;
  } catch {
    return null;
  }
}

export function saveApiKey(apiKey: string): void {
  localStorage.setItem(API_KEY_STORAGE_KEY, apiKey.trim());
}

export function clearApiKey(): void {
  localStorage.removeItem(API_KEY_STORAGE_KEY);
}

export async function getAllQuizzes(): Promise<Quiz[]> {
  const all = await values<Quiz>(quizStore);
  return all.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

export async function getQuizById(id: string): Promise<Quiz | undefined> {
  return get<Quiz>(id, quizStore);
}

export async function saveQuiz(quiz: Quiz): Promise<void> {
  await set(quiz.id, quiz, quizStore);
}

export async function deleteQuiz(id: string): Promise<void> {
  await del(id, quizStore);
}

export function exportQuizToJson(quiz: Quiz): void {
  const json = JSON.stringify(quiz, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const safeTitle = quiz.title
    .toLowerCase()
    .replace(/[^a-z0-9ąćęłńóśźż_-]+/gi, '-')
    .replace(/^-+|-+$/g, '');
  const filename = `${safeTitle || 'test'}.json`;

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function normalizeQuestion(raw: unknown, index: number): QuizQuestion {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Nieprawidłowy format pytania nr ${index + 1}.`);
  }
  const q = raw as Record<string, unknown>;
  if (typeof q.questionText !== 'string' || !Array.isArray(q.options)) {
    throw new Error(`Brak wymaganych pól w pytaniu nr ${index + 1}.`);
  }

  const options = q.options.map((opt, optIdx) => {
    if (!opt || typeof opt !== 'object') {
      throw new Error(`Nieprawidłowa opcja w pytaniu nr ${index + 1}.`);
    }
    const o = opt as Record<string, unknown>;
    return {
      id: typeof o.id === 'string' && o.id ? o.id : String.fromCharCode(97 + optIdx),
      text: typeof o.text === 'string' ? o.text : String(o.text ?? ''),
    };
  });

  const pdfMarkedOptionIds = Array.isArray(q.pdfMarkedOptionIds)
    ? q.pdfMarkedOptionIds.map(String)
    : [];
  const hasPdfAnswer =
    typeof q.hasPdfAnswer === 'boolean'
      ? q.hasPdfAnswer && pdfMarkedOptionIds.length > 0
      : pdfMarkedOptionIds.length > 0;
  const aiVerifiedOptionIds = Array.isArray(q.aiVerifiedOptionIds)
    ? q.aiVerifiedOptionIds.map(String)
    : [];
  const officialCorrectOptionIds = Array.isArray(q.officialCorrectOptionIds)
    ? q.officialCorrectOptionIds.map(String)
    : aiVerifiedOptionIds;

  const questionType: 'closed' | 'open' =
    q.questionType === 'open' || options.length < 2 ? 'open' : 'closed';

  return {
    id: typeof q.id === 'string' && q.id ? q.id : `q-${index + 1}-${crypto.randomUUID()}`,
    number: typeof q.number === 'number' ? q.number : index + 1,
    questionType,
    questionText: q.questionText,
    options,
    isMultipleChoice: Boolean(q.isMultipleChoice),
    hasPdfAnswer,
    pdfMarkedOptionIds: hasPdfAnswer ? pdfMarkedOptionIds : [],
    aiVerifiedOptionIds,
    officialCorrectOptionIds,
    pdfOpenAnswer: typeof q.pdfOpenAnswer === 'string' ? q.pdfOpenAnswer : undefined,
    aiOpenAnswer: typeof q.aiOpenAnswer === 'string' ? q.aiOpenAnswer : undefined,
    isDisputed: hasPdfAnswer ? Boolean(q.isDisputed) : false,
    explanation: typeof q.explanation === 'string' ? q.explanation : '',
    diagramDataUrl: typeof q.diagramDataUrl === 'string' ? q.diagramDataUrl : undefined,
    sourcePage: typeof q.sourcePage === 'number' ? q.sourcePage : undefined,
  };
}

export function parseImportedQuizJson(jsonText: string): Quiz {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Wybrany plik nie jest poprawnym plikiem JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Nieprawidłowa struktura pliku testu.');
  }

  const data = parsed as Record<string, unknown>;
  if (!Array.isArray(data.questions) || data.questions.length === 0) {
    throw new Error('Plik JSON nie zawiera żadnych pytań.');
  }

  const questions = data.questions.map((q, idx) => normalizeQuestion(q, idx));

  return {
    id: typeof data.id === 'string' && data.id ? data.id : crypto.randomUUID(),
    title:
      typeof data.title === 'string' && data.title.trim()
        ? data.title.trim()
        : 'Zaimportowany test',
    createdAt:
      typeof data.createdAt === 'string' && !Number.isNaN(Date.parse(data.createdAt))
        ? data.createdAt
        : new Date().toISOString(),
    sourceFileName: typeof data.sourceFileName === 'string' ? data.sourceFileName : undefined,
    pageCount: typeof data.pageCount === 'number' ? data.pageCount : undefined,
    questions,
  };
}

export async function removeQuestionDiagram(
  quizId: string,
  questionId: string,
): Promise<Quiz | null> {
  const quiz = await get<Quiz>(quizId, quizStore);
  if (!quiz) return null;

  const updatedQuiz: Quiz = {
    ...quiz,
    questions: quiz.questions.map((q) =>
      q.id === questionId ? { ...q, diagramDataUrl: undefined } : q,
    ),
  };

  await set(quizId, updatedQuiz, quizStore);
  return updatedQuiz;
}

export async function removeQuestionFromQuiz(
  quizId: string,
  questionId: string,
): Promise<SavedQuiz | null> {
  const quiz = await get<Quiz>(quizId, quizStore);
  if (!quiz) return null;

  const updatedQuiz: SavedQuiz = {
    ...quiz,
    questions: quiz.questions.filter((q) => q.id !== questionId),
  };

  await set(quizId, updatedQuiz, quizStore);
  return updatedQuiz;
}

export async function createQuizFromQuestions(
  title: string,
  questions: QuizQuestion[],
  sourceQuiz?: SavedQuiz,
): Promise<SavedQuiz> {
  const trimmedTitle = title.trim();
  const fallbackTitle = sourceQuiz
    ? `${sourceQuiz.title} - błędne odpowiedzi`
    : 'Nowy test';

  const clonedQuestions: QuizQuestion[] = questions.map((q, index) => ({
    ...q,
    id: `q-${index + 1}-${crypto.randomUUID()}`,
    number: index + 1,
    options: q.options.map((opt) => ({ ...opt })),
    pdfMarkedOptionIds: [...q.pdfMarkedOptionIds],
    aiVerifiedOptionIds: [...q.aiVerifiedOptionIds],
    officialCorrectOptionIds: [...q.officialCorrectOptionIds],
  }));

  const newQuiz: SavedQuiz = {
    id: crypto.randomUUID(),
    title: trimmedTitle || fallbackTitle,
    createdAt: new Date().toISOString(),
    sourceFileName: sourceQuiz?.sourceFileName,
    pageCount: sourceQuiz?.pageCount,
    questions: clonedQuestions,
  };

  await set(newQuiz.id, newQuiz, quizStore);
  return newQuiz;
}

export function areOptionSetsEqual(a: string[], b: string[]): boolean {
  const setA = new Set(a.map((id) => id.trim().toLowerCase()).filter(Boolean));
  const setB = new Set(b.map((id) => id.trim().toLowerCase()).filter(Boolean));
  if (setA.size !== setB.size) return false;
  for (const item of setA) {
    if (!setB.has(item)) return false;
  }
  return true;
}
