import {
  GoogleGenAI,
  HarmBlockThreshold,
  HarmCategory,
  Type,
  type Schema,
} from '@google/genai';
import type { BoundingBox, QuizOption, QuizQuestion } from '../types/quiz';
import { areOptionSetsEqual } from '../utils/storage';
import { cropDiagramFromCanvas, type RenderedPdfPage } from './pdfService';

export interface GeminiModelOption {
  id: string;
  label: string;
}

export const GEMINI_MODEL_OPTIONS: GeminiModelOption[] = [
  { id: 'gemini-3.5-flash-lite', label: 'Szybki (giełda z odpowiedziami)' },
  { id: 'gemini-3.8-flash', label: 'Dokładny (czysty arkusz / bez odpowiedzi)' },
  { id: 'gemini-3.5-flash', label: 'Zbalansowany / Zapasowy' },
];

const DEFAULT_MODEL_NAME = 'gemini-3.5-flash-lite';
const BATCH_SIZE = 1;
const MAX_RETRIES = 6;
const RETRY_DELAY_SECONDS = 15;

interface RawExtractedOption {
  id: string;
  text: string;
}

interface RawExtractedQuestion {
  questionNumber: number;
  pageIndexInBatch: number;
  questionType: 'closed' | 'open';
  questionText: string;
  options: RawExtractedOption[];
  isMultipleChoice: boolean;
  hasPdfAnswer: boolean;
  pdfMarkedOptionIds: string[];
  aiVerifiedOptionIds: string[];
  pdfOpenAnswer: string;
  aiOpenAnswer: string;
  explanation: string;
  hasDiagram: boolean;
  diagramBoundingBox: number[];
}

interface RawBatchResponse {
  questions: RawExtractedQuestion[];
}

const QUESTION_EXTRACTION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      description:
        'All questions found on the provided PDF pages, in exact sequential order.',
      items: {
        type: Type.OBJECT,
        properties: {
          questionNumber: {
            type: Type.INTEGER,
            description: 'The question number as shown in the PDF (or sequential index).',
          },
          pageIndexInBatch: {
            type: Type.INTEGER,
            description:
              '0-based index of the image in this batch where the question (and its diagram, if any) appears.',
          },
          questionType: {
            type: Type.STRING,
            enum: ['closed', 'open'],
            description:
              "'closed' if the question has 2+ explicit choice options (A/B/C/D... or I/II/III...); 'open' if no choice options exist or only a single recorded answer line exists.",
          },
          questionText: {
            type: Type.STRING,
            description: 'Full text of the question, preserving formatting and formulas.',
          },
          options: {
            type: Type.ARRAY,
            description:
              'All answer options in order (supporting any count: a, b, c, d, e, f, g, h, i, j, etc.).',
            items: {
              type: Type.OBJECT,
              properties: {
                id: {
                  type: Type.STRING,
                  description: 'Normalized lowercase option identifier such as a, b, c, d, e...',
                },
                text: {
                  type: Type.STRING,
                  description: 'Exact text of the answer option.',
                },
              },
              required: ['id', 'text'],
            },
          },
          isMultipleChoice: {
            type: Type.BOOLEAN,
            description:
              'True if the question uses checkbox/multi-select mode (allows 1 or more correct answers, including converted multi-item lists even when only 1 true item is picked); false strictly for single-choice.',
          },
          hasPdfAnswer: {
            type: Type.BOOLEAN,
            description:
              'True ONLY if the PDF visibly marks a pre-selected answer (highlight, bolding, color, checkmark, underline, circle, or answer key). False for blank exam sheets with no marked answer.',
          },
          pdfMarkedOptionIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              'Option IDs visually marked as answers in the PDF. MUST be an empty array [] when hasPdfAnswer is false. Never guess or hallucinate a PDF answer.',
          },
          aiVerifiedOptionIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              'Option IDs that you independently verify as factually and logically correct. Empty array [] for open questions.',
          },
          pdfOpenAnswer: {
            type: Type.STRING,
            description:
              'For open questions: cleaned answer text from PDF student notes, or empty string if absent. Empty string for closed questions.',
          },
          aiOpenAnswer: {
            type: Type.STRING,
            description:
              'For open questions: complete reference answer in Polish. Empty string for closed questions.',
          },
          explanation: {
            type: Type.STRING,
            description:
              'Clear, concise explanation in Polish explaining why aiVerifiedOptionIds are correct. If pdfMarkedOptionIds differs from aiVerifiedOptionIds, also explain why the PDF marking is incorrect.',
          },
          hasDiagram: {
            type: Type.BOOLEAN,
            description:
              'True if the question includes a diagram, chart, code screenshot, figure, or illustration.',
          },
          diagramBoundingBox: {
            type: Type.ARRAY,
            items: { type: Type.INTEGER },
            description:
              'If hasDiagram is true, [ymin, xmin, ymax, xmax] normalized to 0-1000 scale on the page specified by pageIndexInBatch. Empty array [] if hasDiagram is false.',
          },
        },
        required: [
          'questionNumber',
          'pageIndexInBatch',
          'questionType',
          'questionText',
          'options',
          'isMultipleChoice',
          'hasPdfAnswer',
          'pdfMarkedOptionIds',
          'aiVerifiedOptionIds',
          'pdfOpenAnswer',
          'aiOpenAnswer',
          'explanation',
          'hasDiagram',
          'diagramBoundingBox',
        ],
      },
    },
  },
  required: ['questions'],
};

function buildBatchPrompt(batchStartPage: number, batchEndPage: number, batchSize: number): string {
  return `Jesteś ekspertem od analizy arkuszy testowych i egzaminacyjnych PDF.
Otrzymujesz ${batchSize} kolejne strony dokumentu PDF (strony od ${batchStartPage} do ${batchEndPage}, indeksowane w tej paczce od 0 do ${batchSize - 1}).

Twoim zadaniem jest dokładne wyodrębnienie WSZYSTKICH ponumerowanych pytań egzaminacyjnych (1..N) widocznych na tych stronach w ścisłej kolejności występowania, ignorując wyłącznie samodzielne tabele podsumowujące i nagłówki stron.

Zasady szczegółowe:
1. Format pytań — wyłącznie zamknięte (\`questionType: "closed"\`), z obsługą jednokrotnego i wielokrotnego wyboru:
   - KAŻDE wyodrębnione pytanie MUSI mieć \`questionType = "closed"\`, \`pdfOpenAnswer = ""\`, \`aiOpenAnswer = ""\`.
   - NIGDY nie zwracaj \`questionType = "open"\` ani pustej tablicy \`options\`.
   - Ustaw \`isMultipleChoice = false\` wyłącznie dla pytań jednokrotnego wyboru (dokładnie 1 poprawna opcja w \`aiVerifiedOptionIds\`) oraz \`isMultipleChoice = true\` dla pytań wielokrotnego wyboru / checkbox (**1 lub więcej** poprawnych opcji — zachowaj \`isMultipleChoice = true\` także wtedy, gdy poprawna okazuje się tylko 1 opcja!).
2. **ZASADA KRYTYCZNA — Obowiązkowe fałszywe dystraktory i kiedy zachowywać wszystkie opcje z PDF:**
   - **Obowiązek fałszywych dystraktorów:** KAŻDE wygenerowane pytanie (zarówno jednokrotnego wyboru \`isMultipleChoice = false\`, jak i wielokrotnego wyboru \`isMultipleChoice = true\`) MUSI zawierać **co najmniej 2–3 FAŁSZYWE, medycznie/dziedzinowo wiarygodne dystraktory**! NIGDY nie zwracaj pytania wielokrotnego wyboru, w którym wszystkie opcje (np. 100% opcji \`a–g\`) są poprawne (\`aiVerifiedOptionIds.length\` musi być mniejsze od liczby wszystkich opcji, a wśród opcji muszą być co najmniej 2–3 fałszywe odpowiedzi).
   - **Kiedy zachować wszystkie oryginalne opcje (5–8+):** Zachowuj wszystkie oryginalne opcje z PDF (bez obcinania) **WYŁĄCZNIE wtedy**, gdy sam PDF zawiera już **jawne opcje wyboru obejmujące ZARÓWNO opcje prawdziwe, jak i fałszywe** (np. podpunkty oznaczone jako \`a) b) c) d) e) f)\`, gdzie tylko 1–2 są oznaczone jako poprawne, a pozostałe są fałszywe):
     - **Pytania jednokrotnego wyboru (\`isMultipleChoice = false\`):** Gdy PDF podaje jawne opcje (\`a/b/c/d\`, kombinacje \`I/II/III/IV\` z wariantami \`a–d\` albo konkurujące podpunkty) z TYLKO JEDNĄ poprawną opcją — zachowaj wszystkie oryginalne opcje (4, 5, 6, 7, 8 lub więcej). Dla kombinacji cyfr rzymskich umieść stwierdzenia \`I, II, III, IV...\` w treści pytania (\`questionText\`), a w \`options\` zachowaj wszystkie warianty z PDF (np. \`a–d\`, \`a–h\`). Jeśli jawne pytanie jednokrotnego wyboru w PDF ma mniej niż 4 opcje (1–3), uzupełnij brakujące do 4 realistycznymi, fałszywymi dystraktorami.
     - **Jawne pytania wielokrotnego wyboru (\`isMultipleChoice = true\`):** Gdy PDF zawiera jawne opcje mieszające prawdziwe i fałszywe stwierdzenia (np. polecenie *„zaznacz poprawne”*, *„wybierz prawdziwe stwierdzenia”*, klucz typu *„1, 2 i 3”* lub *„A, C, D”*, albo zaznaczone tylko niektóre spośród jawnych opcji) — zachowaj wszystkie oryginalne opcje z PDF oraz wszystkie poprawne identyfikatory (1 lub więcej) w \`pdfMarkedOptionIds\` i \`aiVerifiedOptionIds\`, a \`isMultipleChoice\` ustaw na \`true\`.
3. Konwersja pytań otwartych i list wypunktowanych (\`-\` lub \`•\`) na pytania zamknięte:
   - **Lista wypunktowana samych poprawnych odpowiedzi / przykładów (BRAK fałszywych opcji w PDF):** Jeśli lista wypunktowana lub myślnikowa w PDF (\`-\` / \`•\`) NIE zawiera w źródle żadnych fałszywych opcji (tzn. wszystkie wypunktowane pozycje — nawet jeśli wszystkie są **pogrubione**, podkreślone lub zakreślone! — to poprawne przykłady/odpowiedzi na otwarte polecenie typu *„Podaj przykład...”*, *„Wymień...”*, *„Przyczyny...”*, *„Objawy...”*, *„Cechy...”*):
     - Traktuj ją bezwzględnie jako **otwartą listę odpowiedzi**, a **NIE** gotową listę ABCD!
     - Wybierz TYLKO **1 do 3 prawdziwych elementów** z tej listy (naturalnie różnicuj liczbę poprawnych między 1, 2 a 3 — nigdy nie bierz wszystkich 5–8+ naraz).
     - Wygeneruj dokładnie **3 fałszywe, medycznie/dziedzinowo wiarygodne dystraktory** o dokładnie tej samej formie gramatycznej, poziomie terminologii i zbliżonej długości, tak aby pytanie miało łącznie **4 do 6 zbalansowanych opcji** (nigdy 7+ samych poprawnych opcji!), ułożonych w losowej kolejności (prawdziwe i fałszywe przemieszane — nigdy wszystkie prawdziwe na początku!).
     - **ZAWSZE ustaw \`isMultipleChoice = true\` nawet wtedy, gdy wybrałeś tylko 1 prawdziwy element** (\`aiVerifiedOptionIds.length >= 1\`), aby użytkownik nie mógł wywnioskować liczby poprawnych odpowiedzi po samym typie pola (radio vs checkbox).
     - Jeśli te prawdziwe pozycje pochodziły z zapisanej/oznaczonej listy odpowiedzi w PDF, ustaw \`hasPdfAnswer = true\` i wpisz identyfikatory wyłącznie prawdziwych opcji z PDF do \`pdfMarkedOptionIds\` (nigdy nie wpisuj tam wygenerowanych fałszywych dystraktorów!).
     - **Wszystkie pozostałe, niewykorzystane w opcjach prawdziwe przykłady/elementy z listy w PDF wpisz obowiązkowo do pola \`explanation\`**, aby użytkownik po udzieleniu odpowiedzi poznał całą listę z arkusza.
   - **Wypunktowane konkurujące warianty wyboru** (TYLKO gdy lista wypunktowana faktycznie zawiera w PDF zarówno prawdziwe, jak i fałszywe opcje, np. *„Wskaż zdanie fałszywe:”* z podpunktami \`-\` / \`•\`): użyj podpunktów jako opcji (zachowaj wszystkie, jeśli jest ich 4 lub więcej i zawierają co najmniej 2–3 fałszywe dystraktory; jeśli mniej niż 4, uzupełnij brakujące fałszywymi dystraktorami do 4 opcji \`a–d\`).
   - **Pytanie otwarte z tylko 1 krótką odpowiedzią lub bez zapisanej odpowiedzi w PDF:**
     - Przekształć je w **4-opcjowe pytanie jednokrotnego wyboru (\`questionType = "closed"\`, \`isMultipleChoice = false\`)** z 1 poprawną odpowiedzią oraz 3 zbalansowanymi, fałszywymi dystraktorami (\`a–d\`).
4. Zasada anty-spoilerowa, czyszczenie notatek studenckich i rozkład pozycji:
   - NIGDY nie traktuj adnotacji studenckich, marginaliów, wyjaśnień ani odwołań do źródeł (np. *„bo...”*, *„uwaga:”*, *„wg wykładu...”*, *„str. 12”*, *„(patrz: ...)”*) jako osobnych opcji.
   - **Oczyść tekst każdej opcji (\`options[].text\`)** ze wszelkich dopisków studenckich, spoilerów nawiasowych, uzasadnień i kolokwializmów (np. *„B Leiomyoma (wywodzi się z tk. mięśniowej, wg wykładu str. 12)”* zamień na *„Leiomyoma”*, a *„C Rak jelita (nie jestem pewny xd)”* na *„Rak jelita”*) i przenieś wszystkie usunięte notatki wyłącznie do pola \`explanation\`.
   - Wszystkie opcje w pytaniu (niezależnie od liczby opcji) MUSZĄ mieć zbliżoną długość, spójną formę gramatyczną oraz ten sam poziom specjalistycznej terminologii, tak aby poprawnych odpowiedzi nie dało się odgadnąć wizualnie.
   - **Zmieniaj pozycję poprawnych odpowiedzi:** Dla pytań jednokrotnego wyboru generowanych lub uzupełnianych NIE umieszczaj poprawnej odpowiedzi zawsze jako \`a\` (indeks 0) — rozkładaj ją naturalnie między \`a\`, \`b\`, \`c\` oraz \`d\`, a przy pytaniach wielokrotnego wyboru mieszaj prawdziwe i fałszywe opcje w losowej kolejności (w jawnych pytaniach z PDF zachowuj oryginalną kolejność z arkusza).
5. Identyfikatory opcji: wszystkie opcje odpowiedzi (\`options\`) muszą mieć kolejne identyfikatory małymi literami alfabetu łacińskiego: \`a\`, \`b\`, \`c\`, \`d\`, a przy większej liczbie opcji kolejno \`e\`, \`f\`, \`g\`, \`h\`, \`i\`, \`j\`... (minimum 4 opcje, bez obcinania dodatkowych opcji z PDF).
6. Wykryj oznaczenia w PDF (\`hasPdfAnswer\`, \`pdfMarkedOptionIds\`): sprawdź bardzo uważnie, czy na stronie są jakiekolwiek wizualne wskazania odpowiedzi (zakreślenia, podkreślenia, pogrubienia, inny kolor czcionki, ptaszki/krzyżyki, kółka, tło, tabela klucza lub zapisane odpowiedzi do pytania otwartego przeniesione do opcji). Jeśli takie oznaczenie istnieje — ustaw \`hasPdfAnswer = true\` i wpisz wszystkie odpowiadające mu identyfikatory opcji (np. \`["b"]\` albo \`["a", "c", "d"]\`) w \`pdfMarkedOptionIds\` (nigdy nie wpisuj tam wymyślonych dystraktorów). Jeśli jest to czysty arkusz bez zaznaczonej lub zapisanej odpowiedzi, ustaw \`hasPdfAnswer = false\` i \`pdfMarkedOptionIds = []\`. NIGDY nie zgaduj odpowiedzi z PDF, jeśli nie jest wyraźnie podana!
7. Niezależna weryfikacja AI (\`aiVerifiedOptionIds\`): samodzielnie rozwiąż każde pytanie merytorycznie i wpisz **wszystkie** poprawne identyfikatory z tablicy \`options\` (1 identyfikator przy \`isMultipleChoice = false\`, **1 lub więcej** przy \`isMultipleChoice = true\`). Nigdy nie kopiuj ślepo błędnych oznaczeń z PDF!
8. Wyjaśnienie po polsku (\`explanation\`): napisz jasne, rzeczowe wyjaśnienie w języku POLSKIM, dlaczego wskazane opcje z \`aiVerifiedOptionIds\` są poprawne (a pozostałe błędne), oraz zawrzyj tu przeniesione notatki/dopiski studenckie z PDF i ewentualne niewykorzystane w opcjach prawdziwe pozycje z dłuższych list otwartych. Jeśli \`pdfMarkedOptionIds\` jest niepuste i różni się od \`aiVerifiedOptionIds\`, wyraźnie wyjaśnij, dlaczego oznaczenie w PDF jest błędne lub niepełne.
9. Diagramy i ilustracje (\`hasDiagram\`, \`diagramBoundingBox\`): jeśli do pytania należy diagram, wykres, schemat, zrzut kodu lub ilustracja, ustaw \`hasDiagram = true\`, podaj \`pageIndexInBatch\` (0..${batchSize - 1}) strony, na której znajduje się rysunek, oraz podaj dokładne współrzędne ramki \`[ymin, xmin, ymax, xmax]\` w skali 0–1000. Jeśli brak rysunku, ustaw \`hasDiagram = false\` i \`diagramBoundingBox = []\`.
10. Jeśli na stronie znajdują się wyłącznie nagłówki lub samodzielna tabela podsumowująca bez ponumerowanych pytań, zwróć pustą tablicę \`questions: []\`.`;
}

function normalizeId(id: string): string {
  return id.trim().toLowerCase();
}

const POSITIONAL_OPTION_RE =
  /\b(?:wszystkie\s+(?:z\s+)?(?:powyższ\w*|poniższ\w*|wymienion\w*|powyżej|poniżej)|żadn[aeąy]\s+(?:z\s+)?(?:powyższ\w*|poniższ\w*|wymienion\w*|odpowiedzi\w*|opcj\w*)|(?:powyższ\w*|poniższ\w*)\s+(?:odpowiedzi\w*|opcj\w*|stwierdzeni\w*|zdani\w*)|wszystkie\s+(?:odpowiedzi|opcje|stwierdzenia|zdania)\s+(?:są\s+)?(?:poprawne|prawdziwe|fałszywe|błędne)|(?:all|none)\s+of\s+the\s+(?:above|below))\b/i;

const EXPLICIT_OPTION_LETTER_REF_RE =
  /\b(?:odp\.?|odpowied[źz]i?|opcj[aeię]|wariant(?:y|ów)?|podpunkt(?:y|ów)?)\s+[a-h](?:\s*(?:,|i|oraz|lub|albo)\s*[a-h])*\b/i;

const STANDALONE_LETTER_COMBO_RE =
  /^(?:(?:tylko|jedynie|wyłącznie|zarówno|obie|obydwie|prawidłowe|poprawne|błędne|fałszywe)\s*(?:są|:)?\s+)*[a-h](?:\s*(?:,\s*jak\s+i|,|i|oraz|lub|albo|jak\s+i)\s*[a-h])+(?:\s+są\s+(?:poprawne|prawdziwe|fałszywe|błędne))?\.?$/i;

const EXCLUSION_LETTER_REF_RE =
  /\b(?:wszystkie\s+(?:oprócz|poza|z\s+wyjątkiem)|oprócz\s+odpowiedzi|poza\s+odpowiedzią|z\s+wyjątkiem\s+odpowiedzi)\s+[a-h]\b/i;

function hasPositionalOrLetterReference(options: QuizOption[]): boolean {
  return options.some((opt) => {
    const text = opt.text.trim();
    return (
      POSITIONAL_OPTION_RE.test(text) ||
      EXPLICIT_OPTION_LETTER_REF_RE.test(text) ||
      STANDALONE_LETTER_COMBO_RE.test(text) ||
      EXCLUSION_LETTER_REF_RE.test(text)
    );
  });
}

function shuffleQuestionOptions(question: QuizQuestion): QuizQuestion {
  if (question.options.length <= 1) {
    return question;
  }

  const shuffled = [...question.options];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const idMap = new Map<string, string>();
  const reindexedOptions: QuizOption[] = shuffled.map((opt, idx) => {
    const newId = String.fromCharCode(97 + idx);
    idMap.set(normalizeId(opt.id), newId);
    return {
      ...opt,
      id: newId,
    };
  });

  const remapIds = (ids: string[]): string[] =>
    Array.from(new Set(ids.map((id) => idMap.get(normalizeId(id)) ?? id))).sort();

  const remappedAiVerified = remapIds(question.aiVerifiedOptionIds);
  const remappedOfficialCorrect = remapIds(question.officialCorrectOptionIds);

  return {
    ...question,
    options: reindexedOptions,
    pdfMarkedOptionIds: remapIds(question.pdfMarkedOptionIds),
    aiVerifiedOptionIds: remappedAiVerified,
    officialCorrectOptionIds: remappedOfficialCorrect,
  };
}

const STUDENT_NOTE_PAREN_RE =
  /\(([^()]+)\)/g;

const STUDENT_NOTE_INNER_RE =
  /^(?:bo\b|uwaga\s*:?|wg\s+(?:wykładu|skryptu|książki|notatek|klucza)|według\s+(?:wykładu|skryptu|książki|notatek|klucza)|patrz\s*:?|zob\.\s*|str\.\s*\d+|s\.\s*\d+|nie\s+jestem\s+pewn|chyba\b|w\s+kluczu\b|xd\b|lol\b)/i;

const STUDENT_NOTE_TRAILING_RE =
  /(?:\s*[-–—;,]\s*|\s+)(?:uwaga\s*:|wg\s+(?:wykładu|skryptu|książki|notatek|klucza)\b|według\s+(?:wykładu|skryptu|książki|notatek|klucza)\b|patrz\s*:)\s*.+$/i;

const STUDENT_NOTE_TRAILING_BO_RE =
  /\s*[-–—;,]\s*bo\s+.+$/i;

function cleanOptionText(rawText: string): { cleanedText: string; extractedNotes: string[] } {
  const extractedNotes: string[] = [];
  let text = rawText.trim();

  text = text.replace(STUDENT_NOTE_PAREN_RE, (fullMatch, inner: string) => {
    const trimmedInner = inner.trim();
    if (STUDENT_NOTE_INNER_RE.test(trimmedInner) || /\b(?:xd|lol)\b/i.test(trimmedInner)) {
      extractedNotes.push(trimmedInner);
      return '';
    }
    return fullMatch;
  });

  const trailingMatch = text.match(STUDENT_NOTE_TRAILING_RE);
  if (trailingMatch) {
    extractedNotes.push(trailingMatch[0].replace(/^[\s\-–—;,]+/, '').trim());
    text = text.slice(0, trailingMatch.index).trim();
  }

  const trailingBoMatch = text.match(STUDENT_NOTE_TRAILING_BO_RE);
  if (trailingBoMatch) {
    extractedNotes.push(trailingBoMatch[0].replace(/^[\s\-–—;,]+/, '').trim());
    text = text.slice(0, trailingBoMatch.index).trim();
  }

  const cleanedText = text.replace(/\s{2,}/g, ' ').trim();
  return { cleanedText, extractedNotes };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function detectErrorCodeLabel(msg: string): string {
  if (msg.includes('EMPTY_RESPONSE')) return 'pusta odpowiedź';
  if (msg.includes('503')) return '503';
  if (msg.includes('429')) return '429';
  if (msg.includes('500')) return '500';
  if (msg.includes('502')) return '502';
  if (msg.includes('504')) return '504';
  return 'błąd sieci';
}

export async function extractQuestionsFromPdfPages(
  apiKey: string,
  pages: RenderedPdfPage[],
  onProgress?: (message: string, currentBatch: number, totalBatches: number) => void,
  startPageIndex: number = 0,
  existingQuestions: QuizQuestion[] = [],
  onPageCompleted?: (completedPageIndex: number, accumulatedQuestions: QuizQuestion[]) => void,
  modelName: string = DEFAULT_MODEL_NAME,
): Promise<QuizQuestion[]> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: 'v1beta' },
  });
  const totalPages = pages.length;
  const totalBatches = Math.ceil(totalPages / BATCH_SIZE);
  const allQuestions: QuizQuestion[] = [...existingQuestions];

  const safeStartBatch = Math.max(0, Math.min(startPageIndex, totalBatches));

  for (let batchIdx = safeStartBatch; batchIdx < totalBatches; batchIdx++) {
    const startIdx = batchIdx * BATCH_SIZE;
    const endIdx = Math.min(startIdx + BATCH_SIZE, totalPages);
    const batchPages = pages.slice(startIdx, endIdx);

    const startPageNum = batchPages[0].pageNumber;
    const endPageNum = batchPages[batchPages.length - 1].pageNumber;
    const pageLabel =
      startPageNum === endPageNum
        ? `stronie ${startPageNum}`
        : `stronach ${startPageNum}–${endPageNum}`;

    const imageParts = batchPages.map((page) => ({
      inlineData: {
        data: page.base64Image,
        mimeType: page.mimeType,
      },
    }));

    const promptText = buildBatchPrompt(startPageNum, endPageNum, batchPages.length);

    let responseText: string | undefined;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const progressMsg =
        startPageNum === endPageNum
          ? `Analizowanie strony ${startPageNum} z ${totalPages}...`
          : `Analizowanie stron ${startPageNum}–${endPageNum} z ${totalPages}...`;

      onProgress?.(progressMsg, batchIdx + 1, totalBatches);

      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              role: 'user',
              parts: [...imageParts, { text: promptText }],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            responseSchema: QUESTION_EXTRACTION_SCHEMA,
            temperature: 0.1,
            safetySettings: [
              {
                category: HarmCategory.HARM_CATEGORY_HARASSMENT,
                threshold: HarmBlockThreshold.BLOCK_NONE,
              },
              {
                category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
                threshold: HarmBlockThreshold.BLOCK_NONE,
              },
              {
                category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
                threshold: HarmBlockThreshold.BLOCK_NONE,
              },
              {
                category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
                threshold: HarmBlockThreshold.BLOCK_NONE,
              },
            ],
          },
        });
        if (!response.text || !response.text.trim()) {
          throw new Error('EMPTY_RESPONSE');
        }
        responseText = response.text;
        break;
      } catch (err) {
        const rawParts: string[] = [];
        if (err instanceof Error) rawParts.push(err.message);
        if (typeof err === 'object' && err !== null) {
          const anyErr = err as Record<string, unknown>;
          if (anyErr.status !== undefined) rawParts.push(String(anyErr.status));
          if (anyErr.code !== undefined) rawParts.push(String(anyErr.code));
          try {
            rawParts.push(JSON.stringify(err));
          } catch {
            // ignoruj błędy serializacji cyklicznej
          }
        }
        const fullErrorText = `${rawParts.join(' ')} ${String(err)}`;

        if (
          fullErrorText.includes('API_KEY_INVALID') ||
          fullErrorText.includes('401') ||
          fullErrorText.includes('403')
        ) {
          throw new Error(
            'Nieprawidłowy klucz API Google AI Studio. Sprawdź klucz w ustawieniach i spróbuj ponownie.',
          );
        }

        if (fullErrorText.includes('404') || fullErrorText.includes('NOT_FOUND')) {
          throw new Error(
            `Model "${modelName}" nie został znaleziony (błąd 404). Sprawdź nazwę modelu w ustawieniach.`,
          );
        }

        if (attempt < MAX_RETRIES) {
          const codeLabel = detectErrorCodeLabel(fullErrorText);
          const nextAttempt = attempt + 1;
          for (let sec = RETRY_DELAY_SECONDS; sec >= 1; sec--) {
            onProgress?.(
              `Serwer Gemini przeciążony (${codeLabel}) na ${pageLabel}. Ponowna próba (${nextAttempt}/${MAX_RETRIES}) za ${sec} s...`,
              batchIdx + 1,
              totalBatches,
            );
            await sleep(1000);
          }
          continue;
        }

        throw new Error(
          `Błąd komunikacji z Gemini na ${pageLabel} (po ${MAX_RETRIES} próbach): ${
            err instanceof Error ? err.message : fullErrorText
          }`,
        );
      }
    }

    if (!responseText) {
      throw new Error(`Model Gemini zwrócił pustą odpowiedź dla stron ${startPageNum}–${endPageNum}.`);
    }

    let parsed: RawBatchResponse;
    try {
      parsed = JSON.parse(responseText) as RawBatchResponse;
    } catch {
      throw new Error(
        `Nie udało się przetworzyć odpowiedzi JSON z Gemini dla stron ${startPageNum}–${endPageNum}.`,
      );
    }

    const batchQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];

    for (const raw of batchQuestions) {
      const extractedOptionNotes: string[] = [];
      const normalizedOptions = (raw.options ?? [])
        .map((opt, idx) => {
          const { cleanedText, extractedNotes } = cleanOptionText(opt.text ?? '');
          extractedOptionNotes.push(...extractedNotes);
          return {
            id: opt.id ? normalizeId(opt.id) : String.fromCharCode(97 + idx),
            text: cleanedText,
          };
        })
        .filter((opt) => opt.text.length > 0);

      const validOptionIds = new Set(normalizedOptions.map((o) => o.id));

      const rawPdfMarked = Array.from(
        new Set(
          (raw.pdfMarkedOptionIds ?? [])
            .map(normalizeId)
            .filter((id) => validOptionIds.has(id)),
        ),
      );
      const hasPdfAnswer = Boolean(raw.hasPdfAnswer) && rawPdfMarked.length > 0;
      const pdfMarkedOptionIds = hasPdfAnswer ? rawPdfMarked : [];

      const aiVerifiedOptionIds = Array.from(
        new Set(
          (raw.aiVerifiedOptionIds ?? [])
            .map(normalizeId)
            .filter((id) => validOptionIds.has(id)),
        ),
      );

      // Preserve multi-select whenever the model flagged multi-select (including 1+ correct answers)
      // or multiple correct options exist; never force multi-select down to single-choice when 1 option is correct,
      // and only convert 'open' into closed single-choice or multi-select (free-text 'open' stays disabled).
      const rawType = raw.questionType as string;
      const isMultipleChoice =
        rawType === 'multiple' ||
        aiVerifiedOptionIds.length > 1 ||
        pdfMarkedOptionIds.length > 1 ||
        Boolean(raw.isMultipleChoice);

      const isDisputed =
        hasPdfAnswer &&
        !areOptionSetsEqual(pdfMarkedOptionIds, aiVerifiedOptionIds);

      let explanation = (raw.explanation ?? '').trim();
      if (extractedOptionNotes.length > 0) {
        const uniqueNotes = Array.from(new Set(extractedOptionNotes)).filter(
          (note) => !explanation.toLowerCase().includes(note.toLowerCase()),
        );
        if (uniqueNotes.length > 0) {
          const notesBlock = `Notatki z arkusza: ${uniqueNotes.join('; ')}.`;
          explanation = explanation ? `${explanation}\n\n${notesBlock}` : notesBlock;
        }
      }

      if (normalizedOptions.length === 0) {
        const fallbackOpenNote = (raw.aiOpenAnswer ?? raw.pdfOpenAnswer ?? '').trim();
        if (fallbackOpenNote && !explanation.toLowerCase().includes(fallbackOpenNote.toLowerCase())) {
          explanation = explanation
            ? `${explanation}\n\nOdpowiedź z arkusza: ${fallbackOpenNote}`
            : `Odpowiedź z arkusza: ${fallbackOpenNote}`;
        }
      }

      let diagramDataUrl: string | undefined;
      const safePageIdx =
        typeof raw.pageIndexInBatch === 'number' &&
        raw.pageIndexInBatch >= 0 &&
        raw.pageIndexInBatch < batchPages.length
          ? raw.pageIndexInBatch
          : 0;
      const sourcePageObj = batchPages[safePageIdx];

      if (
        raw.hasDiagram &&
        Array.isArray(raw.diagramBoundingBox) &&
        raw.diagramBoundingBox.length === 4 &&
        sourcePageObj
      ) {
        diagramDataUrl = cropDiagramFromCanvas(
          sourcePageObj.canvas,
          raw.diagramBoundingBox as BoundingBox,
        );
      }

      const sequentialNumber = allQuestions.length + 1;

      const builtQuestion: QuizQuestion = {
        id: `q-${sequentialNumber}-${crypto.randomUUID()}`,
        number: sequentialNumber,
        questionType: 'closed',
        questionText: (raw.questionText ?? '').trim(),
        options: normalizedOptions,
        isMultipleChoice,
        hasPdfAnswer,
        pdfMarkedOptionIds,
        aiVerifiedOptionIds,
        officialCorrectOptionIds: aiVerifiedOptionIds,
        pdfOpenAnswer: undefined,
        aiOpenAnswer: undefined,
        isDisputed,
        explanation: explanation || 'Brak dodatkowego wyjaśnienia.',
        diagramDataUrl,
        sourcePage: sourcePageObj?.pageNumber,
      };

      const hadGeneratedOpenDistractors =
        rawType === 'open' ||
        Boolean((raw.pdfOpenAnswer ?? '').trim()) ||
        Boolean((raw.aiOpenAnswer ?? '').trim());

      const shouldShuffle =
        (builtQuestion.isMultipleChoice || hadGeneratedOpenDistractors) &&
        !hasPositionalOrLetterReference(builtQuestion.options);

      allQuestions.push(
        shouldShuffle ? shuffleQuestionOptions(builtQuestion) : builtQuestion,
      );
    }

    onPageCompleted?.(batchIdx, [...allQuestions]);
  }

  return allQuestions;
}