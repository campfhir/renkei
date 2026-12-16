/**
 * why: a chat model does not produce image bytes; an image generation model
 * does (the org's rows whose API surface is Images or FLUX, never chat).
 *
 * invariant: the prompt is the person's own message, word for word, so what is
 * drawn is what was asked for. The chat model chooses only the shape and the
 * file's name; a `prompt` it passes is ignored. The one exception is
 * `illustration`, a picture for a document the model is making, where the
 * person asked for the document and their message would make no sense as a
 * prompt; the result then says the picture was drawn from the model's words.
 *
 * invariant: the tool never decides for itself that a message refers to an
 * earlier picture. Only `sourceImage`, named by the chat model, which can see
 * the conversation, makes a call an edit.
 *
 * invariant: the image model is the person's saved preference when the org
 * still offers it. The chat model cannot override it.
 *
 * security: what comes back is untrusted bytes from a remote service, so it is
 * not kept as given: @renkei/document-render rebuilds the image from its pixels
 * (metadata, trailing data and polyglot payloads do not survive). A file that
 * is not the image it claims to be is refused.
 *
 * why: an animation's frames are small (at most GIF_MAX_SIDE on a side) so each
 * costs few tokens. Each frame's prompt is the person's message followed by one
 * line of fixed wording from this tool, never the chat model's. Every frame
 * drawn is counted in the ledger as it is drawn, since each was paid for.
 *
 * why: offered only where the org has somewhere to keep files and an enabled
 * image generation model, so the model is never given a verb that can only
 * fail. Spending money is an act, so the turn asks the person first like any
 * other act tool.
 */

import {
  generateImage as callImagesApi,
  resolveImageModel,
  type ImageModelConfig,
} from '@renkei/agent-llm';
import {
  coverRgba,
  decodePng,
  encodeGif,
  encodePng,
  extensionOf,
  type RgbaImage,
} from '@renkei/document-render';
import {
  drawPicture,
  failureMessage,
  IMAGE_BACKGROUNDS,
  IMAGE_QUALITIES,
  nameForFormat,
  STILL_EXTENSIONS,
} from '@/lib/image/draw';
import { checkFilename, KEPT_LINE } from './file-tools';
import {
  animationSize,
  formatSize,
  GIF_MAX_SIDE,
  IMAGE_TOOL,
  requestedShape,
  sizeLadder,
  type Dimensions,
} from './image-size';
import {
  loadSourceImage,
  type SourceImage,
  type SourceLoad,
  type SourceScope,
} from './image-source';
import { errorResult, textResult, type LocalTool, type LocalToolContext } from './local-tools';
import type { McpToolResult } from '@renkei/mcp-client';
import type { ImageModelChoice } from './models';

export { IMAGE_TOOL };

/**
 * why: several attempts at several sizes, or several frames, each up to the API
 * call's own timeout.
 */
export const IMAGE_TOOL_TIMEOUT_MS = 600_000;
/**
 * vendor: gpt-image's own limit.
 *
 * why: a longer message is refused rather than clipped, because the prompt is
 * the person's.
 */
export const IMAGE_PROMPT_MAX_CHARS = 32_000;

const QUALITIES = IMAGE_QUALITIES;
const BACKGROUNDS = IMAGE_BACKGROUNDS;
/** invariant: a model draws PNG or JPEG. A .gif is an animation of PNG frames. */
const EXTENSIONS = [...STILL_EXTENSIONS, 'gif'] as const;
const DEFAULT_FILENAME = 'image.png';

/** why: enough frames to move, few enough to stay cheap and inside the quota. */
export const GIF_MIN_FRAMES = 2;
export const GIF_MAX_FRAMES = 6;
const GIF_DEFAULT_FRAMES = 4;
/** why: the drawn frames are far apart, so each shows for longer than a video frame would. */
const GIF_MIN_DELAY_MS = 50;
const GIF_MAX_DELAY_MS = 2_000;
const GIF_DEFAULT_DELAY_MS = 300;
/** why: room left in the prompt for the line this tool adds to each frame. */
const FRAME_LINE_RESERVE = 400;

export function frameLine(index: number, count: number): string {
  if (index === 1) {
    return `\n\n(Frame 1 of ${count} of a short looping animation of the above: draw its opening moment, simply composed so the motion reads at a small size.)`;
  }
  const last =
    index === count ? ' This is the last frame: it should lead naturally back into the first.' : '';
  return `\n\n(Frame ${index} of ${count} of a short looping animation of the above. Redraw the given image as the next moment of that motion: change only what moves, and keep the scene, framing, style, colours and characters the same.${last})`;
}

function wholeWithin(value: unknown, min: number, max: number, fallback: number): number | null {
  if (value === undefined || value === null || value === '') return fallback;
  const number = typeof value === 'string' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) {
    return null;
  }
  return number;
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T | undefined {
  return allowed.find((candidate) => candidate === value);
}

export interface ImageToolOptions {
  /** invariant: the first is the default. */
  models: ImageModelChoice[];
  /** invariant: used only while the org still offers it. */
  preferredModelId?: string | null;
  /** why: a seam for tests; the real Images API call by default. */
  generate?: typeof callImagesApi;
  /** why: a seam for tests; real by default. */
  resolve?: (modelConfigId: string) => ReturnType<typeof resolveImageModel>;
  /** why: a seam for tests; real by default. */
  loadSource?: (scope: SourceScope, wanted: string) => Promise<SourceLoad>;
}

export function pickImageModel(
  models: ImageModelChoice[],
  preferredModelId: string | null | undefined
): ImageModelChoice | null {
  return models.find((entry) => entry.id === preferredModelId) ?? models[0] ?? null;
}

/** invariant: null when the org has no image generation model. */
export function imageGenerationTool(options: ImageToolOptions): LocalTool | null {
  const { models } = options;
  if (models.length === 0) return null;
  const generate = options.generate ?? callImagesApi;
  const resolve = options.resolve ?? ((modelConfigId: string) => resolveImageModel(modelConfigId));
  const loadSource = options.loadSource ?? loadSourceImage;

  /**
   * why: the size that worked for frame 1 is the only one asked for after it,
   * so a model that will not draw small is not retried down the ladder on every
   * frame.
   */
  async function animate(job: {
    prompt: string;
    filename: string;
    size: Dimensions;
    frames: number;
    delayMs: number;
    quality: (typeof QUALITIES)[number];
    config: ImageModelConfig;
    label: string;
    source: SourceImage | null;
    context: LocalToolContext;
  }): Promise<McpToolResult> {
    const { config, context } = job;
    let ladder = sizeLadder(job.size, config.surface !== 'flux');
    const kept: RgbaImage[] = [];
    let previous = job.source;
    for (let index = 1; index <= job.frames; index++) {
      const tried: string[] = [];
      let made: Awaited<ReturnType<typeof generate>> | null = null;
      for (const size of ladder) {
        tried.push(size ?? 'auto');
        made = await generate(config, {
          prompt: job.prompt + frameLine(index, job.frames),
          ...(size ? { size } : {}),
          quality: job.quality,
          // why: frames are decoded to pixels here, and PNG is the format that
          // can be.
          outputFormat: 'png',
          ...(previous ? { image: previous } : {}),
          ...(context.signal ? { signal: context.signal } : {}),
        });
        if (made.ok) {
          ladder = [size];
          break;
        }
        if (made.err.type !== 'invalid_request') break;
      }
      const progress = index > 1 ? ` Frame ${index} of ${job.frames} failed; no GIF was kept.` : '';
      if (!made) return errorResult('Image generation did not run.');
      if (!made.ok) {
        return errorResult(
          failureMessage(
            made.err.type,
            made.err.message,
            tried.join(', '),
            previous !== null ? 'sourceImage' : null
          ) + progress
        );
      }
      const pixels =
        made.val.mediaType === 'image/png'
          ? decodePng(made.val.bytes)
          : {
              ok: false as const,
              reason: 'it answered a JPEG, and a GIF is made from PNG frames.',
            };
      if (!pixels.ok) {
        return errorResult(
          `The image model returned a frame that could not be used, so no GIF was kept: ${pixels.reason}`
        );
      }
      // why: each frame was paid for, so it is counted whether or not the GIF
      // is finished.
      if (context.recordImageUsage) {
        await context.recordImageUsage({
          surface: config.surface ?? 'images',
          provider: 'openai',
          model: config.model,
          imageBytes: made.val.bytes.byteLength,
          width: pixels.image.width,
          height: pixels.image.height,
          inputTokens: made.val.usage?.inputTokens ?? 0,
          outputTokens: made.val.usage?.outputTokens ?? 0,
        });
      }
      // why: a frame drawn in another shape (a size fallback) is trimmed to the
      // one asked for, not stretched.
      const frame = coverRgba(pixels.image, job.size.width, job.size.height);
      kept.push(frame);
      // why: the next frame starts from this one, small: fewer input tokens,
      // the same picture.
      previous = {
        bytes: encodePng(frame),
        mediaType: 'image/png',
        filename: `frame-${index}.png`,
      };
    }

    const gif = encodeGif(kept, { delayMs: job.delayMs });
    const drawn = formatSize(job.size);
    return textResult(
      `Generated ${job.filename} with ${job.label} (image/gif, a looping animation of ${kept.length} frames at ${drawn} px, ${job.delayMs} ms each, ${gif.byteLength} bytes)${job.source ? `, built on ${job.source.filename}` : ''}. ${KEPT_LINE}`,
      {
        renkeiDocuments: [
          { mediaType: 'image/gif', dataBase64: gif.toString('base64'), title: job.filename },
        ],
        renkeiDocumentsShown: false,
      }
    );
  }

  return {
    def: {
      name: IMAGE_TOOL,
      description:
        'Generate an image for the person to keep: a picture, illustration, logo, icon, photo-style render, ' +
        'texture, or any scene described in words. You cannot draw pixels yourself, so whenever the person ' +
        'asks for an image call this rather than saying it is not possible. The image model is given the ' +
        'person’s own message exactly as they wrote it — you do not write or change the prompt, so just call ' +
        'this with the shape you think suits what they asked for. The result appears inline in the chat and ' +
        'under its Artifacts as a PNG or JPEG — or, with a .gif filename, as a short looping animated GIF ' +
        `of a few small frames (at most ${GIF_MAX_SIDE}px a side) when the person asks for a GIF or an animation. ` +
        'Choose the shape yourself: size as pixels (1024x1024 square, ' +
        '1024x1536 portrait, 1536x1024 landscape, or another WIDTHxHEIGHT such as 1792x1024) or aspectRatio ' +
        '(16:9, 4:3, 9:16, …) — a size the image model does not support is automatically retried at the ' +
        'nearest one it does. When the person’s message builds on a picture already in this chat — ' +
        '“make it bluer”, “same bear but in winter”, “add a hat” — set sourceImage to that picture’s ' +
        'filename (or "last" for the one most recently drawn) so the image model changes that picture ' +
        'instead of starting over; leave it out for a brand-new picture. For a chart, graph or flowchart use chat_write_chart (it is exact); for a ' +
        'document use chat_write_file. The one picture you describe yourself is an illustration for a ' +
        'document you are making (a cover, a figure, a picture for a slide) when the person asked for ' +
        'the document rather than the picture: put your description in illustration, and leave it out ' +
        'in every other case. Each call makes one image (a .gif, one per frame) and may take up to a minute each; image generation ' +
        'has a low per-minute quota, so do not call it in a burst. Describe the result in a sentence.',
      inputSchema: {
        type: 'object',
        properties: {
          filename: {
            type: 'string',
            description: `The name to save as; the extension picks the format (.png or .jpg, or .gif for an animation). A name, not a path. Default: ${DEFAULT_FILENAME}.`,
          },
          frames: {
            type: 'integer',
            minimum: GIF_MIN_FRAMES,
            maximum: GIF_MAX_FRAMES,
            description: `.gif only: how many frames the animation has (${GIF_MIN_FRAMES}–${GIF_MAX_FRAMES}). Each frame is a separate picture the image model draws, so fewer is faster and cheaper. Default: ${GIF_DEFAULT_FRAMES}.`,
          },
          frameDelayMs: {
            type: 'integer',
            minimum: GIF_MIN_DELAY_MS,
            maximum: GIF_MAX_DELAY_MS,
            description: `.gif only: how long each frame shows, in milliseconds. Default: ${GIF_DEFAULT_DELAY_MS}.`,
          },
          illustration: {
            type: 'string',
            description:
              'ONLY for a picture that will go inside a document you are making — a cover, a figure, a ' +
              'picture for a slide — when the person asked for the document, not the picture: describe the ' +
              'picture here, in detail, as the image model should draw it. Leave it out whenever the person ' +
              'asked for a picture: their own message is then sent word for word, and nothing you write here ' +
              'replaces it.',
          },
          sourceImage: {
            type: 'string',
            description:
              'An earlier PNG or JPEG in this chat to start from — its filename, or "last" for the picture most recently drawn. Set it when the person’s message refers to that picture (“make it bluer”); omit it to draw something new. The size of the result follows that picture unless you set size or aspectRatio.',
          },
          size: {
            type: 'string',
            description:
              'The picture’s size in pixels as WIDTHxHEIGHT (1024x1024, 1536x1024, 1792x1024, …), or auto to let the image model choose. Overrides aspectRatio.',
          },
          aspectRatio: {
            type: 'string',
            description:
              'The picture’s shape as width:height (1:1, 3:2, 16:9, 9:16, …); the size in pixels is worked out for you. Use this when you know the shape but not the pixels.',
          },
          quality: {
            type: 'string',
            enum: [...QUALITIES],
            description:
              'low is fastest and cheapest; high is the most detailed. Default: the model’s own (low for a .gif’s frames). Ignored by models without a quality setting (FLUX).',
          },
          background: {
            type: 'string',
            enum: [...BACKGROUNDS],
            description:
              'transparent gives a PNG with a transparent background (a logo, a sticker). Ignored by models that cannot (FLUX).',
          },
        },
        required: [],
      },
    },
    timeoutMs: IMAGE_TOOL_TIMEOUT_MS,
    async execute(input, context) {
      // invariant: the person's words, untouched; that is the point of not
      // taking a prompt. The one exception is an illustration for a document
      // the model is making, which it describes itself, and the result says so.
      const illustration = typeof input.illustration === 'string' ? input.illustration.trim() : '';
      const prompt = illustration || (context.userPrompt ?? '').trim();
      if (!prompt) {
        return errorResult(
          'There is no message from the person to draw from. Ask them what image they want.'
        );
      }
      const animated = typeof input.filename === 'string' && /\.gif\s*$/i.test(input.filename);
      const promptLimit = IMAGE_PROMPT_MAX_CHARS - (animated ? FRAME_LINE_RESERVE : 0);
      if (prompt.length > promptLimit) {
        return errorResult(
          illustration
            ? `Your description is ${prompt.length} characters; an image prompt can be at most ${promptLimit}. Describe the picture more briefly.`
            : `The person’s message is ${prompt.length} characters; an image prompt can be at most ${promptLimit}. Ask them for a shorter description.`
        );
      }
      const described = illustration
        ? ' Drawn from your own description, as an illustration for a document — not from the person’s words; say so when you mention it.'
        : '';
      const name = checkFilename(
        typeof input.filename === 'string' && input.filename.trim()
          ? input.filename
          : DEFAULT_FILENAME
      );
      if (!name.ok) return errorResult(name.reason);
      const extension = oneOf(EXTENSIONS, extensionOf(name.filename) ?? '');
      if (!extension) {
        return errorResult('filename must end in .png, .jpg or .jpeg — or .gif for an animation.');
      }
      const frames = wholeWithin(input.frames, GIF_MIN_FRAMES, GIF_MAX_FRAMES, GIF_DEFAULT_FRAMES);
      const delayMs = wholeWithin(
        input.frameDelayMs,
        GIF_MIN_DELAY_MS,
        GIF_MAX_DELAY_MS,
        GIF_DEFAULT_DELAY_MS
      );
      if (extension === 'gif' && frames === null) {
        return errorResult(
          `frames must be a whole number from ${GIF_MIN_FRAMES} to ${GIF_MAX_FRAMES}.`
        );
      }
      if (extension === 'gif' && delayMs === null) {
        return errorResult(
          `frameDelayMs must be a whole number of milliseconds from ${GIF_MIN_DELAY_MS} to ${GIF_MAX_DELAY_MS}.`
        );
      }
      const shape = requestedShape(input);
      if (!shape.ok) return errorResult(shape.reason);
      const background = oneOf(BACKGROUNDS, input.background);
      if (background === 'transparent' && extension !== 'png') {
        return errorResult('A transparent background needs a .png filename.');
      }

      const choice = pickImageModel(models, options.preferredModelId);
      if (!choice) return errorResult('No image model is available.');
      const resolved = await resolve(choice.id);
      if (!resolved.ok || resolved.val.modelConfigId !== choice.id) {
        return errorResult(
          `The image model "${choice.label}" cannot be used right now (it is disabled or its configuration is incomplete). Tell the person to ask an administrator.`
        );
      }
      const config = resolved.val.config;

      // why: the source picture is found before anything is spent.
      const wantedSource = typeof input.sourceImage === 'string' ? input.sourceImage.trim() : null;
      let source: Extract<SourceLoad, { ok: true }>['image'] | null = null;
      if (wantedSource !== null && wantedSource !== '') {
        const loaded = await loadSource(
          {
            subject: context.subject,
            chatId: context.chatId,
            cipher: context.cipher,
            spaceId: context.spaceId,
          },
          wantedSource
        );
        if (!loaded.ok) return errorResult(loaded.reason);
        source = loaded.image;
      }

      if (extension === 'gif') {
        return animate({
          prompt,
          filename: name.filename,
          size: animationSize(shape.size),
          frames: frames ?? GIF_DEFAULT_FRAMES,
          delayMs: delayMs ?? GIF_DEFAULT_DELAY_MS,
          quality: oneOf(QUALITIES, input.quality) ?? 'low',
          config,
          label: choice.label,
          source,
          context,
        });
      }

      const drawn = await drawPicture(generate, {
        config,
        prompt,
        size: shape.size,
        extension,
        quality: oneOf(QUALITIES, input.quality),
        background,
        source,
        sourceInputName: 'sourceImage',
        signal: context.signal,
      });
      if (!drawn.ok) return errorResult(drawn.message);
      const { picture } = drawn;
      // vendor: FLUX answers PNG whatever is asked, so the file is named by
      // what came back.
      const kept = nameForFormat(name.filename, picture.extension);
      // why: counted once it is kept; a refused or failed call drew nothing.
      if (context.recordImageUsage) {
        await context.recordImageUsage({
          surface: config.surface ?? 'images',
          provider: 'openai',
          model: config.model,
          imageBytes: picture.bytes.byteLength,
          width: picture.width,
          height: picture.height,
          inputTokens: picture.usage?.inputTokens ?? 0,
          outputTokens: picture.usage?.outputTokens ?? 0,
        });
      }
      const size =
        picture.width && picture.height
          ? `${formatSize({ width: picture.width, height: picture.height })} px, `
          : '';
      const notes = picture.notes.map((note) => ` ${note}`).join('');
      return textResult(
        `Generated ${kept.filename} with ${choice.label} (${picture.mediaType}, ${size}${picture.bytes.byteLength} bytes)${source ? `, built on ${source.filename}` : ''}.${notes}${kept.renamed}${described} ${KEPT_LINE}`,
        {
          renkeiDocuments: [
            {
              mediaType: picture.mediaType,
              dataBase64: picture.bytes.toString('base64'),
              title: kept.filename,
            },
          ],
          // why: the model asked for it by shape; it does not need the pixels
          // back.
          renkeiDocumentsShown: false,
        }
      );
    },
  };
}
