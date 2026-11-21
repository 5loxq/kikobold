/**
 * Enhanced Inference Hook with WebLLM
 * 
 * Provides React hooks for browser-based LLM inference using WebLLM:
 * - WebGPU acceleration
 * - WASM-optimized models (MLC format)
 * - Streaming responses
 * - Model preloading and caching
 * - OPFS (Origin Private File System) support
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { type AppConfig, type ChatCompletionChunk, type MLCEngineInterface } from "@mlc-ai/web-llm";
import i18n from '../config/i18n';
import { handleErrorSilent } from '../utils/errors';
import { log, warn } from '../services/logging';
import { stripHiddenPartsText } from '../services/llm/text-processing';
import { getDeviceMemoryGB, isIOSDevice, isMobileLike } from '../utils/device';
import { getEngineType, getModelConfig, getWasmFallbackModelId } from '../services/models/model-registry';
import { getCustomAppConfig } from '../services/models/webllm-config';
import { releaseWakeLock, requestWakeLock } from '../services/wake-lock';
import type { MessageStats } from '../types';
import {
  cancelWllamaGeneration,
  type DownloadStats,
  generateWithWllama,
  generateWithWllamaStream,
  isWllamaModelLoaded,
  loadWllamaModel,
  supportsWllamaImageInput,
  unloadWllamaModel,
  wllamaIsActive,
} from '../services/inference/wllama-engine';

// ============================================================================
// Types
// ============================================================================

/** Download size/speed info shown while a model is being fetched */
export type ModelLoadStats = DownloadStats;

// The "preparing" phase (model initialization in memory) has no progress
// events. On slow devices it can legitimately take minutes, but a phase
// that never ends usually means the browser killed the WASM worker (mobile
// memory limit) - surface an error instead of spinning forever. Mobile gets
// a longer budget: iOS Safari has no JSPI, so the WASM initialization runs
// in the slow asyncify mode and can take many minutes on a phone.
const PREPARING_TIMEOUT_MS = 5 * 60 * 1000;
const PREPARING_TIMEOUT_MS_MOBILE = 10 * 60 * 1000;

// WebLLM reports download progress only as text. Current versions (0.2.79+)
// use "Fetching param cache[20/38]: 250MB fetched. 18% completed, 12.5 secs
// elapsed." - the total size has to be derived from the percentage. Older
// versions used "250MB/1.4GB".
export const parseWebLLMSizeText = (text: string): { loadedMB: number; totalMB: number } | null => {
  const toMB = (value: string, unit: string): number =>
    unit === 'GB' ? parseFloat(value) * 1024 : parseFloat(value);
  // "1.2GB fetched. 45% completed" - large shards are reported in GB, the
  // unit must not be hardcoded to MB or the stats drop to null mid-download.
  const current = text.match(/(\d+(?:\.\d+)?)\s*(MB|GB)\s+(?:fetched|loaded)\.\s*(\d+(?:\.\d+)?)%\s+completed/);
  if (current) {
    const loadedMB = toMB(current[1], current[2]);
    const percent = parseFloat(current[3]);
    return { loadedMB, totalMB: percent > 0 ? (loadedMB * 100) / percent : 0 };
  }
  const match = text.match(/(\d+(?:\.\d+)?)(MB|GB)\/(\d+(?:\.\d+)?)(MB|GB)/);
  if (!match) {
    return null;
  }
  return { loadedMB: toMB(match[1], match[2]), totalMB: toMB(match[3], match[4]) };
};

/**
 * web-llm's create() resolves to a single completion or to an async chunk
 * stream depending on the `stream` flag. This guard narrows that union
 * without `as unknown as` casts.
 */
const isChunkStream = (value: unknown): value is AsyncIterable<ChatCompletionChunk> =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Record<symbol, unknown>)[Symbol.asyncIterator] === 'function';

export interface WebLLMGenerateOptions {
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  systemPrompt?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  images?: Array<{ name: string; data: ArrayBuffer }>;
}

export interface WebLLMGenerateResult {
  text: string;
  usage?: unknown;
}

export interface UseEnhancedInferenceOptions {
  defaultOptions?: WebLLMGenerateOptions;
  engineConfig?: Record<string, unknown>;
  autoRetry?: boolean;
  appConfig?: AppConfig;
}

export interface InferenceState {
  // Status
  isLoading: boolean;
  isStreaming: boolean;
  isGenerating: boolean;
  
  // Results
  result: string;
  streamText: string;
  
  // Progress
  progress: number;
  progressStats: ModelLoadStats | null;
  /** 'downloading' = fetching model files, 'preparing' = initializing in memory */
  modelLoadPhase: 'downloading' | 'preparing';
  /** Seconds since the current model load started (download + preparation) */
  loadElapsedSec: number;
  tokensGenerated: number;
  tokensPerSecond: number;
  
  // Error
  error: string | null;
  
  // Timing
  duration: number;
  
  // Model info
  currentModelId: string | null;
  webgpuAvailable: boolean | null;
}

export interface EnhancedInferenceReturn extends InferenceState {
  // Actions
  generate: (prompt: string, options?: WebLLMGenerateOptions) => Promise<WebLLMGenerateResult | null>;
  generateStream: (prompt: string, options?: WebLLMGenerateOptions, onChunk?: (text: string) => void) => Promise<string>;
  cancel: () => void;
  activeEngine: 'webllm' | 'wllama' | null;
  supportsImageInput: boolean;
  
  // Model management
  loadModel: (modelId: string) => Promise<boolean>;

  // Status
  refreshStatus: () => void;
  /** Statistics of the last completed generation (for the message metadata) */
  getLastGenerationStats: () => MessageStats | null;
}

// ============================================================================
// Main Hook
// ============================================================================

/**
 * Enhanced inference hook using WebLLM for browser-based LLM inference
 */
export const useEnhancedInference = (
  options: UseEnhancedInferenceOptions = {}
): EnhancedInferenceReturn => {
  const {
    defaultOptions = {},
    appConfig: customAppConfig,
  } = options;

  // State
  const [isLoading, setIsLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [result, setResult] = useState('');
  const [streamText, setStreamText] = useState('');
  const [progress, setProgress] = useState(0);
  const [progressStats, setProgressStats] = useState<ModelLoadStats | null>(null);
  const [modelLoadPhase, setModelLoadPhase] = useState<'downloading' | 'preparing'>('downloading');
  const [loadElapsedSec, setLoadElapsedSec] = useState(0);
  const [tokensGenerated, setTokensGenerated] = useState(0);
  const [tokensPerSecond, setTokensPerSecond] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [currentModelId, setCurrentModelId] = useState<string | null>(null);
  const [activeEngine, setActiveEngine] = useState<'webllm' | 'wllama' | null>(null);
  const activeEngineRef = useRef<'webllm' | 'wllama' | null>(null);
  const setEngine = useCallback((engine: 'webllm' | 'wllama' | null): void => {
    activeEngineRef.current = engine;
    setActiveEngine(engine);
  }, []);
  // When the current load entered the "preparing" phase (null = downloading)
  const preparingSinceRef = useRef<number | null>(null);
  const watchdogFiredRef = useRef(false);

  // Phase transitions of the current model load. The "preparing" phase has
  // no progress events, so its start time is tracked for the elapsed timer
  // and the watchdog below. Repeated progress events while already in the
  // phase must not restart the timer.
  const markLoadPhase = useCallback((phase: 'downloading' | 'preparing'): void => {
    setModelLoadPhase(phase);
    if (phase === 'preparing') {
      if (preparingSinceRef.current === null) {
        preparingSinceRef.current = Date.now();
        // The elapsed timer measures the preparation, not the download
        // that finished right before it.
        setLoadElapsedSec(0);
      }
    } else {
      preparingSinceRef.current = null;
    }
  }, []);

  // Elapsed-time ticker for the load overlay + watchdog for a "preparing"
  // phase that never finishes. The interval freezes while the page is
  // suspended (screen lock / background tab); the watchdog therefore works
  // with Date.now() so the time the page was suspended still counts.
  useEffect((): (() => void) => {
    if (!isLoading) {
      return () => undefined;
    }
    const interval = window.setInterval(() => {
      setLoadElapsedSec((sec) => sec + 1);
      const since = preparingSinceRef.current;
      const timeoutMs = isMobileLike()
        ? PREPARING_TIMEOUT_MS_MOBILE
        : PREPARING_TIMEOUT_MS;
      if (
        since !== null &&
        !watchdogFiredRef.current &&
        Date.now() - since > timeoutMs
      ) {
        watchdogFiredRef.current = true;
        warn('Model preparation watchdog triggered - stop waiting for the load');
        // iOS/WebKit cannot run the WASM engines at all (no MEMORY64/JSPI,
        // the asyncify compat build never finishes either) - name the
        // platform limitation instead of a misleading generic hint.
        setError(i18n.t(isIOSDevice() ? 'chat.errorPreparingTimeoutIos' : 'chat.errorPreparingTimeout'));
        setIsLoading(false);
        setProgress(0);
        setProgressStats(null);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isLoading]);
  const [webgpuAvailable, setWebgpuAvailable] = useState<boolean | null>(null);
  const [supportsImageInput, setSupportsImageInput] = useState(false);

  // Refs
  const engineRef = useRef<MLCEngineInterface | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const startTimeRef = useRef<number>(0);
  const tokenCountRef = useRef<number>(0);
  // Statistics of the last COMPLETED generation. Kept in a ref (not state):
  // callers read it right after `await generateStream(...)` resolves, and a
  // state value would still hold the previous render's value there.
  const lastStatsRef = useRef<MessageStats | null>(null);
  const getLastGenerationStats = useCallback((): MessageStats | null => lastStatsRef.current, []);

  // Load model using WebLLM
  const loadModel = useCallback(async (modelId: string): Promise<boolean> => {
    // Keep the screen awake for the whole load: mobile browsers suspend the
    // page on screen lock / tab switch, which freezes the download and the
    // in-memory preparation mid-way (ref-counted, so the recursive fallback
    // loads keep the lock until the last one finishes).
    void requestWakeLock();
    try {
      if (!modelId) {
        throw new Error('No model ID provided');
      }

      setIsLoading(true);
      setError(null);
      setProgress(0);
      setProgressStats(null);
      setLoadElapsedSec(0);
      watchdogFiredRef.current = false;
      markLoadPhase('downloading');
      const engineType = getEngineType(modelId);
      if (engineType === 'wllama') {
        const config = getModelConfig(modelId);
        if (!config?.gguf) {
          throw new Error('No GGUF source configured for this model');
        }
        // Free the WebLLM engine if one is active: dropping the reference
        // without unload() leaks its GPU device and WASM memory until reload.
        if (engineRef.current) {
          void engineRef.current.unload().catch(() => undefined);
          engineRef.current = null;
        }
        setWebgpuAvailable(null);
        const ok = await loadWllamaModel(modelId, config.gguf, {
          onProgress: (fraction, label, stats) => {
            setProgress(fraction * 100);
            setProgressStats(stats ?? null);
            // Once the file is fully fetched, wllama initializes the model in
            // memory (allocate context, load tensors) - that phase has no
            // progress events, so switch the label to "preparing".
            markLoadPhase(fraction >= 0.999 ? 'preparing' : 'downloading');
            log(`Loading: ${label ?? ''}`);
          },
        });
        if (!ok) {
          setError(i18n.t('chat.errorLoadGguf'));
          setIsLoading(false);
          return false;
        }
        setCurrentModelId(modelId);
        setEngine('wllama');
        setSupportsImageInput(supportsWllamaImageInput());
        setIsLoading(false);
        return true;
      }

      // Free the wllama instance if another engine is active
      if (wllamaIsActive()) {
        await unloadWllamaModel();
      }

      // Check if WebGPU is available
      const hasWebGPU = !!(navigator as Navigator & { gpu?: unknown }).gpu;
      if (!hasWebGPU) {
        // Automatic fallback: load the WASM/GGUF variant of the model instead
        const fallbackModelId = getWasmFallbackModelId(modelId);
        if (fallbackModelId) {
          log(`WebGPU not available - falling back to WASM model ${fallbackModelId}`);
          setIsLoading(false);
          return loadModel(fallbackModelId);
        }
        throw new Error('WebGPU is not supported in your browser. Please use Chrome, Firefox 113+, Edge, or Safari 16.4+.');
      }

      // Chrome on Android exposes WebGPU AND reports the device RAM
      // (Safari/iOS has neither, so this only ever triggers on Android).
      // Phones with little RAM cannot hold an MLC model in the per-tab
      // memory budget - fall back to the WASM model instead of failing
      // after the big download.
      const deviceMemoryGB = getDeviceMemoryGB();
      if (hasWebGPU && isMobileLike() && deviceMemoryGB !== undefined && deviceMemoryGB <= 2) {
        const fallbackModelId = getWasmFallbackModelId(modelId);
        if (fallbackModelId) {
          log(`WebGPU available but device memory too low (${deviceMemoryGB} GB) - falling back to WASM model ${fallbackModelId}`);
          setIsLoading(false);
          return loadModel(fallbackModelId);
        }
      }

      // Proactive check: WebLLM requires maxStorageBuffersPerShaderStage >= 10.
      // Some GPUs/drivers only report 9, which makes engine init fail AFTER
      // downloading the model. Detect this early and use the WASM variant.
      try {
        const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ limits?: Record<string, number> } | null> | undefined } }).gpu;
        const adapter = await gpu?.requestAdapter();
        const maxStorageBuffers = adapter?.limits?.['maxStorageBuffersPerShaderStage'] ?? 10;
        if (maxStorageBuffers < 10) {
          const fallbackModelId = getWasmFallbackModelId(modelId);
          if (fallbackModelId) {
            log(`WebGPU limit too low (maxStorageBuffersPerShaderStage=${maxStorageBuffers}) - falling back to WASM model ${fallbackModelId}`);
            setIsLoading(false);
            return loadModel(fallbackModelId);
          }
        }
      } catch {
        // Adapter check is best-effort; let WebLLM surface real errors
      }

      // Use custom config or default
      const effectiveAppConfig = customAppConfig ?? await getCustomAppConfig();

      log(`Loading model: ${modelId} with WebLLM`);
      log(`Using WebGPU: ${hasWebGPU ? 'Yes' : 'No'}`);
      log(`Using WASM: ${typeof WebAssembly !== 'undefined' ? 'Yes' : 'No'}`);

      const { CreateMLCEngine } = await import("@mlc-ai/web-llm");
      const initProgressCallback = (p: unknown): void => {
        // The runtime report also carries timeElapsed (seconds since init
        // start), which the engine config type does not declare.
        const report = p as { text?: string; progress: number; timeElapsed?: number };
        setProgress(report.progress * 100); // Convert to percentage
        // After the files are fetched, WebLLM compiles GPU shaders and copies
        // the weights into graphics memory - no download progress anymore.
        const isPreparing =
          report.progress >= 0.999 || /shader|Loading GPU/i.test(report.text ?? '');
        markLoadPhase(isPreparing ? 'preparing' : 'downloading');
        const size = report.text ? parseWebLLMSizeText(report.text) : null;
        const elapsed = report.timeElapsed ?? 0;
        if (size && elapsed > 0 && !isPreparing) {
          setProgressStats({
            ...size,
            speedMBps: size.loadedMB / elapsed,
          });
        } else {
          setProgressStats(null);
        }
        if (report.text) {
          log(`Loading: ${report.text} (${Math.round(report.progress * 100)}%)`);
        }
      };

      let engine: MLCEngineInterface;
      try {
        engine = await CreateMLCEngine(modelId, {
          appConfig: effectiveAppConfig,
          initProgressCallback,
        });
      } catch (selfHostedError) {
        // If our self-hosted copy cannot be fetched, retry with the
        // original HuggingFace CDN sources before surfacing the error.
        if (!customAppConfig && getModelConfig(modelId)?.selfHostedPath) {
          warn(`Self-hosted model fetch failed (${selfHostedError}), retrying with HuggingFace CDN`);
          setProgress(0);
          setProgressStats(null);
          engine = await CreateMLCEngine(modelId, {
            appConfig: await getCustomAppConfig(false),
            initProgressCallback,
          });
        } else {
          throw selfHostedError;
        }
      }

      engineRef.current = engine;
      setCurrentModelId(modelId);
      setEngine('webllm');
      setSupportsImageInput(false);
      setWebgpuAvailable(true); // WebLLM uses WebGPU
      // Clear a stale error (e.g. set by the preparing watchdog): the load
      // succeeded after all, the UI must not keep showing the timeout error.
      setError(null);
      setIsLoading(false);
      
      log(`Model ${modelId} loaded successfully with WebLLM`);
      return true;

    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : String(err);

      // Runtime limit errors (e.g. maxStorageBuffersPerShaderStage) surface
      // only at engine init - automatically fall back to the WASM variant.
      if (/maxStorageBuffersPerShaderStage|exceeds limit/i.test(errorMessage) && getEngineType(modelId) === 'webllm') {
        const fallbackModelId = getWasmFallbackModelId(modelId);
        if (fallbackModelId) {
          warn(`WebGPU runtime limit exceeded for ${modelId} - falling back to WASM model ${fallbackModelId}`);
          setError(null);
          return loadModel(fallbackModelId);
        }
      }

      handleErrorSilent(err);
      setIsLoading(false);
      setProgress(0);
      setProgressStats(null);
      warn(`Failed to load model ${modelId}: ${err}`);

      // Enhanced error messages for common issues (translated via i18next)
      if (errorMessage.includes('CORS') || errorMessage.includes('cross-origin')) {
        setError(i18n.t('chat.errorCors'));
      } else if (errorMessage.includes('404') || errorMessage.includes('not found')) {
        setError(i18n.t('chat.errorNotFound'));
      } else if (errorMessage.includes('WebGPU')) {
        setError(i18n.t('chat.errorWebgpu'));
      } else if (errorMessage.includes('WASM')) {
        setError(i18n.t('chat.errorWasm'));
      } else {
        setError(i18n.t('chat.errorGeneric', { message: errorMessage }));
      }
      
      return false;
    } finally {
      void releaseWakeLock();
    }
  }, [customAppConfig, setEngine, markLoadPhase]);


  // Generate text (non-streaming)
  const generate = useCallback(async (
    prompt: string,
    options: WebLLMGenerateOptions = {}
  ): Promise<WebLLMGenerateResult | null> => {
    // Keep the screen awake: a suspended tab freezes the generation
    void requestWakeLock();
    try {
      setIsGenerating(true);
      setError(null);
      setResult('');
      startTimeRef.current = Date.now();
      tokenCountRef.current = 0;

      const mergedOptions = {
        temperature: 0.7,
        top_p: 0.9,
        max_tokens: 512,
        ...defaultOptions,
        ...options
      };

      if (activeEngineRef.current === 'wllama') {
        if (!currentModelId || !isWllamaModelLoaded(currentModelId)) {
          throw new Error('Model not loaded. Please load a model first.');
        }
        const rawText = await generateWithWllama(prompt, {
          temperature: mergedOptions.temperature,
          top_p: mergedOptions.top_p,
          max_tokens: mergedOptions.max_tokens,
          systemPrompt: mergedOptions.systemPrompt,
          history: mergedOptions.history,
          images: mergedOptions.images,
        });
        const responseText = stripHiddenPartsText(rawText);
        // wllama reports no usage data: estimate like the WebLLM fallback
        // (~4 characters per token) instead of always showing 0.
        const completionTokens = Math.ceil(responseText.length / 4);
        tokenCountRef.current = completionTokens;
        const durationMs = Date.now() - startTimeRef.current;
        lastStatsRef.current = {
          tokens: completionTokens,
          tokensPerSecond: durationMs > 0 ? (completionTokens * 1000) / durationMs : 0,
          durationMs,
        };
        setResult(responseText);
        setTokensGenerated(completionTokens);
        setIsGenerating(false);
        setDuration(durationMs);
        return { text: responseText, usage: undefined };
      }

      if (!engineRef.current) {
        throw new Error('Model not loaded. Please load a model first.');
      }

      // Only pass the parameters the WebLLM chat API understands; the
      // prompt-building fields (systemPrompt, history, images) are already
      // part of `messages`.
      const apiOptions = {
        temperature: mergedOptions.temperature,
        top_p: mergedOptions.top_p,
        max_tokens: mergedOptions.max_tokens,
      };

      const messages = [
        ...(mergedOptions.systemPrompt
          ? [{ role: 'system' as const, content: mergedOptions.systemPrompt }]
          : []),
        ...(mergedOptions.history ?? []).map((m) => ({ role: m.role, content: m.content })),
        { role: "user" as const, content: prompt },
      ];

      const reply = await engineRef.current.chat.completions.create({
        messages,
        ...apiOptions
      });

      if (isChunkStream(reply)) {
        throw new Error('Unexpected streaming response for non-streaming request');
      }
      const completion = reply;
      const responseText = completion.choices[0]?.message?.content ?? '';
      // The non-streaming path never goes through the onChunk counter - take
      // the token count from the usage report (with a rough character-based
      // estimate as the fallback).
      const completionTokens = completion.usage?.completion_tokens
        ?? Math.ceil(responseText.length / 4);
      tokenCountRef.current = completionTokens;
      const durationMs = Date.now() - startTimeRef.current;
      lastStatsRef.current = {
        tokens: completionTokens,
        tokensPerSecond: durationMs > 0 ? (completionTokens * 1000) / durationMs : 0,
        durationMs,
      };

      setResult(responseText);
      setTokensGenerated(completionTokens);
      setDuration(durationMs);
      setIsGenerating(false);

      return {
        text: responseText,
        usage: completion.usage
      };

    } catch (err: unknown) {
      const appError = handleErrorSilent(err);
      setError(appError.userMessage);
      setIsGenerating(false);
      throw err;
    } finally {
      void releaseWakeLock();
    }
  }, [defaultOptions, currentModelId]);

  // Generate text with streaming
  const generateStream = useCallback(async (
    prompt: string,
    options: WebLLMGenerateOptions = {},
    onChunk?: (text: string) => void
  ): Promise<string> => {
    // Declared outside the try so the finally block can compare against it
    let newAbortController: AbortController | null = null;
    // Keep the screen awake: a suspended tab freezes the generation
    void requestWakeLock();
    try {
      // Cancel any existing generation
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      // The wllama engine does not react to the abort signal: without
      // this, a superseded generation would keep streaming ITS text into
      // the state while the new one runs.
      cancelWllamaGeneration();

      newAbortController = new AbortController();
      abortControllerRef.current = newAbortController;

      setIsGenerating(true);
      setIsStreaming(true);
      setError(null);
      setStreamText('');
      startTimeRef.current = Date.now();
      tokenCountRef.current = 0;

      const mergedOptions = {
        temperature: 0.7,
        top_p: 0.9,
        max_tokens: 512,
        ...defaultOptions,
        ...options
      };

      let fullText = '';

      if (activeEngineRef.current === 'wllama') {
        if (!currentModelId || !isWllamaModelLoaded(currentModelId)) {
          throw new Error('Model not loaded. Please load a model first.');
        }
        fullText = await generateWithWllamaStream(
          prompt,
          {
            temperature: mergedOptions.temperature,
            top_p: mergedOptions.top_p,
            max_tokens: mergedOptions.max_tokens,
            systemPrompt: mergedOptions.systemPrompt,
            history: mergedOptions.history,
            images: mergedOptions.images,
          },
          (delta) => {
            fullText += delta;
            tokenCountRef.current++;
            setStreamText(fullText);
            const elapsed = (Date.now() - startTimeRef.current) / 1000;
            if (elapsed > 0) {
              setTokensPerSecond(tokenCountRef.current / elapsed);
            }
            if (onChunk) {
              onChunk(delta);
            }
          }
        );
      } else {
        if (!engineRef.current) {
          throw new Error('Model not loaded. Please load a model first.');
        }

        const historyMessages = (mergedOptions.history ?? []).map((m) => ({ role: m.role, content: m.content }));

        // Only pass the parameters the WebLLM chat API understands; the
        // prompt-building fields are already part of `messages`.
        const apiOptions = {
          temperature: mergedOptions.temperature,
          top_p: mergedOptions.top_p,
          max_tokens: mergedOptions.max_tokens,
        };

        const response = await engineRef.current.chat.completions.create({
          messages: [
            ...(mergedOptions.systemPrompt
              ? [{ role: 'system' as const, content: mergedOptions.systemPrompt }]
              : []),
            ...historyMessages,
            { role: "user", content: prompt }
          ],
          stream: true,
          ...apiOptions
        });
        if (!isChunkStream(response)) {
          throw new Error('Expected streaming response but received a single completion');
        }
        const chunks = response;

        for await (const chunk of chunks) {
          if (newAbortController.signal.aborted) {
            break;
          }

          const delta = chunk.choices?.[0]?.delta?.content ?? '';
          fullText += delta;
          tokenCountRef.current++;

          setStreamText(fullText);

          // Calculate tokens per second
          const elapsed = (Date.now() - startTimeRef.current) / 1000;
          if (elapsed > 0) {
            setTokensPerSecond(tokenCountRef.current / elapsed);
          }

          if (onChunk) {
            onChunk(delta);
          }
        }
      }

      const visibleText = stripHiddenPartsText(fullText);
      // Only finalize if this call is still the active generation: an older
      // call that was aborted by a newer one must not clear the new stream's
      // state (and must not null the newer AbortController in `finally`).
      if (abortControllerRef.current !== newAbortController) {
        return visibleText;
      }
      const durationMs = Date.now() - startTimeRef.current;
      lastStatsRef.current = {
        tokens: tokenCountRef.current,
        tokensPerSecond: durationMs > 0 ? (tokenCountRef.current * 1000) / durationMs : 0,
        durationMs,
      };
      setResult(visibleText);
      setTokensGenerated(tokenCountRef.current);
      setDuration(durationMs);
      setIsGenerating(false);
      setIsStreaming(false);
      
      return visibleText;

    } catch (err: unknown) {
      // Stale guard like in the success path: when this call was superseded
      // by a newer generation, its rejection must not clobber the new
      // generation's state (error / isGenerating / isStreaming).
      if (abortControllerRef.current !== newAbortController) {
        throw err;
      }
      const appError = handleErrorSilent(err);
      setError(appError.userMessage);
      setIsGenerating(false);
      setIsStreaming(false);
      throw err;
    } finally {
      if (newAbortController !== null && abortControllerRef.current === newAbortController) {
        abortControllerRef.current = null;
      }
      void releaseWakeLock();
    }
  }, [defaultOptions, currentModelId]);

  // Cancel generation
  const cancel = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    cancelWllamaGeneration();
    engineRef.current?.interruptGenerate?.();
    setIsGenerating(false);
    setIsStreaming(false);
  }, []);

  // Refresh status
  const refreshStatus = useCallback(() => {
    if (engineRef.current) {
      setWebgpuAvailable(true);
      try {
        // WebLLM engine has getCurrentModelId method
        const modelId = (engineRef.current as { getCurrentModelId?: () => string | undefined }).getCurrentModelId?.();
        if (modelId) {
          setCurrentModelId(modelId);
        }
      } catch {
        // Ignore errors
      }
    }
  }, []);

  // Cleanup on unmount
  useEffect((): (() => void) => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      // Release GPU/WASM memory: web-llm's unload() waits for pending GPU
      // work and destroys the device; wllama frees its worker threads.
      if (engineRef.current) {
        void engineRef.current.unload().catch(() => undefined);
        engineRef.current = null;
      }
      if (wllamaIsActive()) {
        void unloadWllamaModel();
      }
      void releaseWakeLock();
    };
  }, []);

  return {
    // Status
    isLoading,
    isStreaming,
    isGenerating,
    
    // Results
    result,
    streamText,
    
    // Progress
    progress,
    progressStats,
    modelLoadPhase,
    loadElapsedSec,
    tokensGenerated,
    tokensPerSecond,
    
    // Error
    error,
    
    // Timing
    duration,
    
    // Model info
    currentModelId,
    webgpuAvailable,
    
    // Actions
    generate,
    generateStream,
    cancel,
    
    // Model management
    loadModel,
    activeEngine,
    supportsImageInput,
    
    // Status
    refreshStatus,

    // Last generation stats
    getLastGenerationStats,
  };
};

// ============================================================================
// Exports
// ============================================================================

export default useEnhancedInference;
