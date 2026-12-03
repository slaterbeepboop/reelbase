/**
 * Two languages, English and Indonesian. English is the source of truth: every key
 * must exist there, and a missing Indonesian key falls through to it, so a partly
 * translated dictionary shows English rather than a raw key.
 *
 * `t` reads module state, so anything that renders text must re-render when the
 * language changes. One subscription at the App root is enough because nothing in
 * this tree is memoized.
 */
import { useSyncExternalStore } from 'react'
import en from './lang/en.json'
import id from './lang/id.json'

export type Lang = 'en' | 'id'

const STORAGE_KEY = 'reelbase.lang'

const DICTS: Record<Lang, Record<string, string>> = { en, id }

const read = (): Lang => {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'id' ? 'id' : 'en'
  } catch {
    return 'en'
  }
}

let current: Lang = read()
const listeners = new Set<() => void>()

export const getLang = (): Lang => current

export function setLang(next: Lang) {
  if (next === current) return
  current = next
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // A browser that refuses storage still gets the switch for this page.
  }
  document.documentElement.lang = next
  for (const fn of listeners) fn()
}

export function subscribeLang(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Subscribe a component to the language. One call at the App root re-renders the tree. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLang, getLang)
}

/** Translate one key. `{name}` placeholders are filled from `params`. */
export function t(key: string, params?: Record<string, string | number>): string {
  const template = DICTS[current][key] ?? DICTS.en[key] ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
}

/** "1 title" / "2 titles". Indonesian does not inflect, English does. */
export const titleCount = (n: number) => t(n === 1 ? 'common.titleOne' : 'common.titles', { n })

export const episodeCount = (n: number) => t(n === 1 ? 'common.episodeOne' : 'common.episodes', { n })

/** Set <html lang> from the stored choice, before React paints. */
export function applyDocumentLang() {
  document.documentElement.lang = current
}
