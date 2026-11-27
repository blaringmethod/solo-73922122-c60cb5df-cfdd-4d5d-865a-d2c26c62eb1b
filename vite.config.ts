/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  test: {
    environment: 'jsdom',
    // 本环境中 forks 池在回收子进程时会递归溢出，threads 池稳定
    pool: 'threads',
  },
});
