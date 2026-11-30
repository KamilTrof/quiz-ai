export interface QuizOption {
  id: string;
  text: string;
}

export type BoundingBox = [number, number, number, number]; // [ymin, xmin, ymax, xmax] on 0-1000 scale

export interface QuizQuestion {
  id: string;
  number: number;
  questionType?: 'closed' | 'open';
  questionText: string;
  options: QuizOption[];
  isMultipleChoice: boolean;
  hasPdfAnswer: boolean;
  pdfMarkedOptionIds: string[];
  aiVerifiedOptionIds: string[];
  officialCorrectOptionIds: string[];
  pdfOpenAnswer?: string;
  aiOpenAnswer?: string;
  isDisputed: boolean;
  explanation: string;
  diagramDataUrl?: string;
  sourcePage?: number;
}

export interface Quiz {
  id: string;
  title: string;
  createdAt: string;
  sourceFileName?: string;
  pageCount?: number;
  questions: QuizQuestion[];
}

export type UserAnswers = Record<string, string[]>;

export interface OpenAnswerAttempt {
  openTextAnswer?: string;
  openSelfGradedCorrect?: boolean;
}

export type OpenAnswerAttempts = Record<string, OpenAnswerAttempt>;

export interface UserQuestionAttempt extends OpenAnswerAttempt {
  selectedOptionIds: string[];
}

export type UserQuestionAttempts = Record<string, UserQuestionAttempt>;

export type ActiveTab = 'generator' | 'runner';

export type SummaryFilter = 'all' | 'incorrect' | 'disputed';

export type QuestionEvaluationStatus = 'CORRECT' | 'INCORRECT' | 'DISPUTED';

export interface GenerationProgress {
  phase: 'rendering' | 'analyzing' | 'saving';
  message: string;
  current: number;
  total: number;
}
