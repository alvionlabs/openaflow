import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig } from 'vitest/config'
import base from '../vitest.config.ts'
export default mergeConfig(base, defineConfig({ test: { root: fileURLToPath(new URL('..', import.meta.url)), execArgv: ['--require', fileURLToPath(new URL('./preload.cjs', import.meta.url))] } }))
