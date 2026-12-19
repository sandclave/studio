import { DialogPreview } from './DialogPreview'
import { useState } from 'react'
import { Button, Field, Input, Modal } from '@/components/ui'
import { t } from '@/i18n'
import { extractHelper, type HelperEdit, type HelperSource } from './extractHelper'

export function ExtractHelperDialog({
  source,
  onClose,
  onExtract,
}: {
  source: HelperSource
  onClose: () => void
  onExtract: (edit: HelperEdit) => void
}) {
  const [fnName, setFnName] = useState('helperStep')
  const [filePath, setFilePath] = useState('lib/helpers.ts')
  const edit = extractHelper(source, filePath, fnName.trim())

  return (
    <Modal open onClose={onClose} title={t('projects.extract.title')} width={760}
      footer={<>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={'errorKey' in edit} onClick={() => { if ('files' in edit) { onExtract(edit); onClose() } }}>
          {t('projects.extract.apply')}
        </Button>
      </>}>
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('projects.extract.fnName')}>
            <Input mono value={fnName} onChange={e => setFnName(e.target.value)} />
          </Field>
          <Field label={t('projects.extract.filePath')}>
            <Input mono value={filePath} onChange={e => setFilePath(e.target.value)} />
          </Field>
        </div>
        {'errorKey' in edit ? <p role="alert" className="text-danger">{t(edit.errorKey)}</p> : <>
          {source.selection.from === source.selection.to && <p className="text-sm text-muted">{t('projects.extract.empty')}</p>}
          <DialogPreview title={t('projects.extract.previewHelper', { file: edit.path })}>{edit.files[edit.path]}</DialogPreview>
          <DialogPreview title={t('projects.extract.previewImport', { file: source.activeFile })}>{edit.files[source.activeFile]}</DialogPreview>
        </>}
      </div>
    </Modal>
  )
}
