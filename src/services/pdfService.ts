import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { BoundingBox } from '../types/quiz';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPdfPage {
  pageNumber: number;
  canvas: HTMLCanvasElement;
  base64Image: string;
  mimeType: 'image/jpeg';
}

const MAX_RENDER_WIDTH = 2200;
const BASE_RENDER_SCALE = 2.0;

export async function renderPdfPages(
  file: File,
  onProgress?: (rendered: number, total: number) => void,
): Promise<RenderedPdfPage[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const renderedPages: RenderedPdfPage[] = [];

  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetScale =
      baseViewport.width * BASE_RENDER_SCALE > MAX_RENDER_WIDTH
        ? MAX_RENDER_WIDTH / baseViewport.width
        : BASE_RENDER_SCALE;

    const viewport = page.getViewport({ scale: targetScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error(`Nie udało się utworzyć kontekstu 2D dla strony ${pageNumber}.`);
    }

    // Fill white background before rendering transparent PDF layers
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      canvasContext: context,
      viewport,
    }).promise;

    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const base64Image = dataUrl.split(',')[1] ?? '';

    renderedPages.push({
      pageNumber,
      canvas,
      base64Image,
      mimeType: 'image/jpeg',
    });

    onProgress?.(pageNumber, totalPages);
  }

  return renderedPages;
}

export function cropDiagramFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  bbox: BoundingBox,
): string | undefined {
  if (bbox.length !== 4) return undefined;

  const [rawYMin, rawXMin, rawYMax, rawXMax] = bbox;
  const ymin = Math.max(0, Math.min(1000, rawYMin));
  const xmin = Math.max(0, Math.min(1000, rawXMin));
  const ymax = Math.max(0, Math.min(1000, rawYMax));
  const xmax = Math.max(0, Math.min(1000, rawXMax));

  if (ymax <= ymin || xmax <= xmin) return undefined;

  const padPx = 8;
  const sx = Math.max(0, Math.floor((xmin / 1000) * sourceCanvas.width) - padPx);
  const sy = Math.max(0, Math.floor((ymin / 1000) * sourceCanvas.height) - padPx);
  const ex = Math.min(
    sourceCanvas.width,
    Math.ceil((xmax / 1000) * sourceCanvas.width) + padPx,
  );
  const ey = Math.min(
    sourceCanvas.height,
    Math.ceil((ymax / 1000) * sourceCanvas.height) + padPx,
  );

  const cropWidth = ex - sx;
  const cropHeight = ey - sy;

  if (cropWidth < 20 || cropHeight < 20) return undefined;

  const offscreen = document.createElement('canvas');
  offscreen.width = cropWidth;
  offscreen.height = cropHeight;

  const ctx = offscreen.getContext('2d');
  if (!ctx) return undefined;

  ctx.drawImage(
    sourceCanvas,
    sx,
    sy,
    cropWidth,
    cropHeight,
    0,
    0,
    cropWidth,
    cropHeight,
  );

  const webpUrl = offscreen.toDataURL('image/webp', 0.85);
  if (webpUrl.startsWith('data:image/webp')) {
    return webpUrl;
  }
  return offscreen.toDataURL('image/jpeg', 0.85);
}
