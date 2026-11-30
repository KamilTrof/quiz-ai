import { useEffect, useState } from 'react';
import { ApiKeyModal } from './components/ApiKeyModal';
import { GeneratorTab } from './components/GeneratorTab';
import { Navbar } from './components/Navbar';
import { QuizRunnerTab } from './components/QuizRunnerTab';
import type { ActiveTab, Quiz } from './types/quiz';
import {
  clearApiKey,
  deleteQuiz,
  getAllQuizzes,
  getApiKey,
  saveApiKey,
  saveQuiz,
} from './utils/storage';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('generator');
  const [apiKey, setApiKey] = useState<string | null>(() => getApiKey());
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [activeQuizId, setActiveQuizId] = useState<string | null>(null);
  const [isLoadingQuizzes, setIsLoadingQuizzes] = useState(true);

  useEffect(() => {
    let mounted = true;
    getAllQuizzes()
      .then((loaded) => {
        if (mounted) {
          setQuizzes(loaded);
        }
      })
      .finally(() => {
        if (mounted) {
          setIsLoadingQuizzes(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const activeQuiz = quizzes.find((q) => q.id === activeQuizId) ?? null;

  const handleSaveApiKey = (newKey: string) => {
    saveApiKey(newKey);
    setApiKey(newKey);
  };

  const handleClearApiKey = () => {
    clearApiKey();
    setApiKey(null);
  };

  const handleQuizCreated = async (quiz: Quiz) => {
    await saveQuiz(quiz);
    setQuizzes((prev) => {
      const filtered = prev.filter((item) => item.id !== quiz.id);
      return [quiz, ...filtered].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
    });
  };

  const handleUpdateQuiz = async (updatedQuiz: Quiz) => {
    await saveQuiz(updatedQuiz);
    setQuizzes((prev) =>
      prev.map((item) => (item.id === updatedQuiz.id ? updatedQuiz : item)),
    );
  };

  const handleDeleteQuiz = async (quizId: string) => {
    await deleteQuiz(quizId);
    setQuizzes((prev) => prev.filter((item) => item.id !== quizId));
    if (activeQuizId === quizId) {
      setActiveQuizId(null);
    }
  };

  const handleSelectQuizToSolve = (quiz: Quiz) => {
    setActiveQuizId(quiz.id);
    setActiveTab('runner');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        hasApiKey={Boolean(apiKey)}
        onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
        activeQuizTitle={activeQuiz?.title}
      />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {isLoadingQuizzes ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            Ładowanie zapisanych testów...
          </div>
        ) : activeTab === 'generator' ? (
          <GeneratorTab
            apiKey={apiKey}
            quizzes={quizzes}
            onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
            onQuizCreated={handleQuizCreated}
            onSelectQuizToSolve={handleSelectQuizToSolve}
            onDeleteQuiz={handleDeleteQuiz}
          />
        ) : (
          <QuizRunnerTab
            key={activeQuiz?.id ?? 'no-active-quiz'}
            quizzes={quizzes}
            activeQuiz={activeQuiz}
            onSelectQuiz={(quiz) => setActiveQuizId(quiz.id)}
            onUpdateQuiz={handleUpdateQuiz}
            onGoToGenerator={() => setActiveTab('generator')}
          />
        )}
      </main>

      <ApiKeyModal
        isOpen={isApiKeyModalOpen}
        currentApiKey={apiKey}
        onSave={handleSaveApiKey}
        onClear={handleClearApiKey}
        onClose={() => setIsApiKeyModalOpen(false)}
      />
    </div>
  );
}

export default App;
