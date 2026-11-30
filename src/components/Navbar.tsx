import { BookOpen, CheckCircle2, FilePlus2, KeyRound, Sparkles } from 'lucide-react';
import type { ActiveTab } from '../types/quiz';

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  hasApiKey: boolean;
  onOpenApiKeyModal: () => void;
  activeQuizTitle?: string;
}

export function Navbar({
  activeTab,
  onSelectTab,
  hasApiKey,
  onOpenApiKeyModal,
  activeQuizTitle,
}: NavbarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">QuizAI</h1>
            <p className="hidden text-xs text-slate-500 sm:block">
              Analiza testów PDF z Gemini
            </p>
          </div>
        </div>

        <nav className="flex items-center gap-1 rounded-xl bg-slate-100 p-1" aria-label="Nawigacja główna">
          <button
            type="button"
            onClick={() => onSelectTab('generator')}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-all ${
              activeTab === 'generator'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FilePlus2 className="h-4 w-4" />
            <span>Generator i Baza Testów</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('runner')}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-all ${
              activeTab === 'runner'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Rozwiąż Quiz</span>
            {activeQuizTitle && (
              <span className="hidden max-w-[140px] truncate rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 md:inline-block">
                {activeQuizTitle}
              </span>
            )}
          </button>
        </nav>

        <button
          type="button"
          onClick={onOpenApiKeyModal}
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition-colors ${
            hasApiKey
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
          }`}
        >
          {hasApiKey ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          ) : (
            <KeyRound className="h-4 w-4 text-amber-600" />
          )}
          <span>{hasApiKey ? 'Klucz API: Aktywny' : 'Ustaw klucz API'}</span>
        </button>
      </div>
    </header>
  );
}
