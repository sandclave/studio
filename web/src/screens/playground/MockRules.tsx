import { t } from '@/i18n'

export function MockRules({ rules }: { rules?: number[] }) {
  if (!rules?.length) return null
  return (
    <div className="text-[11px] text-muted">
      {t('playground.replayRules')} · <span className="font-mono">
        {rules.map(n => n ? '#' + n : t('playground.replayRuleMiss')).join(' → ')}
      </span>
    </div>
  )
}
