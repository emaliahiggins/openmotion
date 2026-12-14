import { Readable } from 'node:stream';
import {
  MAX_MEDIA_BYTES,
  ProviderError,
  providerOrigin,
  publicProviderFetch,
  readCappedText,
  streamMedia,
  type Fetcher,
} from '../../gateway/network.ts';
import type { Modality, Model } from '../../shared/gateway.ts';
import {
  GatewayError,
  buildGatewayPollError,
  normalizeGatewayErrorMessage,
  type GatewayBillingSummary,
  type GatewayCallContext,
  type GatewaySubmitInput,
  type GatewayTaskOutput,
  type GatewayTaskPollResult,
  type PlatformModelGateway,
} from './model-gateway.ts';
import type { ModelCatalogCache } from './opendesign-adapter.ts';

const DEFAULT_HTTP_REFERER = 'https://github.com/nexu-io/openmotion';
const DEFAULT_APP_TITLE = 'OpenMotion';
const MODEL_CACHE_TTL_SEC = 300;
const MAX_JSON_BYTES = 16 * 1024 * 1024;
const MAX_REF_IMAGE_BYTES = 20 * 1024 * 1024;
const VALID_MODEL_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,179}$/;

const CATALOG_TIMEOUT_MS = 15_000;
const SYNC_GENERATE_TIMEOUT_MS = 120_000;
const VIDEO_OP_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;

const MAX_STORED_REFS = 64;
const REF_TTL_MS = 15 * 60_000;
const MAX_SYNC_TASKS = 32;
const SYNC_TASK_TTL_MS = 10 * 60_000;
const MAX_JOB_TRACKING = 512;

export interface OpenRouterGatewayOptions {
  apiUrl: string;
  apiKey: string;
  httpReferer?: string;
  appTitle?: string;
  maxRefImageBytes?: number;
  fetcher?: Fetcher;
  mediaStreamer?: (url: string, init: RequestInit) => Promise<Response>;
  cache?: ModelCatalogCache;
}

interface SyncTaskRecord {
  remoteTaskId: string;
  modality: Modality;
  status: 'succeeded' | 'failed';
  outputs?: GatewayTaskOutput[];
  errorCode?: string;
  errorMessage?: string;
  createdAt: number;
}

interface StoredRef {
  dataUri: string;
  mimeType: string;
  createdAt: number;
}

async function readCappedBuffer(response: Response, maxBytes: number): Promise<Buffer> {
  const contentLength = response.headers.get('content-length');
  const declaredLen = contentLength ? Number(contentLength) : NaN;
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await response.body?.cancel();
    throw new GatewayError('provider_error', 'OpenRouter media output exceeded size limit', { status: 413 });
  }
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new GatewayError('provider_error', 'OpenRouter media output exceeded size limit', { status: 413 });
    }
    return buf;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new GatewayError('provider_error', 'OpenRouter media output exceeded size limit', { status: 413 });
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  return items.length > 0 ? items : undefined;
}

function withDeadline(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function normalizeImageCapabilities(row: Record<string, unknown>): Record<string, unknown> | undefined {
  const params = asRecord(row.supported_parameters);
  if (!params) return undefined;
  const caps: Record<string, unknown> = {};
  const aspectRatios = stringList(asRecord(params.aspect_ratio)?.values);
  const resolutions = stringList(asRecord(params.resolution)?.values);
  const sizes = stringList(asRecord(params.size)?.values);
  const quality = stringList(asRecord(params.quality)?.values);
  if (aspectRatios && resolutions) {
    const profiles = aspectRatios.flatMap((aspect_ratio) =>
      resolutions.map((resolution) => ({ aspect_ratio, resolution })),
    );
    caps.profiles = {
      generations: {
        profiles,
        default: profiles[0],
      },
    };
  } else if (resolutions ?? sizes) {
    caps.sizes = resolutions ?? sizes;
  }
  if (quality) caps.quality = quality;
  const maxRefs = asRecord(params.input_references)?.max;
  if (typeof maxRefs === 'number' && Number.isInteger(maxRefs) && maxRefs > 0) {
    caps.edits = true;
    caps.max_input_images = maxRefs;
  }
  return Object.keys(caps).length > 0 ? caps : undefined;
}

function normalizeVideoCapabilities(row: Record<string, unknown>): Record<string, unknown> | undefined {
  const caps: Record<string, unknown> = {};
  const aspectRatios = stringList(row.supported_aspect_ratios);
  if (aspectRatios) caps.ratios = aspectRatios;
  const resolutions = stringList(row.supported_resolutions);
  if (resolutions) caps.resolutions = resolutions;
  const durations = Array.isArray(row.supported_durations)
    ? row.supported_durations.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d > 0)
    : undefined;
  if (durations && durations.length > 0) {
    caps.durations = durations;
  }
  if (row.generate_audio === true) {
    caps.audio = { values: ['on', 'off'], default: 'on' };
  }

  let frameRoles: string[] | undefined;
  if (Array.isArray(row.supported_frame_images)) {
    frameRoles = stringList(row.supported_frame_images);
  } else {
    const frameObj = asRecord(row.supported_frame_images);
    if (frameObj) {
      const enabled = Object.entries(frameObj)
        .filter(([, val]) => Boolean(val))
        .map(([key]) => key);
      if (enabled.length > 0) frameRoles = enabled;
    }
  }
  if (frameRoles) {
    caps.frame_roles = frameRoles;
  }

  const explicitMaxRefs =
    typeof row.max_input_images === 'number' && Number.isInteger(row.max_input_images) && row.max_input_images > 0
      ? row.max_input_images
      : asRecord(asRecord(row.supported_parameters)?.input_references)?.max;
  if (typeof explicitMaxRefs === 'number' && Number.isInteger(explicitMaxRefs) && explicitMaxRefs > 0) {
    caps.max_input_images = explicitMaxRefs;
  } else if (frameRoles && frameRoles.length > 0) {
    caps.max_input_images = frameRoles.length;
  }

  return Object.keys(caps).length > 0 ? caps : undefined;
}

function normalizeSpeechCapabilities(row: Record<string, unknown>): Record<string, unknown> | undefined {
  const caps: Record<string, unknown> = {};
  let voices = stringList(row.voices);

  if (!voices) {
    const directParamVoices = stringList(asRecord(asRecord(row.supported_parameters)?.voice)?.values);
    if (directParamVoices) voices = directParamVoices;
  }

  if (!voices && Array.isArray(row.output_modalities)) {
    const collected: string[] = [];
    for (const entry of row.output_modalities) {
      const rec = asRecord(entry);
      const modalVoices = stringList(asRecord(asRecord(rec?.supported_parameters)?.voice)?.values);
      if (modalVoices) {
        for (const v of modalVoices) {
          if (!collected.includes(v)) collected.push(v);
        }
      }
    }
    if (collected.length > 0) voices = collected;
  }

  if (voices) {
    caps.voices = voices;
    caps.default_voice = voices[0];
  }
  return Object.keys(caps).length > 0 ? caps : undefined;
}

function mapErrorCode(status: number, bodyText: string): { code: string; retryable: boolean } {
  if (status === 401) return { code: 'unauthorized', retryable: false };
  if (status === 402) return { code: 'insufficient_balance', retryable: false };
  if (status === 403) return { code: 'forbidden_api_key', retryable: false };
  if (status === 400 || status === 422) return { code: 'invalid_request', retryable: false };
  if (status === 429) return { code: 'rate_limited', retryable: false };
  if (status >= 500) return { code: 'request_state_unknown', retryable: false };
  if (bodyText.toLowerCase().includes('balance') || bodyText.toLowerCase().includes('credit')) {
    return { code: 'insufficient_balance', retryable: false };
  }
  return { code: 'provider_error', retryable: false };
}

export class OpenRouterModelGateway implements PlatformModelGateway {
  readonly providerId = 'opendesign' as const;
  readonly mode = 'openrouter' as const;

  private readonly apiUrl: string;
  private readonly apiOrigin: string;
  private readonly apiKey: string;
  private readonly httpReferer: string;
  private readonly appTitle: string;
  private readonly maxRefImageBytes: number;
  private readonly fetcher: Fetcher;
  private readonly mediaStreamer: (url: string, init: RequestInit) => Promise<Response>;
  private readonly cache?: ModelCatalogCache;

  private memModels: { expiresAt: number; models: Model[] } | null = null;
  private readonly refs = new Map<string, StoredRef>();
  private readonly jobToTask = new Map<string, string>();
  private readonly syncTasks = new Map<string, SyncTaskRecord>();
  private refCounter = 0;

  constructor(options: OpenRouterGatewayOptions) {
    this.apiUrl = options.apiUrl.replace(/\/+$/, '');
    const url = new URL(this.apiUrl);
    this.apiOrigin = providerOrigin(url.origin);
    if (url.username || url.password || url.search || url.hash) throw new Error('Invalid OpenRouter API URL');
    this.apiKey = options.apiKey;
    this.httpReferer = options.httpReferer || DEFAULT_HTTP_REFERER;
    this.appTitle = options.appTitle || DEFAULT_APP_TITLE;
    this.maxRefImageBytes = options.maxRefImageBytes ?? MAX_REF_IMAGE_BYTES;
    this.fetcher = options.fetcher ?? publicProviderFetch;
    this.mediaStreamer = options.mediaStreamer ?? ((url, init) => streamMedia(url, init));
    this.cache = options.cache;
  }

  private attributionHeaders(): Record<string, string> {
    return {
      'HTTP-Referer': this.httpReferer,
      'X-Title': this.appTitle,
      'X-OpenRouter-Title': this.appTitle,
    };
  }

  private authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      ...this.attributionHeaders(),
      ...extra,
    };
  }

  private pruneRefs(): void {
    const now = Date.now();
    for (const [id, entry] of this.refs.entries()) {
      if (now - entry.createdAt > REF_TTL_MS) {
        this.refs.delete(id);
      }
    }
    while (this.refs.size >= MAX_STORED_REFS) {
      const oldest = this.refs.keys().next().value;
      if (oldest === undefined) break;
      this.refs.delete(oldest);
    }
  }

  private recordJobTask(jobId: string, remoteTaskId: string): void {
    if (this.jobToTask.has(jobId)) {
      this.jobToTask.delete(jobId);
    }
    this.jobToTask.set(jobId, remoteTaskId);
    while (this.jobToTask.size > MAX_JOB_TRACKING) {
      const oldest = this.jobToTask.keys().next().value;
      if (oldest === undefined) break;
      this.jobToTask.delete(oldest);
    }
  }

  private recordSyncTask(record: Omit<SyncTaskRecord, 'createdAt'>): void {
    const now = Date.now();
    for (const [id, entry] of this.syncTasks.entries()) {
      if (now - entry.createdAt > SYNC_TASK_TTL_MS) {
        this.syncTasks.delete(id);
      }
    }
    while (this.syncTasks.size >= MAX_SYNC_TASKS) {
      const oldest = this.syncTasks.keys().next().value;
      if (oldest === undefined) break;
      this.syncTasks.delete(oldest);
    }
    this.syncTasks.set(record.remoteTaskId, { ...record, createdAt: now });
  }

  private async fetchJson<T>(
    url: string,
    init: RequestInit,
    ctx: GatewayCallContext,
    timeoutMs: number,
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetcher(url, {
        ...init,
        redirect: 'error',
        signal: withDeadline(ctx.signal, timeoutMs),
      });
    } catch (err) {
      if (err instanceof ProviderError) {
        throw new GatewayError('provider_error', 'OpenRouter request rejected by transport policy', {
          status: err.status,
        });
      }
      throw new GatewayError(
        'request_state_unknown',
        'OpenRouter network request failed; inspect the original request before retrying',
        { outcomeUnknown: true },
      );
    }

    const text = await readCappedText(response, MAX_JSON_BYTES);
    if (!response.ok) {
      const mapped = mapErrorCode(response.status, text);
      throw new GatewayError(mapped.code, normalizeGatewayErrorMessage(mapped.code, response.status), {
        status: response.status,
        retryable: mapped.retryable,
      });
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new GatewayError('provider_error', 'Invalid JSON response from OpenRouter', {
        status: response.status,
      });
    }
  }

  async getBillingSummary(): Promise<GatewayBillingSummary> {
    return {
      plan: 'Deployment OpenRouter key',
      mediaEntitlement: 'included',
      unavailable: false,
    };
  }

  async listMediaModels(ctx: GatewayCallContext, options?: { refresh?: boolean }): Promise<Model[]> {
    const cacheKey = `om:openrouter:models`;
    if (!options?.refresh) {
      if (this.memModels && Date.now() < this.memModels.expiresAt) {
        return this.memModels.models;
      }
      if (this.cache) {
        const cached = await this.cache.get(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached) as Model[];
          this.memModels = { expiresAt: Date.now() + MODEL_CACHE_TTL_SEC * 1000, models: parsed };
          return parsed;
        }
      }
    }

    const [imgRes, vidRes, ttsRes] = await Promise.all([
      this.fetchJson<{ data?: Array<Record<string, unknown>> }>(
        `${this.apiUrl}/images/models`,
        { method: 'GET', headers: this.authHeaders() },
        ctx,
        CATALOG_TIMEOUT_MS,
      ),
      this.fetchJson<{ data?: Array<Record<string, unknown>> }>(
        `${this.apiUrl}/videos/models`,
        { method: 'GET', headers: this.authHeaders() },
        ctx,
        CATALOG_TIMEOUT_MS,
      ),
      this.fetchJson<{ data?: Array<Record<string, unknown>> }>(
        `${this.apiUrl}/audio/speech/models`,
        { method: 'GET', headers: this.authHeaders() },
        ctx,
        CATALOG_TIMEOUT_MS,
      ),
    ]);

    const models: Model[] = [];

    for (const row of imgRes.data ?? []) {
      const slug = typeof row.id === 'string' ? row.id : '';
      if (!slug) continue;
      const nativeOptions = normalizeImageCapabilities(row);
      const maxInputImages =
        typeof nativeOptions?.max_input_images === 'number' ? nativeOptions.max_input_images : undefined;
      models.push({
        id: `opendesign:${slug}`,
        modelId: slug,
        provider: 'opendesign',
        modality: 'image',
        mode: 'text-to-image',
        source: 'live',
        label: typeof row.name === 'string' && row.name ? row.name : slug,
        ...(nativeOptions ? { nativeOptions } : {}),
        ...(maxInputImages ? { supportsImageReference: true, maxInputImages } : {}),
      });
    }

    for (const row of vidRes.data ?? []) {
      const slug = typeof row.id === 'string' ? row.id : '';
      if (!slug) continue;
      const nativeOptions = normalizeVideoCapabilities(row);
      const maxInputImages =
        typeof nativeOptions?.max_input_images === 'number' ? nativeOptions.max_input_images : undefined;
      models.push({
        id: `opendesign:${slug}`,
        modelId: slug,
        provider: 'opendesign',
        modality: 'video',
        mode: 'text-to-video',
        source: 'live',
        label: typeof row.name === 'string' && row.name ? row.name : slug,
        ...(nativeOptions ? { nativeOptions } : {}),
        ...(maxInputImages ? { maxInputImages } : {}),
      });
    }

    for (const row of ttsRes.data ?? []) {
      const slug = typeof row.id === 'string' ? row.id : '';
      if (!slug) continue;
      const nativeOptions = normalizeSpeechCapabilities(row);
      models.push({
        id: `opendesign:${slug}`,
        modelId: slug,
        provider: 'opendesign',
        modality: 'audio',
        mode: 'text-to-speech',
        source: 'live',
        label: typeof row.name === 'string' && row.name ? row.name : slug,
        ...(nativeOptions ? { nativeOptions } : {}),
      });
    }

    this.memModels = { expiresAt: Date.now() + MODEL_CACHE_TTL_SEC * 1000, models };
    if (this.cache) {
      await this.cache.set(cacheKey, JSON.stringify(models), MODEL_CACHE_TTL_SEC);
    }
    return models;
  }

  async uploadReference(
    _ctx: GatewayCallContext,
    input: { bytes: Buffer; mimeType: string; idempotencyKey: string },
  ): Promise<{ remoteAssetId: string }> {
    if (input.bytes.byteLength > this.maxRefImageBytes) {
      throw new GatewayError('asset_too_large', undefined, { status: 413 });
    }
    this.pruneRefs();
    const id = `or-ref-${++this.refCounter}`;
    this.refs.set(id, {
      dataUri: `data:${input.mimeType};base64,${input.bytes.toString('base64')}`,
      mimeType: input.mimeType,
      createdAt: Date.now(),
    });
    return { remoteAssetId: id };
  }

  async submitTask(ctx: GatewayCallContext, input: GatewaySubmitInput): Promise<{ remoteTaskId: string }> {
    if (!VALID_MODEL_ID_REGEX.test(input.modelId)) {
      throw new GatewayError('invalid_request', `Invalid OpenRouter model ID: ${input.modelId}`, {
        status: 400,
      });
    }

    const existing = this.jobToTask.get(input.jobId);
    if (existing) {
      for (const item of input.inputs) this.refs.delete(item.remoteAssetId);
      return { remoteTaskId: existing };
    }

    if (input.modality === 'image') {
      const remoteTaskId = `or-img-${input.jobId}`;
      this.recordJobTask(input.jobId, remoteTaskId);

      const refs: StoredRef[] = [];
      try {
        for (const item of input.inputs) {
          const ref = this.refs.get(item.remoteAssetId);
          if (!ref) {
            throw new GatewayError('invalid_request', 'Uploaded reference image is missing or expired.', {
              status: 400,
            });
          }
          refs.push(ref);
        }
      } finally {
        for (const item of input.inputs) this.refs.delete(item.remoteAssetId);
      }

      const body: Record<string, unknown> = {
        model: input.modelId,
        prompt: input.prompt,
        n: 1,
      };
      const ratio =
        typeof input.parameters.aspect_ratio === 'string'
          ? input.parameters.aspect_ratio
          : typeof input.parameters.ratio === 'string'
            ? input.parameters.ratio
            : undefined;
      if (ratio) {
        body.aspect_ratio = ratio;
      }
      if (typeof input.parameters.resolution === 'string') {
        body.resolution = input.parameters.resolution;
      }
      if (typeof input.parameters.size === 'string') {
        body.size = input.parameters.size;
      }
      if (typeof input.parameters.quality === 'string') {
        body.quality = input.parameters.quality;
      }
      if (refs.length > 0) {
        body.input_references = refs.map((r) => ({
          type: 'image_url',
          image_url: { url: r.dataUri },
        }));
      }

      try {
        const res = await this.fetchJson<{ data?: Array<{ b64_json?: string; url?: string; media_type?: string }> }>(
          `${this.apiUrl}/images`,
          {
            method: 'POST',
            headers: this.authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(body),
          },
          ctx,
          SYNC_GENERATE_TIMEOUT_MS,
        );
        const first = res.data?.[0];
        if (first?.b64_json) {
          const buf = Buffer.from(first.b64_json, 'base64');
          if (buf.byteLength > MAX_MEDIA_BYTES) {
            this.recordSyncTask({
              remoteTaskId,
              modality: 'image',
              status: 'failed',
              errorCode: 'provider_error',
              errorMessage: 'OpenRouter returned an image exceeding size limits',
            });
          } else {
            this.recordSyncTask({
              remoteTaskId,
              modality: 'image',
              status: 'succeeded',
              outputs: [{ inlineBytes: buf, mimeType: first.media_type ?? 'image/png' }],
            });
          }
        } else if (first?.url) {
          this.recordSyncTask({
            remoteTaskId,
            modality: 'image',
            status: 'succeeded',
            outputs: [{ downloadUrl: first.url, mimeType: first.media_type ?? 'image/png' }],
          });
        } else {
          this.recordSyncTask({
            remoteTaskId,
            modality: 'image',
            status: 'failed',
            errorCode: 'provider_error',
            errorMessage: 'OpenRouter returned no image output',
          });
        }
      } catch (err) {
        const code = err instanceof GatewayError ? err.code : 'request_state_unknown';
        this.recordSyncTask({
          remoteTaskId,
          modality: 'image',
          status: 'failed',
          errorCode: code,
          errorMessage: err instanceof Error ? err.message : 'OpenRouter image request failed',
        });
      }
      return { remoteTaskId };
    }

    if (input.modality === 'audio') {
      if (input.mode !== 'text-to-speech') {
        throw new GatewayError(
          'invalid_request',
          'OpenRouter mode supports text-to-speech only; music generation is not available.',
          { status: 400 },
        );
      }
      const voice = typeof input.parameters.voice === 'string' ? input.parameters.voice.trim() : '';
      if (!voice) {
        throw new GatewayError('invalid_request', 'Speech generation requires parameters.voice.', {
          status: 400,
        });
      }

      const remoteTaskId = `or-tts-${input.jobId}`;
      this.recordJobTask(input.jobId, remoteTaskId);

      try {
        const response = await this.fetcher(`${this.apiUrl}/audio/speech`, {
          method: 'POST',
          headers: this.authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            model: input.modelId,
            input: input.prompt,
            voice,
            response_format: 'mp3',
          }),
          signal: withDeadline(ctx.signal, SYNC_GENERATE_TIMEOUT_MS),
          redirect: 'error',
        });
        if (!response.ok) {
          const text = await readCappedText(response, MAX_JSON_BYTES);
          const mapped = mapErrorCode(response.status, text);
          this.recordSyncTask({
            remoteTaskId,
            modality: 'audio',
            status: 'failed',
            errorCode: mapped.code,
            errorMessage: normalizeGatewayErrorMessage(mapped.code, response.status),
          });
        } else {
          const bytes = await readCappedBuffer(response, MAX_MEDIA_BYTES);
          this.recordSyncTask({
            remoteTaskId,
            modality: 'audio',
            status: 'succeeded',
            outputs: [
              {
                inlineBytes: bytes,
                mimeType: response.headers.get('content-type') ?? 'audio/mpeg',
                sizeBytes: bytes.byteLength,
              },
            ],
          });
        }
      } catch (err) {
        const code = err instanceof GatewayError ? err.code : 'request_state_unknown';
        this.recordSyncTask({
          remoteTaskId,
          modality: 'audio',
          status: 'failed',
          errorCode: code,
          errorMessage: 'OpenRouter speech request failed; inspect the original request before retrying',
        });
      }
      return { remoteTaskId };
    }

    // Video generation
    const body: Record<string, unknown> = {
      model: input.modelId,
      prompt: input.prompt,
    };
    const videoRatio =
      typeof input.parameters.ratio === 'string'
        ? input.parameters.ratio
        : typeof input.parameters.aspect_ratio === 'string'
          ? input.parameters.aspect_ratio
          : undefined;
    if (videoRatio) {
      body.aspect_ratio = videoRatio;
    }
    if (typeof input.parameters.resolution === 'string') {
      body.resolution = input.parameters.resolution;
    }
    if (typeof input.parameters.duration === 'number') {
      body.duration = input.parameters.duration;
    }
    const genAudio =
      typeof input.parameters.generate_audio === 'boolean'
        ? input.parameters.generate_audio
        : typeof input.parameters.audio === 'boolean'
          ? input.parameters.audio
          : undefined;
    if (genAudio !== undefined) {
      body.generate_audio = genAudio;
    }

    const declaredFrameRoles = stringList(asRecord(input.model?.nativeOptions)?.frame_roles);
    const frameImages: Array<{ type: 'image_url'; image_url: { url: string }; frame_type: string }> = [];
    const inputReferences: Array<{ type: 'image_url'; image_url: { url: string } }> = [];

    try {
      for (const item of input.inputs) {
        const ref = this.refs.get(item.remoteAssetId);
        if (!ref) {
          throw new GatewayError('invalid_request', 'Uploaded video reference image is missing or expired.', {
            status: 400,
          });
        }
        if (item.role === undefined || item.role === 'first_frame' || item.role === 'last_frame') {
          const frameType = item.role ?? 'first_frame';
          if (declaredFrameRoles && !declaredFrameRoles.includes(frameType)) {
            throw new GatewayError(
              'invalid_request',
              `Model ${input.modelId} does not support frame role '${frameType}'.`,
              { status: 400 },
            );
          }
          frameImages.push({
            type: 'image_url',
            image_url: { url: ref.dataUri },
            frame_type: frameType,
          });
        } else if (item.role === 'reference') {
          inputReferences.push({
            type: 'image_url',
            image_url: { url: ref.dataUri },
          });
        } else {
          throw new GatewayError(
            'invalid_request',
            `Unsupported video reference role '${String(item.role)}'.`,
            { status: 400 },
          );
        }
      }
    } finally {
      for (const item of input.inputs) this.refs.delete(item.remoteAssetId);
    }

    if (frameImages.length > 0) {
      body.frame_images = frameImages;
    }
    if (inputReferences.length > 0) {
      body.input_references = inputReferences;
    }

    const created = await this.fetchJson<{ id?: string }>(
      `${this.apiUrl}/videos`,
      {
        method: 'POST',
        headers: this.authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      },
      ctx,
      VIDEO_OP_TIMEOUT_MS,
    );
    if (!created.id) {
      throw new GatewayError('request_state_unknown', 'OpenRouter did not return a video task ID', {
        outcomeUnknown: true,
      });
    }
    this.recordJobTask(input.jobId, created.id);
    return { remoteTaskId: created.id };
  }

  async pollTask(
    ctx: GatewayCallContext,
    input: { modality: Modality; remoteTaskId: string },
  ): Promise<GatewayTaskPollResult> {
    if (input.modality === 'image' || input.modality === 'audio') {
      const record = this.syncTasks.get(input.remoteTaskId);
      if (!record) {
        return {
          remoteTaskId: input.remoteTaskId,
          status: 'failed',
          error: buildGatewayPollError({
            modality: input.modality,
            code: 'request_state_unknown',
          }),
        };
      }
      // Consume and release buffered outputs once returned to the worker.
      this.syncTasks.delete(input.remoteTaskId);
      if (record.status === 'succeeded') {
        return {
          remoteTaskId: input.remoteTaskId,
          status: 'succeeded',
          outputs: record.outputs,
        };
      }
      return {
        remoteTaskId: input.remoteTaskId,
        status: 'failed',
        error: buildGatewayPollError({
          modality: input.modality,
          code: record.errorCode ?? 'provider_error',
          message: record.errorMessage,
        }),
      };
    }

    const res = await this.fetchJson<{
      status?: string;
      urls?: string[];
      unsigned_urls?: string[];
      error?: string | { message?: string };
    }>(
      `${this.apiUrl}/videos/${encodeURIComponent(input.remoteTaskId)}`,
      { method: 'GET', headers: this.authHeaders() },
      ctx,
      VIDEO_OP_TIMEOUT_MS,
    );

    if (res.status === 'completed') {
      const downloadUrl =
        res.urls?.[0] ??
        res.unsigned_urls?.[0] ??
        `${this.apiUrl}/videos/${encodeURIComponent(input.remoteTaskId)}/content?index=0`;
      return {
        remoteTaskId: input.remoteTaskId,
        status: 'succeeded',
        outputs: [{ downloadUrl, mimeType: 'video/mp4' }],
      };
    }
    if (res.status === 'failed' || res.status === 'cancelled' || res.status === 'expired') {
      const msg = typeof res.error === 'string' ? res.error : res.error?.message;
      return {
        remoteTaskId: input.remoteTaskId,
        status: res.status === 'cancelled' ? 'cancelled' : 'failed',
        error: buildGatewayPollError({
          modality: 'video',
          code: 'provider_error',
          message: msg,
        }),
      };
    }
    return {
      remoteTaskId: input.remoteTaskId,
      status: res.status === 'in_progress' || res.status === 'running' ? 'running' : 'pending',
    };
  }

  async downloadOutput(ctx: GatewayCallContext, output: GatewayTaskOutput): Promise<ReadableStream<Uint8Array>> {
    if (output.inlineBytes) {
      return Readable.toWeb(Readable.from(output.inlineBytes)) as ReadableStream<Uint8Array>;
    }
    const url = output.downloadUrl;
    if (!url) {
      throw new GatewayError('provider_error', 'No output URL or bytes available to download');
    }
    const isOwnOrigin = new URL(url).origin === this.apiOrigin;
    const deadline = withDeadline(ctx.signal, DOWNLOAD_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.mediaStreamer(url, {
        method: 'GET',
        headers: isOwnOrigin ? this.authHeaders() : {},
        redirect: isOwnOrigin ? 'manual' : 'follow',
        signal: deadline,
      });
      const location = response.headers.get('location');
      if (isOwnOrigin && [301, 302, 303, 307, 308].includes(response.status) && location) {
        await response.body?.cancel();
        response = await this.mediaStreamer(new URL(location, url).href, { signal: deadline });
      }
    } catch (err) {
      if (err instanceof GatewayError) throw err;
      throw new GatewayError('provider_error', 'OpenRouter media download failed');
    }

    const declaredLen = Number(response.headers.get('content-length') ?? NaN);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_MEDIA_BYTES) {
      await response.body?.cancel();
      throw new GatewayError('provider_error', 'OpenRouter media output exceeded size limit', { status: 413 });
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new GatewayError('provider_error', `Failed to download output (HTTP ${response.status})`, {
        status: response.status,
      });
    }
    return response.body;
  }
}
