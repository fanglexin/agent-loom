export type Locale = 'zh-CN' | 'en-US';

export type MessageDict = Record<string, string>;

export interface BilingualModule<T extends MessageDict = MessageDict> {
  zh: T;
  en: Record<keyof T, string>;
}
