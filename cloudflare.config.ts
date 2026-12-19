import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'starhaven-io',
    compatibilityDate: '2026-04-01',
    compatibilityFlags: ['nodejs_compat'],
    // Custom domains are managed outside this config, so workers.dev would otherwise default to on.
    workersDev: false,
    previewUrls: false,
    assets: {
      notFoundHandling: '404-page',
    },
  },
});
