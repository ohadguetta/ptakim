import { X } from 'lucide-react';
import { useT, type Lang } from '../i18n';
import { isIOS, isNative } from '../platform';
import { Dialog } from './Dialog';
import { usePhone } from './phone';

export type Theme = 'system' | 'light' | 'warm' | 'dark';

export type LineSpacing = 'tight' | 'normal' | 'wide';

interface Props { theme: Theme; setTheme: (t: Theme) => void; spacing: LineSpacing; setSpacing: (s: LineSpacing) => void; setLang: (l: Lang) => void; importNotes: (folder: boolean) => void; exportAll: () => void; showShortcuts: () => void; newCode: (() => void) | null; close: () => void }

export function SettingsDialog({ theme, setTheme, spacing, setSpacing, setLang, importNotes, exportAll, showShortcuts, newCode, close }: Props) {
  const { t, lang } = useT();
  const phone = usePhone();
  return (
    <Dialog label={t('settings')} className="settings" close={close}>
      <header><h2>{t('settings')}</h2><button className="icon" aria-label={t('close')} onClick={close}><X /></button></header>
      <Choice label={t('language')} value={lang} set={setLang} options={[['he', 'עברית'], ['en', 'English']]} />
      <Choice label={t('theme')} value={theme} set={setTheme} options={[['system', t('themeSystem')], ['light', t('themeLight')], ['warm', t('themeWarm')], ['dark', t('themeDark')]]} />
      <Choice label={t('lineSpacing')} value={spacing} set={setSpacing} options={[['tight', t('spacingTight')], ['normal', t('fontDefault')], ['wide', t('spacingWide')]]} />
      {!phone && !isIOS && <div className="setting"><span>{t('shortcuts')}</span><div className="buttons"><button className="secondary" onClick={showShortcuts}>{t('showShortcuts')}</button></div></div>}
      {newCode && <div className="setting"><span>{t('secureFolders')}</span><div className="buttons"><button className="secondary" onClick={newCode}>{t('newCode')}</button></div></div>}
      {isNative && (
        <div className="setting"><span>{t('markdownFiles')}</span>
          <div className="buttons">
            <button className="secondary" onClick={() => importNotes(false)}>{t('importFiles')}</button>
            {!isIOS && <button className="secondary" onClick={() => importNotes(true)}>{t('importFolder')}</button>}
            <button className="secondary" onClick={exportAll}>{t('exportAll')}</button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Choice<T extends string>({ label, value, set, options }: { label: string; value: T; set: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="setting" role="radiogroup" aria-label={label}><span>{label}</span>
      <div className="segments">{options.map(([v, text]) => <button key={v} role="radio" aria-checked={v === value} onClick={() => set(v)}>{text}</button>)}</div>
    </div>
  );
}
