// The "what moved" guide: a dialog listing where the previous layout's things went (whatMovedRows.ts has
// its rows and the rule for offering it). Opened by itself once for an operator who used Nexus
// before, and from Help at any time.
import { Dialog } from '../components/ui/Dialog'
import { t } from '../i18n'
import { MOVED_ROWS } from './whatMovedRows'

export function WhatMoved({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
      title={t('frame.moved.title')}
      description={t('frame.moved.intro')}
      className="shell-moved"
    >
      <table className="shell-moved-table">
        <thead>
          <tr>
            <th scope="col">{t('frame.moved.col.what')}</th>
            <th scope="col">{t('frame.moved.col.from')}</th>
            <th scope="col">{t('frame.moved.col.to')}</th>
          </tr>
        </thead>
        <tbody>
          {MOVED_ROWS.map((r) => (
            <tr key={r.whatKey}>
              {[r.whatKey, r.fromKey, r.toKey].map((key, i) => {
                // The row's three cells, each a catalog entry named in the rows table (whatMovedRows.ts).
                const words = t(key)
                return i === 0 ? <th key={key} scope="row">{words}</th> : <td key={key}>{words}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="shell-moved-actions">
        <button type="button" className="btn primary" onClick={onClose}>
          {t('frame.moved.close')}
        </button>
      </div>
    </Dialog>
  )
}
