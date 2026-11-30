import type { QuizQuestion, UserAnswers } from '../types/quiz';

interface QuestionNavigatorProps {
  questions: QuizQuestion[];
  currentIndex: number;
  userAnswers: UserAnswers;
  onJumpToQuestion: (index: number) => void;
}

export function QuestionNavigator({
  questions,
  currentIndex,
  userAnswers,
  onJumpToQuestion,
}: QuestionNavigatorProps) {
  return (
    <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900">Nawigator pytań</h3>
        <span className="text-xs text-slate-500">
          {Object.values(userAnswers).filter((a) => a.length > 0).length} / {questions.length}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-5 gap-2 sm:grid-cols-6 lg:grid-cols-5">
        {questions.map((question, idx) => {
          const isCurrent = idx === currentIndex;
          const isAnswered = (userAnswers[question.id]?.length ?? 0) > 0;

          return (
            <button
              key={question.id}
              type="button"
              onClick={() => onJumpToQuestion(idx)}
              aria-label={`Przejdź do pytania ${question.number}`}
              aria-current={isCurrent ? 'step' : undefined}
              className={`flex h-9 items-center justify-center rounded-lg text-xs font-semibold transition-all ${
                isCurrent
                  ? 'bg-indigo-600 text-white ring-2 ring-indigo-600 ring-offset-2'
                  : isAnswered
                    ? 'border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                    : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {question.number}
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap gap-3 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-indigo-600" />
          Aktualne
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs border border-indigo-300 bg-indigo-100" />
          Odpowiedziane
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs border border-slate-300 bg-slate-100" />
          Bez odpowiedzi
        </span>
      </div>
    </aside>
  );
}
