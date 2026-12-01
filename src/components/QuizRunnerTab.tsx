import { useEffect, useState } from 'react';
import { get, set } from 'idb-keyval';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckSquare,
  FileText,
  Flag,
  ListChecks,
  X,
} from 'lucide-react';
import type { OpenAnswerAttempts, Quiz, UserAnswers } from '../types/quiz';
import { QuestionNavigator } from './QuestionNavigator';
import { SummaryView } from './SummaryView';

interface QuizRunnerTabProps {
  quizzes: Quiz[];
  activeQuiz: Quiz | null;
  onSelectQuiz: (quiz: Quiz) => void;
  onUpdateQuiz: (updatedQuiz: Quiz) => Promise<void>;
  onGoToGenerator: () => void;
}

function formatUnansweredNotice(count: number): string {
  if (count === 1) {
    return 'Pozostało 1 pytanie bez odpowiedzi.';
  }
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `Pozostały ${count} pytania bez odpowiedzi.`;
  }
  return `Pozostało ${count} pytań bez odpowiedzi.`;
}

export function QuizRunnerTab({
  quizzes,
  activeQuiz,
  onSelectQuiz,
  onUpdateQuiz,
  onGoToGenerator,
}: QuizRunnerTabProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [userAnswers, setUserAnswers] = useState<UserAnswers>({});
  const [openAnswers, setOpenAnswers] = useState<OpenAnswerAttempts>({});
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [isFinishModalOpen, setIsFinishModalOpen] = useState(false);

  const openAnswersStorageKey = activeQuiz ? `quiz-open-answers-${activeQuiz.id}` : null;

  useEffect(() => {
    if (!openAnswersStorageKey) return;
    let mounted = true;
    get<OpenAnswerAttempts>(openAnswersStorageKey).then((saved) => {
      if (mounted && saved) {
        setOpenAnswers(saved);
      }
    });
    return () => {
      mounted = false;
    };
  }, [openAnswersStorageKey]);

  useEffect(() => {
    if (!isFinishModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFinishModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFinishModalOpen]);

  const handleQuizChange = (quizId: string) => {
    const found = quizzes.find((q) => q.id === quizId);
    if (found) {
      onSelectQuiz(found);
      setCurrentIndex(0);
      setUserAnswers({});
      setOpenAnswers({});
      setIsSubmitted(false);
      setIsFinishModalOpen(false);
    }
  };

  const handleResetQuiz = () => {
    setCurrentIndex(0);
    setUserAnswers({});
    setOpenAnswers({});
    if (openAnswersStorageKey) {
      void set(openAnswersStorageKey, {});
    }
    setIsSubmitted(false);
    setIsFinishModalOpen(false);
  };

  const handleSelfGradeOpenQuestion = async (questionId: string, isCorrect: boolean) => {
    const next: OpenAnswerAttempts = {
      ...openAnswers,
      [questionId]: {
        ...openAnswers[questionId],
        openSelfGradedCorrect: isCorrect,
      },
    };
    setOpenAnswers(next);
    if (openAnswersStorageKey) {
      await set(openAnswersStorageKey, next);
    }
  };

  if (!activeQuiz) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
          <BookOpen className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-xl font-bold text-slate-900">Wybierz test do rozwiązania</h2>
        <p className="mt-1.5 text-sm text-slate-600">
          Wybierz jeden z zapisanych testów z listy poniżej lub wygeneruj nowy test z pliku PDF.
        </p>

        {quizzes.length > 0 ? (
          <div className="mt-6">
            <label htmlFor="quiz-selector" className="sr-only">
              Wybierz zapisany test
            </label>
            <select
              id="quiz-selector"
              defaultValue=""
              onChange={(e) => handleQuizChange(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
            >
              <option value="" disabled>
                -- Wybierz zapisany test --
              </option>
              {quizzes.map((quiz) => (
                <option key={quiz.id} value={quiz.id}>
                  {quiz.title} ({quiz.questions.length} pytań)
                </option>
              ))}
            </select>
          </div>
        ) : (
          <button
            type="button"
            onClick={onGoToGenerator}
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Przejdź do Generatora testów
          </button>
        )}
      </div>
    );
  }

  if (isSubmitted) {
    return (
      <SummaryView
        quiz={activeQuiz}
        userAnswers={userAnswers}
        openAnswers={openAnswers}
        onSelfGradeOpenQuestion={handleSelfGradeOpenQuestion}
        onUpdateQuiz={onUpdateQuiz}
        onRetryQuiz={handleResetQuiz}
        onGoToGenerator={onGoToGenerator}
      />
    );
  }

  const questions = activeQuiz.questions;
  const safeIndex = Math.min(currentIndex, Math.max(0, questions.length - 1));
  const currentQuestion = questions[safeIndex];

  if (!currentQuestion) {
    return null;
  }

  const isOpenQuestion =
    currentQuestion.questionType === 'open' || currentQuestion.options.length === 0;
  const selectedIds = userAnswers[currentQuestion.id] ?? [];
  const totalQuestions = questions.length;
  const progressPercent = Math.round(((safeIndex + 1) / totalQuestions) * 100);

  const navigatorAnswers: UserAnswers = { ...userAnswers };
  for (const q of questions) {
    if (q.questionType === 'open' || q.options.length === 0) {
      const text = openAnswers[q.id]?.openTextAnswer?.trim() ?? '';
      if (text.length > 0) {
        navigatorAnswers[q.id] = ['open-answered'];
      }
    }
  }

  const answeredCount = questions.filter(
    (q) => (navigatorAnswers[q.id]?.length ?? 0) > 0,
  ).length;
  const unansweredCount = totalQuestions - answeredCount;

  const handleOpenAnswerChange = (value: string) => {
    setOpenAnswers((prev) => {
      const next: OpenAnswerAttempts = {
        ...prev,
        [currentQuestion.id]: {
          ...prev[currentQuestion.id],
          openTextAnswer: value,
        },
      };
      if (openAnswersStorageKey) {
        void set(openAnswersStorageKey, next);
      }
      return next;
    });
  };

  const handleToggleOption = (optionId: string) => {
    setUserAnswers((prev) => {
      const current = prev[currentQuestion.id] ?? [];
      if (currentQuestion.isMultipleChoice) {
        const exists = current.includes(optionId);
        const next = exists
          ? current.filter((id) => id !== optionId)
          : [...current, optionId];
        return { ...prev, [currentQuestion.id]: next };
      }
      return { ...prev, [currentQuestion.id]: [optionId] };
    });
  };

  return (
    <div className="space-y-6">
      {/* Top Quiz Header & Progress Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-bold text-slate-900">{activeQuiz.title}</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Odpowiedziano na {answeredCount} z {totalQuestions} pytań
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {quizzes.length > 1 && (
              <select
                aria-label="Zmień aktywny test"
                value={activeQuiz.id}
                onChange={(e) => handleQuizChange(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
              >
                {quizzes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setIsFinishModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
            >
              <Flag className="h-4 w-4" />
              <span>Zakończ test</span>
            </button>
          </div>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
            <span>
              Pytanie {safeIndex + 1} z {totalQuestions}
            </span>
            <span>{progressPercent}%</span>
          </div>
          <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-indigo-600 transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Main Layout: Question Card + Navigator */}
      <div className="grid gap-6 lg:grid-cols-[1fr_280px] lg:items-start">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700">
              Pytanie {currentQuestion.number}
            </span>

            {isOpenQuestion ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
                <FileText className="h-3.5 w-3.5" />
                Pytanie otwarte
              </span>
            ) : currentQuestion.isMultipleChoice ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold text-violet-800">
                <CheckSquare className="h-3.5 w-3.5" />
                Wielokrotny wybór
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 text-xs font-medium text-sky-700">
                <ListChecks className="h-3.5 w-3.5" />
                Jednokrotny wybór
              </span>
            )}
          </div>

          {currentQuestion.diagramDataUrl && (
            <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-3">
              <img
                src={currentQuestion.diagramDataUrl}
                alt={`Ilustracja do pytania ${currentQuestion.number}`}
                className="mx-auto max-h-96 rounded-lg object-contain"
              />
            </div>
          )}

          <p className="mt-5 whitespace-pre-wrap text-base font-medium leading-relaxed text-slate-900">
            {currentQuestion.questionText}
          </p>

          {isOpenQuestion ? (
            <div className="mt-6">
              <label
                htmlFor={`open-answer-${currentQuestion.id}`}
                className="block text-sm font-medium text-slate-700"
              >
                Twoja odpowiedź
              </label>
              <textarea
                id={`open-answer-${currentQuestion.id}`}
                rows={5}
                value={openAnswers[currentQuestion.id]?.openTextAnswer ?? ''}
                onChange={(e) => handleOpenAnswerChange(e.target.value)}
                placeholder="Wpisz swoją odpowiedź..."
                className="mt-2 w-full rounded-xl border border-slate-300 bg-white p-3.5 text-sm leading-relaxed text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
              />
            </div>
          ) : (
            <div className="mt-6 space-y-2.5">
              {currentQuestion.options.map((option) => {
                const isSelected = selectedIds.includes(option.id);
                const isMulti = currentQuestion.isMultipleChoice;

                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => handleToggleOption(option.id)}
                    className={`flex w-full items-start gap-3.5 rounded-xl border p-3.5 text-left transition-all ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {/* Visual Radio or Checkbox indicator */}
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border transition-colors ${
                        isMulti ? 'rounded-md' : 'rounded-full'
                      } ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {isSelected &&
                        (isMulti ? (
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                        ) : (
                          <span className="h-2 w-2 rounded-full bg-white" />
                        ))}
                    </span>

                    <span className="flex-1 text-sm leading-relaxed text-slate-800">
                      <span className="mr-2 font-bold uppercase text-slate-500">
                        {option.id})
                      </span>
                      {option.text}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Navigation Controls */}
          <div className="mt-8 flex items-center justify-between gap-3 border-t border-slate-100 pt-5">
            <button
              type="button"
              onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
              disabled={safeIndex === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Poprzednie pytanie</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setCurrentIndex((prev) => Math.min(totalQuestions - 1, prev + 1))
              }
              disabled={safeIndex === totalQuestions - 1}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span>Następne pytanie</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <QuestionNavigator
          questions={questions}
          currentIndex={safeIndex}
          userAnswers={navigatorAnswers}
          onJumpToQuestion={(idx) => setCurrentIndex(idx)}
        />
      </div>

      {isFinishModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="finish-quiz-modal-title"
          onClick={() => setIsFinishModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    unansweredCount > 0
                      ? 'bg-amber-50 text-amber-600'
                      : 'bg-emerald-50 text-emerald-600'
                  }`}
                >
                  {unansweredCount > 0 ? (
                    <AlertTriangle className="h-5 w-5" />
                  ) : (
                    <Flag className="h-5 w-5" />
                  )}
                </div>
                <h3
                  id="finish-quiz-modal-title"
                  className="text-lg font-semibold text-slate-900"
                >
                  Czy na pewno chcesz zakończyć test?
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setIsFinishModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Zamknij okno"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-2 text-sm leading-relaxed text-slate-600">
              {unansweredCount > 0 ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 font-medium text-amber-900">
                  {formatUnansweredNotice(unansweredCount)}
                </p>
              ) : (
                <p>
                  Odpowiedziano na wszystkie pytania ({answeredCount} z {totalQuestions}).
                </p>
              )}
              <p>Po zakończeniu testu zobaczysz wyniki oraz szczegółowe podsumowanie.</p>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsFinishModalOpen(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Anuluj
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsFinishModalOpen(false);
                  setIsSubmitted(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
              >
                <Flag className="h-4 w-4" />
                <span>Tak, zakończ</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
