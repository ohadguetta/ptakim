import { createContext, useContext } from 'react';
import en from './en.json';
import he from './he.json';

export type Lang = 'he' | 'en';
export type Key = keyof typeof he;
export type Translate = (key: Key, vars?: Record<string, string | number>) => string;

const tables: Record<Lang, Record<Key, string>> = { he, en };
export const dirOf = (lang: Lang) => (lang === 'he' ? 'rtl' : 'ltr');

export function translator(lang: Lang): Translate {
  return (key, vars = {}) => tables[lang][key].replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''));
}

export const LangContext = createContext<{ lang: Lang; t: Translate }>({ lang: 'he', t: translator('he') });
export const useT = () => useContext(LangContext);
