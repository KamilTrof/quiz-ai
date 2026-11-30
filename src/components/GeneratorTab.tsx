import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Download,
  FileText,
  FileUp,
  HelpCircle,
  KeyRound,
  Loader2,
  Play,
  RotateCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  extractQuestionsFromPdfPages,
  GEMINI_MODEL_OPTIONS,
} from '../services/geminiService';
import { renderPdfPages, type RenderedPdfPage } from '../services/pdfService';
import type { GenerationProgress, Quiz, QuizQuestion } from '../types/quiz';
import {
  exportQuizToJson,
  getSelectedModel,
  parseImportedQuizJson,
  saveSelectedModel,
} from '../utils/storage';

interface GeneratorTabProps {
  apiKey: string | null;
  quizzes: Quiz[];
  onOpenApiKeyModal: () => void;
  onQuizCreated: (quiz: Quiz) => Promise<void>;
  onSelectQuizToSolve: (quiz: Quiz) => void;
  onDeleteQuiz: (quizId: string) => Promise<void>;
}

function formatQuestionCount(count: number): string {
  if (count === 1) return '1 pytanie';
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} pytania`;
  }
  return `${count} pytań`;
}

function formatPolishDate(isoDate: string): string {
  try {
    return new Intl.DateTimeFormat('pl-PL', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(isoDate));
  } catch {
    return isoDate;
  }
}

export function GeneratorTab({
  apiKey,
  quizzes,
  onOpenApiKeyModal,
  onQuizCreated,
  onSelectQuizToSolve,
  onDeleteQuiz,
}: GeneratorTabProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [quizTitle, setQuizTitle] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState<GenerationProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [cachedRenderedPages, setCachedRenderedPages] = useState<RenderedPdfPage[] | null>(null);
  const [lastCompletedPageIndex, setLastCompletedPageIndex] = useState<number | null>(null);
  const [accumulatedQuestions, setAccumulatedQuestions] = useState<QuizQuestion[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(() => getSelectedModel());

  const pdfInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const resetCheckpoint = () => {
    setCachedRenderedPages(null);
    setLastCompletedPageIndex(null);
    setAccumulatedQuestions([]);
  };

  const handleFileSelected = (file: File | undefined) => {
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setErrorMessage('Wybierz poprawny plik PDF.');
      return;
    }
    setSelectedFile(file);
    setQuizTitle(file.name.replace(/\.pdf$/i, ''));
    setErrorMessage(null);
    setSuccessMessage(null);
    resetCheckpoint();
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    handleFileSelected(file);
  };

  const saveExtractedQuiz = async (
    questionsToSave: QuizQuestion[],
    pageCount: number,
    isPartial: boolean = false,
  ) => {
    setProgress({
      phase: 'saving',
      message: 'Zapisywanie testu w pamięci przeglądarki...',
      current: 1,
      total: 1,
    });

    const newQuiz: Quiz = {
      id: crypto.randomUUID(),
      title:
        quizTitle.trim() ||
        selectedFile?.name.replace(/\.pdf$/i, '') ||
        'Nowy test',
      createdAt: new Date().toISOString(),
      sourceFileName: selectedFile?.name,
      pageCount,
      questions: questionsToSave,
    };

    await onQuizCreated(newQuiz);
    resetCheckpoint();
    setSelectedFile(null);
    setQuizTitle('');
    setErrorMessage(null);
    if (pdfInputRef.current) {
      pdfInputRef.current.value = '';
    }
    setSuccessMessage(
      isPartial
        ? `Zapisano częściowy test „${newQuiz.title}” (${formatQuestionCount(questionsToSave.length)}).`
        : `Wygenerowano test „${newQuiz.title}” (${formatQuestionCount(questionsToSave.length)}).`,
    );
  };

  const runExtraction = async (
    pages: RenderedPdfPage[],
    startPageIndex: number,
    initialQuestions: QuizQuestion[],
  ) => {
    if (!apiKey) {
      onOpenApiKeyModal();
      return;
    }

    setIsGenerating(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const questions = await extractQuestionsFromPdfPages(
        apiKey,
        pages,
        (message, currentBatch, totalBatches) => {
          setProgress({
            phase: 'analyzing',
            message,
            current: currentBatch,
            total: totalBatches,
          });
        },
        startPageIndex,
        initialQuestions,
        (completedPageIndex, updatedQuestions) => {
          setLastCompletedPageIndex(completedPageIndex);
          setAccumulatedQuestions(updatedQuestions);
        },
        selectedModel,
      );

      if (questions.length === 0) {
        throw new Error(
          'Nie udało się rozpoznać żadnych pytań testowych w przesłanym pliku PDF.',
        );
      }

      await saveExtractedQuiz(questions, pages.length, false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Wystąpił nieoczekiwany błąd podczas analizy PDF.',
      );
    } finally {
      setIsGenerating(false);
      setProgress(null);
    }
  };

  const handleGenerate = async () => {
    if (!apiKey) {
      onOpenApiKeyModal();
      return;
    }
    if (!selectedFile) {
      setErrorMessage('Najpierw wybierz plik PDF z testem.');
      return;
    }

    setIsGenerating(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    resetCheckpoint();

    try {
      setProgress({
        phase: 'rendering',
        message: 'Wczytywanie dokumentu PDF...',
        current: 0,
        total: 1,
      });

      const renderedPages = await renderPdfPages(selectedFile, (rendered, total) => {
        setProgress({
          phase: 'rendering',
          message: `Renderowanie stron PDF (${rendered} z ${total})...`,
          current: rendered,
          total,
        });
      });

      if (renderedPages.length === 0) {
        throw new Error('Wybrany plik PDF nie zawiera żadnych stron.');
      }

      setCachedRenderedPages(renderedPages);
      setLastCompletedPageIndex(-1);
      setAccumulatedQuestions([]);

      await runExtraction(renderedPages, 0, []);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Wystąpił nieoczekiwany błąd podczas analizy PDF.',
      );
    } finally {
      setIsGenerating(false);
      setProgress(null);
    }
  };

  const handleResumeFromCheckpoint = async () => {
    if (!cachedRenderedPages) return;
    const resumeIndex = (lastCompletedPageIndex ?? -1) + 1;
    await runExtraction(cachedRenderedPages, resumeIndex, accumulatedQuestions);
  };

  const handleSavePartialQuiz = async () => {
    if (accumulatedQuestions.length === 0) return;
    setIsGenerating(true);
    try {
      await saveExtractedQuiz(
        accumulatedQuestions,
        cachedRenderedPages?.length ?? (lastCompletedPageIndex ?? 0) + 1,
        true,
      );
    } finally {
      setIsGenerating(false);
      setProgress(null);
    }
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const text = await file.text();
      const importedQuiz = parseImportedQuizJson(text);
      // Avoid overwriting an existing quiz if the same ID already exists
      const duplicate = quizzes.some((q) => q.id === importedQuiz.id);
      const quizToSave: Quiz = duplicate
        ? { ...importedQuiz, id: crypto.randomUUID() }
        : importedQuiz;

      await onQuizCreated(quizToSave);
      setSuccessMessage(
        `Zaimportowano test „${quizToSave.title}” (${formatQuestionCount(quizToSave.questions.length)}).`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Nie udało się zaimportować pliku JSON.',
      );
    } finally {
      if (jsonInputRef.current) {
        jsonInputRef.current.value = '';
      }
    }
  };

  const progressPercent =
    progress && progress.total > 0
      ? Math.round((progress.current / progress.total) * 100)
      : 0;

  return (
    <div className="space-y-8">
      {/* PDF Generator Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Wygeneruj test z pliku PDF</h2>
            <p className="mt-1 text-sm text-slate-600">
              Prześlij arkusz egzaminacyjny lub test PDF.
            </p>
          </div>
          {!apiKey && (
            <button
              type="button"
              onClick={onOpenApiKeyModal}
              className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100"
            >
              <KeyRound className="h-4 w-4 text-amber-600" />
              <span>Dodaj klucz API, aby rozpocząć</span>
            </button>
          )}
        </div>

        {/* Model Selector (kept active when paused on error so Resume uses the new model) */}
        <div className="mt-5">
          <label
            htmlFor="gemini-model-select"
            className="block text-sm font-medium text-slate-700"
          >
            Model Gemini do analizy PDF
          </label>
          <select
            id="gemini-model-select"
            value={selectedModel}
            disabled={isGenerating}
            onChange={(e) => {
              const nextModel = e.target.value;
              setSelectedModel(nextModel);
              saveSelectedModel(nextModel);
            }}
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 sm:max-w-md"
          >
            {GEMINI_MODEL_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label} — {option.id}
              </option>
            ))}
          </select>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!isGenerating) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => !isGenerating && pdfInputRef.current?.click()}
          className={`mt-5 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
            isDragging
              ? 'border-indigo-500 bg-indigo-50/70'
              : selectedFile
                ? 'border-emerald-300 bg-emerald-50/40'
                : 'border-slate-300 bg-slate-50/70 hover:border-indigo-400 hover:bg-slate-50'
          } ${isGenerating ? 'pointer-events-none opacity-60' : ''}`}
        >
          <input
            ref={pdfInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => handleFileSelected(e.target.files?.[0])}
            disabled={isGenerating}
          />
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-indigo-600 shadow-xs">
            {selectedFile ? <FileText className="h-6 w-6 text-emerald-600" /> : <Upload className="h-6 w-6" />}
          </div>
          {selectedFile ? (
            <>
              <p className="mt-3 text-sm font-semibold text-slate-900">{selectedFile.name}</p>
              <p className="mt-1 text-xs text-slate-500">
                {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB — kliknij, aby zmienić plik
              </p>
            </>
          ) : (
            <>
              <p className="mt-3 text-sm font-semibold text-slate-800">
                Przeciągnij plik PDF tutaj lub kliknij, aby wybrać z dysku
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Obsługuje pytania jednokrotnego i wielokrotnego wyboru oraz ilustracje/diagramy
              </p>
            </>
          )}
        </div>

        {selectedFile && (
          <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label htmlFor="quiz-title-input" className="block text-sm font-medium text-slate-700">
                Nazwa testu
              </label>
              <input
                id="quiz-title-input"
                type="text"
                value={quizTitle}
                onChange={(e) => setQuizTitle(e.target.value)}
                disabled={isGenerating}
                placeholder="Np. Kolokwium z sieci komputerowych"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none disabled:bg-slate-100"
              />
            </div>
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isGenerating}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Przetwarzanie...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Generuj test z PDF</span>
                </>
              )}
            </button>
          </div>
        )}

        {isGenerating && progress && (
          <div className="mt-5 rounded-xl border border-indigo-100 bg-indigo-50/70 p-4">
            <div className="flex items-center justify-between text-sm font-medium text-indigo-900">
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                {progress.message}
              </span>
              <span>{progressPercent}%</span>
            </div>
            <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-indigo-200/70">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        {errorMessage && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div className="flex-1">
                <p>{errorMessage}</p>
                {cachedRenderedPages && !isGenerating && (
                  <div className="mt-3 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleResumeFromCheckpoint}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-indigo-700"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>Wznów od strony {(lastCompletedPageIndex ?? -1) + 2}</span>
                    </button>

                    {accumulatedQuestions.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSavePartialQuiz}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>
                          Zapisz dotychczasowe pytania ({accumulatedQuestions.length})
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {successMessage && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">
            {successMessage}
          </div>
        )}
      </section>

      {/* Saved Quizzes Library */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Zapisane testy</h2>
            <p className="mt-1 text-sm text-slate-500">
              Testy są zapisywane lokalnie w bazie przeglądarki (IndexedDB) wraz z wyciętymi
              diagramami.
            </p>
          </div>

          <div>
            <input
              ref={jsonInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleImportJson}
            />
            <button
              type="button"
              onClick={() => jsonInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-2xs hover:bg-slate-50"
            >
              <FileUp className="h-4 w-4 text-indigo-600" />
              <span>Importuj test (.json)</span>
            </button>
          </div>
        </div>

        {quizzes.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 py-12 text-center">
            <HelpCircle className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-700">
              Nie masz jeszcze żadnych zapisanych testów
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Prześlij plik PDF powyżej lub zaimportuj wcześniej wyeksportowany plik JSON.
            </p>
          </div>
        ) : (
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            {quizzes.map((quiz) => {
              const disputedCount = quiz.questions.filter((q) => q.isDisputed).length;
              const isConfirmingDelete = confirmDeleteId === quiz.id;

              return (
                <div
                  key={quiz.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/40 p-5 transition-shadow hover:shadow-sm"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-base font-semibold text-slate-900 line-clamp-2">
                        {quiz.title}
                      </h3>
                      {disputedCount > 0 && (
                        <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                          {disputedCount} sporne
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        {formatQuestionCount(quiz.questions.length)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" />
                        {formatPolishDate(quiz.createdAt)}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3.5">
                    <button
                      type="button"
                      onClick={() => onSelectQuizToSolve(quiz)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                    >
                      <Play className="h-4 w-4" />
                      <span>Rozwiąż</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => exportQuizToJson(quiz)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      title="Eksportuj test do pliku JSON"
                    >
                      <Download className="h-4 w-4" />
                      <span>Eksportuj JSON</span>
                    </button>

                    {isConfirmingDelete ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteQuiz(quiz.id);
                            setConfirmDeleteId(null);
                          }}
                          className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                        >
                          Potwierdź
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Anuluj
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(quiz.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white px-3 py-2 text-sm font-medium text-rose-600 hover:bg-rose-50"
                        title="Usuń test"
                      >
                        <Trash2 className="h-4 w-4" />
                        <span>Usuń</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
