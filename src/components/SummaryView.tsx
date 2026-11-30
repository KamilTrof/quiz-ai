import { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  FileCheck,
  ImageOff,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import type {
  OpenAnswerAttempt,
  OpenAnswerAttempts,
  QuestionEvaluationStatus,
  Quiz,
  QuizQuestion,
  SummaryFilter,
  UserAnswers,
} from '../types/quiz';
import { areOptionSetsEqual, removeQuestionDiagram } from '../utils/storage';

interface SummaryViewProps {
  quiz: Quiz;
  userAnswers: UserAnswers;
  openAnswers?: OpenAnswerAttempts;
  onSelfGradeOpenQuestion?: (questionId: string, isCorrect: boolean) => Promise<void> | void;
  onUpdateQuiz: (updatedQuiz: Quiz) => Promise<void>;
  onRetryQuiz: () => void;
  onGoToGenerator: () => void;
}

function evaluateQuestion(
  question: QuizQuestion,
  userPick: string[],
  openAttempt?: OpenAnswerAttempt,
): QuestionEvaluationStatus {
  const isOpenQuestion = question.questionType === 'open' || question.options.length === 0;
  if (isOpenQuestion) {
    return openAttempt?.openSelfGradedCorrect === true ? 'CORRECT' : 'INCORRECT';
  }

  const hasPdfAnswer = question.hasPdfAnswer ?? question.pdfMarkedOptionIds.length > 0;
  if (hasPdfAnswer && question.isDisputed) {
    return 'DISPUTED';
  }
  const gradingKey =
    hasPdfAnswer && question.officialCorrectOptionIds.length > 0
      ? question.officialCorrectOptionIds
      : question.aiVerifiedOptionIds;

  return areOptionSetsEqual(userPick, gradingKey) ? 'CORRECT' : 'INCORRECT';
}

function formatOptionList(question: QuizQuestion, optionIds: string[]): string {
  if (!optionIds || optionIds.length === 0) {
    return 'Brak odpowiedzi';
  }
  const map = new Map(question.options.map((o) => [o.id.toLowerCase(), o.text]));
  return optionIds
    .map((id) => {
      const normalized = id.toLowerCase();
      const text = map.get(normalized);
      return text ? `${normalized.toUpperCase()}) ${text}` : normalized.toUpperCase();
    })
    .join('; ');
}

export function SummaryView({
  quiz,
  userAnswers,
  openAnswers = {},
  onSelfGradeOpenQuestion,
  onUpdateQuiz,
  onRetryQuiz,
  onGoToGenerator,
}: SummaryViewProps) {
  const [activeFilter, setActiveFilter] = useState<SummaryFilter>('all');
  const [expandedExplanations, setExpandedExplanations] = useState<Record<string, boolean>>({});
  const [manualEditQuestionId, setManualEditQuestionId] = useState<string | null>(null);
  const [manualSelection, setManualSelection] = useState<string[]>([]);
  const [savingQuestionId, setSavingQuestionId] = useState<string | null>(null);
  const [removingDiagramId, setRemovingDiagramId] = useState<string | null>(null);

  const handleRemoveDiagram = async (questionId: string) => {
    setRemovingDiagramId(questionId);
    try {
      const updated = await removeQuestionDiagram(quiz.id, questionId);
      if (updated) {
        await onUpdateQuiz(updated);
      }
    } finally {
      setRemovingDiagramId(null);
    }
  };

  const evaluatedItems = quiz.questions.map((question) => {
    const userPick = userAnswers[question.id] ?? [];
    const openAttempt = openAnswers[question.id];
    const status = evaluateQuestion(question, userPick, openAttempt);
    return { question, userPick, openAttempt, status };
  });

  const correctCount = evaluatedItems.filter((item) => item.status === 'CORRECT').length;
  const incorrectCount = evaluatedItems.filter((item) => item.status === 'INCORRECT').length;
  const disputedCount = evaluatedItems.filter((item) => item.status === 'DISPUTED').length;
  const totalCount = quiz.questions.length;
  const scorePercent = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;

  const filteredItems = evaluatedItems.filter((item) => {
    if (activeFilter === 'incorrect') return item.status === 'INCORRECT';
    if (activeFilter === 'disputed') return item.status === 'DISPUTED';
    return true;
  });

  const toggleExplanation = (questionId: string) => {
    setExpandedExplanations((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
  };

  const handleOverrideKey = async (questionId: string, chosenOptionIds: string[]) => {
    setSavingQuestionId(questionId);
    try {
      const updatedQuestions = quiz.questions.map((q) => {
        if (q.id !== questionId) return q;
        return {
          ...q,
          officialCorrectOptionIds: chosenOptionIds,
          isMultipleChoice: q.isMultipleChoice || chosenOptionIds.length > 1,
          isDisputed: false,
        };
      });

      await onUpdateQuiz({
        ...quiz,
        questions: updatedQuestions,
      });
      setManualEditQuestionId(null);
      setManualSelection([]);
    } finally {
      setSavingQuestionId(null);
    }
  };

  const startManualEdit = (question: QuizQuestion) => {
    setManualEditQuestionId(question.id);
    setManualSelection(
      question.officialCorrectOptionIds.length > 0
        ? [...question.officialCorrectOptionIds]
        : [...question.aiVerifiedOptionIds],
    );
  };

  const toggleManualOption = (optionId: string) => {
    setManualSelection((prev) =>
      prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId],
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Score Header */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-wider text-indigo-600 uppercase">
              Podsumowanie testu
            </p>
            <h2 className="mt-1 text-2xl font-bold text-slate-900">{quiz.title}</h2>
            <p className="mt-2 text-lg font-bold text-slate-800">
              Wynik: {correctCount} / {totalCount} ({scorePercent}%)
            </p>
            {disputedCount > 0 && (
              <p className="mt-1 text-xs font-medium text-amber-700">
                Uwaga: {disputedCount} pytań ma rozbieżność między kluczem PDF a AI — rozstrzygnij je
                poniżej, aby zapisać ostateczny klucz.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onRetryQuiz}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Rozwiąż ponownie</span>
            </button>
            <button
              type="button"
              onClick={onGoToGenerator}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Wróć do bazy testów
            </button>
          </div>
        </div>

        {/* Summary Stats Pills + Filter Tabs */}
        <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => setActiveFilter('all')}
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              activeFilter === 'all'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Wszystkie ({totalCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveFilter('incorrect')}
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              activeFilter === 'incorrect'
                ? 'bg-rose-600 text-white'
                : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
            }`}
          >
            Błędne ({incorrectCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveFilter('disputed')}
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              activeFilter === 'disputed'
                ? 'bg-amber-500 text-white'
                : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
            }`}
          >
            Sporne z PDF ({disputedCount})
          </button>
        </div>
      </section>

      {/* Sequential 3-Color Question Cards */}
      {filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-600">
          Brak pytań w wybranym filtrze.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredItems.map(({ question, userPick, openAttempt, status }) => {
            const isExpanded = Boolean(expandedExplanations[question.id]);
            const isEditingManual = manualEditQuestionId === question.id;
            const isSaving = savingQuestionId === question.id;
            const isOpenQuestion =
              question.questionType === 'open' || question.options.length === 0;
            const hasPdfAnswer =
              question.hasPdfAnswer ?? question.pdfMarkedOptionIds.length > 0;

            const cardStyles =
              status === 'CORRECT'
                ? 'border-emerald-300 bg-emerald-50/40'
                : status === 'INCORRECT'
                  ? 'border-rose-300 bg-rose-50/40'
                  : 'border-amber-300 bg-amber-50/50';

            return (
              <article
                key={question.id}
                className={`rounded-2xl border-2 p-6 shadow-2xs ${cardStyles}`}
              >
                {/* Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="rounded-lg bg-white/90 px-2.5 py-1 text-xs font-bold text-slate-800 shadow-2xs">
                      Pytanie {question.number}
                    </span>
                    {isOpenQuestion ? (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                        Pytanie otwarte
                      </span>
                    ) : (
                      <>
                        {question.isMultipleChoice && (
                          <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                            Wielokrotny wybór
                          </span>
                        )}
                        {!hasPdfAnswer && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white/80 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                            <Bot className="h-3 w-3 text-indigo-500" />
                            Brak zaznaczonej odpowiedzi w PDF (klucz AI)
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  {status === 'CORRECT' && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      Poprawna odpowiedź
                    </span>
                  )}
                  {status === 'INCORRECT' && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-100 px-3 py-1 text-xs font-bold text-rose-800">
                      <XCircle className="h-4 w-4 text-rose-600" />
                      Błędna odpowiedź
                    </span>
                  )}
                  {status === 'DISPUTED' && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-200/80 px-3 py-1 text-xs font-bold text-amber-900">
                      <AlertTriangle className="h-4 w-4 text-amber-700" />
                      Sporne z PDF (Wymaga weryfikacji)
                    </span>
                  )}
                </div>

                {/* Diagram if present */}
                {question.diagramDataUrl && (
                  <div className="relative mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white p-3">
                    <img
                      src={question.diagramDataUrl}
                      alt={`Ilustracja do pytania ${question.number}`}
                      className="mx-auto max-h-72 rounded-lg object-contain"
                    />
                    <button
                      type="button"
                      disabled={removingDiagramId === question.id}
                      onClick={() => handleRemoveDiagram(question.id)}
                      title="Usuń obrazek z pytania"
                      className="absolute top-2 right-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1.5 text-xs font-semibold text-slate-600 shadow-sm backdrop-blur-sm hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                    >
                      <ImageOff className="h-3.5 w-3.5" />
                      <span>Usuń obrazek z pytania</span>
                    </button>
                  </div>
                )}

                {/* Question Text */}
                <p className="mt-4 whitespace-pre-wrap text-base font-semibold leading-relaxed text-slate-900">
                  {question.questionText}
                </p>

                {/* OPEN-ENDED QUESTION BODY */}
                {isOpenQuestion && (
                  <div className="mt-4 space-y-3">
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-sm">
                      <p className="text-xs font-bold text-slate-600 uppercase">Twoja odpowiedź</p>
                      <p className="mt-1 whitespace-pre-wrap text-slate-800">
                        {openAttempt?.openTextAnswer?.trim() || 'Brak odpowiedzi'}
                      </p>
                    </div>

                    {question.pdfOpenAnswer && question.pdfOpenAnswer.trim().length > 0 && (
                      <div className="rounded-xl border border-amber-300 bg-white p-3.5 text-sm">
                        <p className="text-xs font-bold text-amber-800 uppercase">
                          Odpowiedź z giełdy (PDF)
                        </p>
                        <p className="mt-1 whitespace-pre-wrap text-slate-800">
                          {question.pdfOpenAnswer}
                        </p>
                      </div>
                    )}

                    <div className="rounded-xl border border-indigo-200 bg-white p-3.5 text-sm">
                      <p className="text-xs font-bold text-indigo-700 uppercase">
                        Odpowiedź wzorcowa AI
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-slate-800">
                        {question.aiOpenAnswer || 'Brak odpowiedzi wzorcowej AI.'}
                      </p>
                    </div>

                    {question.explanation && (
                      <div className="rounded-xl border border-slate-200 bg-white/90 p-3.5 text-sm leading-relaxed text-slate-700">
                        <p className="mb-1 text-xs font-bold text-slate-500 uppercase">
                          Wyjaśnienie
                        </p>
                        {question.explanation}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onSelfGradeOpenQuestion?.(question.id, true)}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                          openAttempt?.openSelfGradedCorrect === true
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50'
                        }`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Zalicz jako poprawną</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelfGradeOpenQuestion?.(question.id, false)}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                          openAttempt?.openSelfGradedCorrect === false
                            ? 'bg-rose-600 text-white shadow-2xs'
                            : 'border border-rose-300 bg-white text-rose-800 hover:bg-rose-50'
                        }`}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Niepoprawna</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* GREEN: CORRECT (CLOSED) */}
                {!isOpenQuestion && status === 'CORRECT' && (
                  <div className="mt-4 space-y-3">
                    <div className="rounded-xl border border-emerald-200 bg-white p-3.5 text-sm">
                      <span className="font-semibold text-emerald-800">Twoja odpowiedź: </span>
                      <span className="text-slate-800">
                        {formatOptionList(question, userPick)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleExplanation(question.id)}
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800 hover:text-emerald-900"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="h-4 w-4" />
                          <span>Ukryj wyjaśnienie</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-4 w-4" />
                          <span>Pokaż wyjaśnienie</span>
                        </>
                      )}
                    </button>

                    {isExpanded && (
                      <div className="rounded-xl border border-emerald-200 bg-white/90 p-4 text-sm leading-relaxed text-slate-700">
                        {question.explanation}
                      </div>
                    )}
                  </div>
                )}

                {/* RED: INCORRECT (CLOSED) */}
                {!isOpenQuestion && status === 'INCORRECT' && (
                  <div className="mt-4 space-y-3">
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div className="rounded-xl border border-rose-200 bg-white p-3.5 text-sm">
                        <p className="text-xs font-bold text-rose-700 uppercase">Twoja odpowiedź</p>
                        <p className="mt-1 text-slate-800">
                          {formatOptionList(question, userPick)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-emerald-200 bg-white p-3.5 text-sm">
                        <p className="text-xs font-bold text-emerald-700 uppercase">
                          Poprawna odpowiedź
                        </p>
                        <p className="mt-1 text-slate-800">
                          {formatOptionList(
                            question,
                            hasPdfAnswer && question.officialCorrectOptionIds.length > 0
                              ? question.officialCorrectOptionIds
                              : question.aiVerifiedOptionIds,
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-rose-200 bg-white p-4 text-sm leading-relaxed text-slate-800">
                      <p className="mb-1 text-xs font-bold text-slate-500 uppercase">
                        Wyjaśnienie AI
                      </p>
                      {question.explanation}
                    </div>
                  </div>
                )}

                {/* YELLOW: DISPUTED (CLOSED) */}
                {!isOpenQuestion && status === 'DISPUTED' && (
                  <div className="mt-4 space-y-4">
                    <div className="grid gap-2.5 md:grid-cols-3">
                      <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-sm">
                        <p className="text-xs font-bold text-slate-600 uppercase">
                          Twoja odpowiedź
                        </p>
                        <p className="mt-1 text-slate-800">
                          {formatOptionList(question, userPick)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-amber-300 bg-white p-3.5 text-sm">
                        <p className="text-xs font-bold text-amber-800 uppercase">
                          Zaznaczone w PDF
                        </p>
                        <p className="mt-1 text-slate-800">
                          {formatOptionList(question, question.pdfMarkedOptionIds)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-indigo-200 bg-white p-3.5 text-sm">
                        <p className="text-xs font-bold text-indigo-700 uppercase">Zdaniem AI</p>
                        <p className="mt-1 text-slate-800">
                          {formatOptionList(question, question.aiVerifiedOptionIds)}
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-amber-200 bg-white p-4 text-sm leading-relaxed text-slate-800">
                      <p className="mb-1 text-xs font-bold text-amber-800 uppercase">
                        Wyjaśnienie rozbieżności (AI)
                      </p>
                      {question.explanation}
                    </div>

                    {/* Permanent Key Override Controls */}
                    {isEditingManual ? (
                      <div className="rounded-xl border border-amber-300 bg-white p-4">
                        <p className="text-sm font-semibold text-slate-900">
                          Wybierz ręcznie poprawne odpowiedzi dla tego pytania:
                        </p>
                        <div className="mt-3 space-y-2">
                          {question.options.map((opt) => {
                            const checked = manualSelection.includes(opt.id);
                            return (
                              <label
                                key={opt.id}
                                className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 p-2.5 text-sm hover:bg-slate-50"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleManualOption(opt.id)}
                                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                />
                                <span>
                                  <strong className="uppercase">{opt.id})</strong> {opt.text}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                        <div className="mt-4 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={manualSelection.length === 0 || isSaving}
                            onClick={() => handleOverrideKey(question.id, manualSelection)}
                            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            Zapisz klucz
                          </button>
                          <button
                            type="button"
                            onClick={() => setManualEditQuestionId(null)}
                            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Anuluj
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isSaving || question.aiVerifiedOptionIds.length === 0}
                          onClick={() =>
                            handleOverrideKey(question.id, question.aiVerifiedOptionIds)
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-indigo-700 disabled:opacity-50"
                        >
                          <Bot className="h-3.5 w-3.5" />
                          <span>Zatwierdź wersję AI jako poprawną</span>
                        </button>

                        <button
                          type="button"
                          disabled={isSaving || question.pdfMarkedOptionIds.length === 0}
                          onClick={() =>
                            handleOverrideKey(question.id, question.pdfMarkedOptionIds)
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 disabled:opacity-50"
                        >
                          <FileCheck className="h-3.5 w-3.5" />
                          <span>Zatwierdź wersję z PDF jako poprawną</span>
                        </button>

                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => startManualEdit(question)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Edytuj klucz ręcznie</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
