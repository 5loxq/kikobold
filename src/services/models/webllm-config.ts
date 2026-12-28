import type { AppConfig } from '@mlc-ai/web-llm';
import { getModelConfig } from './model-registry';

/**
 * App config for WebLLM: keep the official prebuilt model list (HF CDN sources)
 * and only switch the cache backend to OPFS. For models that we host on our
 * own webspace, the model URL is rewritten to the same-origin copy (no CDN
 * dependency); everything else (model_lib, metadata) stays untouched.
 *
 * The same config must be used for loading AND for cache operations
 * (e.g. deleteModelAllInfoInCache), because the cache is keyed by the model
 * URL it contains.
 *
 * web-llm is imported DYNAMICALLY here (and everywhere else): the ~4.5 MB
 * engine code stays out of the main bundle and only loads when a model is
 * actually loaded or its cache is touched.
 */
export const getCustomAppConfig = async (useSelfHosted = true): Promise<AppConfig> => {
  const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
  const model_list = (prebuiltAppConfig.model_list ?? []).map((record) => {
    if (!useSelfHosted) {
      return record;
    }
    const config = getModelConfig(record.model_id);
    if (config?.selfHostedPath) {
      // WebLLM models also carry a model_lib (the per-model WASM engine
      // chunk, ~6 MB) that web-llm fetches from raw.githubusercontent.com.
      // We mirror those files on our own webspace under /models/webllm-libs/
      // (exact file name from the record, so the lib always matches the
      // installed web-llm version). If our copy is missing (e.g. after a
      // web-llm upgrade renamed the lib), the engine load fails and the
      // loadModel catch in useEnhancedInference retries with the ORIGINAL
      // GitHub URLs via getCustomAppConfig(false) - self-healing fallback.
      const modelLibName = record.model_lib ? record.model_lib.split('/').pop() : undefined;
      return {
        ...record,
        model: new URL(config.selfHostedPath, window.location.origin).href,
        ...(config.engine === 'webllm' && modelLibName
          ? { model_lib: new URL(`/models/webllm-libs/${encodeURIComponent(modelLibName)}`, window.location.origin).href }
          : {}),
      };
    }
    return record;
  });
  return {
    cacheBackend: 'opfs', // Use Origin Private File System for best caching
    model_list,
  };
};
