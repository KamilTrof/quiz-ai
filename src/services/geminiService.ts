import {
  GoogleGenAI,
  HarmBlockThreshold,
  HarmCategory,
  Type,
  type Schema,
} from '@google/genai';
import type { BoundingBox, QuizQuestion } from '../types/quiz';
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
              'True if the question allows or requires selecting multiple correct answers; false for single-choice.',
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
1. Pytania zamknięte vs. otwarte (\`questionType\`):
   - Jeśli pytanie ma 2 lub więcej opcji wyboru (np. \`A/B/C/D/E...\` lub \`I/II/III/IV...\`), ustaw \`questionType = "closed"\`.
   - Jeśli pytanie nie ma opcji wyboru (lub zawiera wyłącznie jedną zapisaną linię odpowiedzi / notatkę studencką pod pytaniem), ustaw \`questionType = "open"\`, zostaw \`options = []\`, \`pdfMarkedOptionIds = []\`, \`aiVerifiedOptionIds = []\`, \`hasPdfAnswer = false\`, oczyszczoną odpowiedź z notatek PDF wpisz w \`pdfOpenAnswer\` (lub \`""\`, jeśli brak w PDF), a pełną wzorcową odpowiedź po polsku wpisz w \`aiOpenAnswer\`.
2. Oczyszczanie opcji odpowiedzi (dla pytań \`closed\`): usuwaj z treści opcji odpowiedzi wszelkie dopiski studentów w nawiasach, komentarze, uzasadnienia i kolokwializmy (np. „B Leiomyoma (wywodzi się z tk. mięśniowej)” zamień na „Leiomyoma”, a „C Rak jelita (nie jestem pewny xd)” na „Rak jelita”). Takie dopiski i komentarze przenieś do pola \`explanation\` po polsku, jeśli są merytorycznie przydatne.
3. Kombinacje cyfr rzymskich: jeśli pytanie zawiera ponumerowane stwierdzenia \`I, II, III, IV...\` oraz końcowe warianty wyboru \`A, B, C, D...\` (np. „A. I, III”), umieść wszystkie stwierdzenia \`I, II, III, IV...\` w treści pytania (\`questionText\`), a w \`options\` umieść wyłącznie warianty \`a, b, c, d...\`.
4. Identyfikatory opcji: wyodrębnij pełną treść każdego pytania (\`questionText\`) oraz wszystkie opcje odpowiedzi (\`options\`) z identyfikatorami małymi literami (\`a\`, \`b\`, \`c\`, \`d\`, \`e\`, \`f\`, ..., \`j\` itd.).
5. Rozpoznaj typ wyboru (dla \`closed\`): ustaw \`isMultipleChoice = true\`, jeśli pytanie jest wielokrotnego wyboru (np. „zaznacz wszystkie poprawne”, wiele zaznaczonych odpowiedzi, kwadratowe pola wyboru), lub \`false\` dla jednokrotnego wyboru (oraz dla \`open\`).
6. Wykryj oznaczenia w PDF (\`hasPdfAnswer\`, \`pdfMarkedOptionIds\`): dla pytań \`closed\` sprawdź bardzo uważnie, czy na stronie są jakiekolwiek wizualne wskazania odpowiedzi (zakreślenia, podkreślenia, pogrubienia, inny kolor czcionki, ptaszki/krzyżyki, kółka, tło lub tabela klucza odpowiedzi). Jeśli takie oznaczenie istnieje — ustaw \`hasPdfAnswer = true\` i wpisz jego identyfikatory w \`pdfMarkedOptionIds\`. Jeśli jest to czysty arkusz bez żadnych zaznaczonych odpowiedzi, ustaw \`hasPdfAnswer = false\` i \`pdfMarkedOptionIds = []\`. NIGDY nie zgaduj ani nie wymyślaj odpowiedzi z PDF, jeśli nie jest wyraźnie zaznaczona!
7. Niezależna weryfikacja AI (\`aiVerifiedOptionIds\`): dla pytań \`closed\` samodzielnie rozwiąż każde pytanie merytorycznie i wpisz poprawne identyfikatory odpowiedzi w \`aiVerifiedOptionIds\`. Nigdy nie kopiuj ślepo oznaczeń z PDF, jeśli są błędne!
8. Wyjaśnienie po polsku (\`explanation\`): napisz jasne, rzeczowe wyjaśnienie w języku POLSKIM, dlaczego odpowiedź z \`aiVerifiedOptionIds\` (lub \`aiOpenAnswer\`) jest poprawna. Jeśli \`pdfMarkedOptionIds\` jest niepuste i różni się od \`aiVerifiedOptionIds\`, wyraźnie wyjaśnij, dlaczego oznaczenie w PDF jest błędne lub niepełne.
9. Diagramy i ilustracje (\`hasDiagram\`, \`diagramBoundingBox\`): jeśli do pytania należy diagram, wykres, schemat, zrzut kodu lub ilustracja, ustaw \`hasDiagram = true\`, podaj \`pageIndexInBatch\` (0..${batchSize - 1}) strony, na której znajduje się rysunek, oraz podaj dokładne współrzędne ramki \`[ymin, xmin, ymax, xmax]\` w skali 0–1000. Jeśli brak rysunku, ustaw \`hasDiagram = false\` i \`diagramBoundingBox = []\`.
10. Jeśli na stronie znajdują się wyłącznie nagłówki lub samodzielna tabela podsumowująca bez ponumerowanych pytań, zwróć pustą tablicę \`questions: []\`.`;
}

function normalizeId(id: string): string {
  return id.trim().toLowerCase();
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
      const normalizedOptions = (raw.options ?? []).map((opt, idx) => ({
        id: opt.id ? normalizeId(opt.id) : String.fromCharCode(97 + idx),
        text: (opt.text ?? '').trim(),
      }));

      const isOpenQuestion =
        raw.questionType === 'open' || normalizedOptions.length < 2;

      const validOptionIds = new Set(normalizedOptions.map((o) => o.id));

      const rawPdfMarked = isOpenQuestion
        ? []
        : Array.from(
            new Set(
              (raw.pdfMarkedOptionIds ?? [])
                .map(normalizeId)
                .filter((id) => validOptionIds.has(id)),
            ),
          );
      const hasPdfAnswer = !isOpenQuestion && Boolean(raw.hasPdfAnswer) && rawPdfMarked.length > 0;
      const pdfMarkedOptionIds = hasPdfAnswer ? rawPdfMarked : [];

      const aiVerifiedOptionIds = isOpenQuestion
        ? []
        : Array.from(
            new Set(
              (raw.aiVerifiedOptionIds ?? [])
                .map(normalizeId)
                .filter((id) => validOptionIds.has(id)),
            ),
          );

      const isDisputed =
        !isOpenQuestion &&
        hasPdfAnswer &&
        !areOptionSetsEqual(pdfMarkedOptionIds, aiVerifiedOptionIds);

      const pdfOpenAnswer = isOpenQuestion
        ? (raw.pdfOpenAnswer ?? '').trim() || undefined
        : undefined;
      const aiOpenAnswer = isOpenQuestion
        ? (raw.aiOpenAnswer ?? '').trim() || (raw.explanation ?? '').trim() || undefined
        : undefined;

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

      allQuestions.push({
        id: `q-${sequentialNumber}-${crypto.randomUUID()}`,
        number: sequentialNumber,
        questionType: isOpenQuestion ? 'open' : 'closed',
        questionText: (raw.questionText ?? '').trim(),
        options: isOpenQuestion ? [] : normalizedOptions,
        isMultipleChoice: isOpenQuestion
          ? false
          : Boolean(raw.isMultipleChoice || aiVerifiedOptionIds.length > 1),
        hasPdfAnswer,
        pdfMarkedOptionIds,
        aiVerifiedOptionIds,
        officialCorrectOptionIds: aiVerifiedOptionIds,
        pdfOpenAnswer,
        aiOpenAnswer,
        isDisputed,
        explanation: (raw.explanation ?? '').trim() || 'Brak dodatkowego wyjaśnienia.',
        diagramDataUrl,
        sourcePage: sourcePageObj?.pageNumber,
      });
    }

    onPageCompleted?.(batchIdx, [...allQuestions]);
  }

  return allQuestions;
}